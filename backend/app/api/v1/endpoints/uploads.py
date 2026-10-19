# backend/app/api/v1/endpoints/uploads.py
"""
Chunked upload endpoints (see services/upload_service.py for the design).

All routes require a logged-in user and only ever expose that user's own
sessions. Part bodies are raw bytes (Content-Type: application/octet-stream),
not multipart forms: one part per request, size fixed by the session's
chunk_size, so nginx only has to admit UPLOAD_CHUNK_SIZE-sized requests.
"""

import logging
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, require_admin
from app.core.config import settings
from app.db.session import get_db
from app.models.user import User
from app.services.upload_service import (
    UploadError,
    UploadService,
    cleanup_stale_uploads,
)

router = APIRouter()
logger = logging.getLogger(__name__)


class UploadCreate(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    size: int = Field(..., gt=0, description="File size in bytes")
    content_type: Optional[str] = Field(None, max_length=255)


def _http(e: UploadError) -> HTTPException:
    return HTTPException(status_code=e.status_code, detail=e.detail)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_upload(
    body: UploadCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Open an upload session. Rejected with 413 right here if `size` exceeds
    MAX_UPLOAD_SIZE — nothing is transferred first.
    """
    service = UploadService(db)
    try:
        session = service.create_session(
            user_id=current_user.id,
            filename=body.filename,
            size=body.size,
            content_type=body.content_type,
        )
    except UploadError as e:
        raise _http(e)

    # Opportunistic housekeeping: uploads are the only thing that creates
    # upload garbage, so this is the natural place to sweep it. Runs after the
    # response is sent.
    background_tasks.add_task(cleanup_stale_uploads)

    return {
        "upload_id": session.id,
        "chunk_size": session.chunk_size,
        "total_parts": session.total_parts,
        "max_upload_size": settings.MAX_UPLOAD_SIZE,
    }


@router.get("/{upload_id}")
def get_upload(
    upload_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Session state, including which parts have arrived — used to resume."""
    service = UploadService(db)
    try:
        session = service.get_session(upload_id, user_id=current_user.id)
    except UploadError as e:
        raise _http(e)
    return service.describe(session)


@router.put("/{upload_id}/parts/{part_number}")
async def put_part(
    upload_id: str,
    part_number: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Receive one part. The body is read incrementally and capped at the part's
    expected size, so a misbehaving client cannot make the server buffer more
    than one chunk.
    """
    service = UploadService(db)
    try:
        session = service.get_session(upload_id, user_id=current_user.id)
    except UploadError as e:
        raise _http(e)

    if session.total_parts and (part_number < 1 or part_number > session.total_parts):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Part number must be between 1 and {session.total_parts}",
        )

    # Fail fast on an announced oversize before reading anything.
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            if int(content_length) > session.chunk_size:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"A part may not exceed {session.chunk_size} bytes",
                )
        except ValueError:
            pass

    buf = bytearray()
    async for piece in request.stream():
        buf += piece
        if len(buf) > session.chunk_size:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"A part may not exceed {session.chunk_size} bytes",
            )

    try:
        # boto3 is blocking; keep the event loop free for other parts.
        part = await run_in_threadpool(service.upload_part, session, part_number, bytes(buf), len(buf))
    except UploadError as e:
        raise _http(e)

    return {
        "upload_id": session.id,
        "part_number": part.part_number,
        "size": part.size,
        "received_parts": service.received_parts(session),
    }


@router.post("/{upload_id}/complete")
def complete_upload(
    upload_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Assemble the parts into the final object and verify its size."""
    service = UploadService(db)
    try:
        session = service.get_session(upload_id, user_id=current_user.id)
        session = service.complete(session)
    except UploadError as e:
        raise _http(e)
    return service.describe(session)


@router.delete("/{upload_id}")
def abort_upload(
    upload_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Abort a pending upload or discard a completed-but-unused one."""
    service = UploadService(db)
    try:
        session = service.get_session(upload_id, user_id=current_user.id)
        service.abort(session)
    except UploadError as e:
        raise _http(e)
    return {"upload_id": upload_id, "status": "aborted"}


@router.delete("/stale/sweep", dependencies=[Depends(require_admin)])
def sweep_stale_uploads(
    max_age_hours: Optional[int] = None,
    db: Session = Depends(get_db),
):
    """Admin: remove abandoned sessions now (the same sweep runs in the background on every new upload)."""
    return UploadService(db).cleanup_stale(max_age_hours=max_age_hours)
