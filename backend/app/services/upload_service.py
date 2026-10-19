# backend/app/services/upload_service.py
"""
Chunked (resumable) uploads of pipeline input files.

Flow, as seen from the client (see api/v1/endpoints/uploads.py):

    POST   /uploads                     declare {filename, size}  -> upload_id, chunk_size, total_parts
    PUT    /uploads/{id}/parts/{n}      raw bytes of part n (1-based)
    GET    /uploads/{id}                which parts have arrived (for resuming)
    POST   /uploads/{id}/complete       assemble + verify size
    DELETE /uploads/{id}                abort
    POST   /pipeline/submit             references completed upload_ids

Each session is one S3 multipart upload in the input bucket under
<UPLOAD_OBJECT_PREFIX>/<upload_id>/<filename>. Parts are forwarded to storage
as they arrive, so the backend never holds more than one part per request in
memory. The DB (UploadSession / UploadPart) is the source of truth for which
parts exist and their ETags: SeaweedFS's ListParts lists a re-uploaded part
twice, so it is not used for bookkeeping.

The per-file size limit (MAX_UPLOAD_SIZE) is enforced twice: against the
declared size when the session is opened (so an oversized file is rejected
before a single byte is sent) and against the bytes actually received.

This module uses boto3 because minio-py keeps its multipart primitives
private. StorageService (minio-py) is untouched and still serves everything
else.
"""

import logging
import math
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import BinaryIO, Dict, List, Optional, Union

import boto3
from botocore.client import Config as BotoConfig
from botocore.exceptions import ClientError
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.filesize import format_size
from app.models.upload_session import UploadPart, UploadSession, UploadStatus

logger = logging.getLogger(__name__)

# S3 allows at most 10,000 parts per multipart upload.
S3_MAX_PARTS = 10_000


# ─────────────────────────────────────────────────────────────────────────────
# Errors — the endpoint layer maps these to HTTP statuses
# ─────────────────────────────────────────────────────────────────────────────

class UploadError(Exception):
    """Base class; `status_code` is the HTTP status the endpoint should return."""
    status_code = 400

    def __init__(self, detail: str):
        super().__init__(detail)
        self.detail = detail


class UploadNotFound(UploadError):
    status_code = 404


class UploadTooLarge(UploadError):
    status_code = 413


class UploadConflict(UploadError):
    """Operation does not fit the session's current state."""
    status_code = 409


class UploadStorageError(UploadError):
    status_code = 502


# ─────────────────────────────────────────────────────────────────────────────
# S3 client
# ─────────────────────────────────────────────────────────────────────────────

_s3_client = None


def get_s3_client():
    """boto3 S3 client for the same endpoint/credentials StorageService uses."""
    global _s3_client
    if _s3_client is None:
        scheme = "https" if settings.MINIO_SECURE else "http"
        _s3_client = boto3.client(
            "s3",
            endpoint_url=f"{scheme}://{settings.MINIO_ENDPOINT}",
            aws_access_key_id=settings.MINIO_ACCESS_KEY,
            aws_secret_access_key=settings.MINIO_SECRET_KEY,
            region_name="us-east-1",
            config=BotoConfig(
                s3={"addressing_style": "path"},   # SeaweedFS / MinIO need path-style
                retries={"max_attempts": 3, "mode": "standard"},
            ),
        )
    return _s3_client


def _s3_error_code(e: ClientError) -> str:
    return (e.response or {}).get("Error", {}).get("Code", "")


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def sanitize_filename(filename: str) -> str:
    """Basename only, no path separators or exotic characters, length-capped."""
    name = filename.replace("\\", "/").rsplit("/", 1)[-1].strip()
    name = _SAFE_NAME_RE.sub("_", name).strip("._") or "upload"
    return name[:200]


def validate_extension(filename: str) -> bool:
    if not filename or "." not in filename:
        return False
    return filename.rsplit(".", 1)[1].lower() in settings.ALLOWED_EXTENSIONS


def expected_part_size(session: UploadSession, part_number: int) -> int:
    """Exact size part `part_number` must have (all parts full, last one the remainder)."""
    if part_number < session.total_parts:
        return session.chunk_size
    return session.size - session.chunk_size * (session.total_parts - 1)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ─────────────────────────────────────────────────────────────────────────────
# Service
# ─────────────────────────────────────────────────────────────────────────────

class UploadService:
    def __init__(self, db: Session, s3=None):
        self.db = db
        self.s3 = s3 or get_s3_client()

    # ── lookup ────────────────────────────────────────────────────────────

    def get_session(self, upload_id: str, user_id: Optional[int] = None) -> UploadSession:
        """Fetch a session; with `user_id`, only if it belongs to that user."""
        session = self.db.get(UploadSession, upload_id)
        if session is None or (user_id is not None and session.user_id != user_id):
            raise UploadNotFound(f"Upload session {upload_id} not found")
        return session

    def received_parts(self, session: UploadSession) -> List[int]:
        rows = (
            self.db.query(UploadPart.part_number)
            .filter(UploadPart.upload_id == session.id)
            .order_by(UploadPart.part_number)
            .all()
        )
        return [r[0] for r in rows]

    def received_bytes(self, session: UploadSession) -> int:
        total = (
            self.db.query(func.coalesce(func.sum(UploadPart.size), 0))
            .filter(UploadPart.upload_id == session.id)
            .scalar()
        )
        return int(total or 0)

    def describe(self, session: UploadSession) -> Dict:
        """JSON-friendly state of a session (what GET /uploads/{id} returns)."""
        return {
            "upload_id": session.id,
            "filename": session.filename,
            "size": session.size,
            "chunk_size": session.chunk_size,
            "total_parts": session.total_parts,
            "received_parts": self.received_parts(session),
            "received_bytes": self.received_bytes(session),
            "status": session.status.value,
            "job_id": session.job_id,
        }

    # ── create ────────────────────────────────────────────────────────────

    def create_session(
        self,
        user_id: int,
        filename: str,
        size: int,
        content_type: Optional[str] = None,
    ) -> UploadSession:
        if size <= 0:
            raise UploadError("File size must be a positive number of bytes")
        if size > settings.MAX_UPLOAD_SIZE:
            raise UploadTooLarge(
                f"File '{filename}' is too large ({format_size(size)}). "
                f"Maximum per file: {settings.MAX_UPLOAD_SIZE_HUMAN}"
            )
        safe_name = sanitize_filename(filename)
        if not validate_extension(safe_name):
            raise UploadError(
                f"Invalid file type for '{filename}'. Allowed: {', '.join(settings.ALLOWED_EXTENSIONS)}"
            )

        chunk_size = settings.UPLOAD_CHUNK_SIZE
        total_parts = max(1, math.ceil(size / chunk_size))
        if total_parts > S3_MAX_PARTS:
            # Only reachable if MAX_UPLOAD_SIZE / UPLOAD_CHUNK_SIZE is misconfigured.
            raise UploadError(
                f"File would need {total_parts} parts; the storage limit is {S3_MAX_PARTS}. "
                f"Increase UPLOAD_CHUNK_SIZE."
            )

        upload_id = secrets.token_hex(16)
        bucket = settings.MINIO_INPUT_BUCKET
        object_name = f"{settings.UPLOAD_OBJECT_PREFIX}/{upload_id}/{safe_name}"

        try:
            resp = self.s3.create_multipart_upload(
                Bucket=bucket,
                Key=object_name,
                ContentType=content_type or "application/octet-stream",
            )
        except ClientError as e:
            logger.error(f"create_multipart_upload failed for {bucket}/{object_name}: {e}")
            raise UploadStorageError(f"Storage refused to open the upload: {_s3_error_code(e)}")

        session = UploadSession(
            id=upload_id,
            user_id=user_id,
            filename=safe_name,
            size=size,
            content_type=content_type,
            chunk_size=chunk_size,
            total_parts=total_parts,
            bucket=bucket,
            object_name=object_name,
            s3_upload_id=resp["UploadId"],
            status=UploadStatus.PENDING,
        )
        self.db.add(session)
        self.db.commit()
        self.db.refresh(session)
        logger.info(
            f"Upload session {upload_id} opened: {safe_name}, {format_size(size)}, "
            f"{total_parts} part(s) of {format_size(chunk_size)} (user {user_id})"
        )
        return session

    # ── parts ─────────────────────────────────────────────────────────────

    def upload_part(
        self,
        session: UploadSession,
        part_number: int,
        body: Union[bytes, bytearray, BinaryIO],
        body_size: int,
    ) -> UploadPart:
        """
        Store one part. `body_size` must match the part's expected size exactly,
        which also keeps the sum of parts equal to the declared file size.
        Re-sending a part replaces it (idempotent retries).
        """
        if session.status != UploadStatus.PENDING:
            raise UploadConflict(f"Upload {session.id} is {session.status.value}; parts can no longer be added")
        if part_number < 1 or part_number > session.total_parts:
            raise UploadError(f"Part number must be between 1 and {session.total_parts}")

        expected = expected_part_size(session, part_number)
        if body_size != expected:
            raise UploadError(
                f"Part {part_number} of {session.filename} must be {expected} bytes, got {body_size}"
            )

        try:
            resp = self.s3.upload_part(
                Bucket=session.bucket,
                Key=session.object_name,
                UploadId=session.s3_upload_id,
                PartNumber=part_number,
                Body=bytes(body) if isinstance(body, bytearray) else body,
                ContentLength=body_size,
            )
        except ClientError as e:
            code = _s3_error_code(e)
            logger.error(f"upload_part {part_number} failed for upload {session.id}: {e}")
            if code == "NoSuchUpload":
                raise UploadConflict("The storage-side upload no longer exists; start the upload again")
            raise UploadStorageError(f"Storage rejected part {part_number}: {code}")

        part = self.db.get(UploadPart, (session.id, part_number))
        if part is None:
            part = UploadPart(upload_id=session.id, part_number=part_number)
            self.db.add(part)
        part.size = body_size
        part.etag = resp["ETag"]
        part.received_at = _utcnow()
        self.db.commit()
        return part

    # ── complete / abort ──────────────────────────────────────────────────

    def complete(self, session: UploadSession) -> UploadSession:
        if session.status == UploadStatus.COMPLETED:
            return session  # idempotent
        if session.status != UploadStatus.PENDING:
            raise UploadConflict(f"Upload {session.id} is {session.status.value}")

        parts = (
            self.db.query(UploadPart)
            .filter(UploadPart.upload_id == session.id)
            .order_by(UploadPart.part_number)
            .all()
        )
        have = {p.part_number for p in parts}
        missing = [n for n in range(1, session.total_parts + 1) if n not in have]
        if missing:
            shown = ", ".join(str(n) for n in missing[:10]) + (" …" if len(missing) > 10 else "")
            raise UploadConflict(f"Upload {session.id} is missing {len(missing)} part(s): {shown}")

        try:
            self.s3.complete_multipart_upload(
                Bucket=session.bucket,
                Key=session.object_name,
                UploadId=session.s3_upload_id,
                MultipartUpload={
                    "Parts": [{"PartNumber": p.part_number, "ETag": p.etag} for p in parts]
                },
            )
            head = self.s3.head_object(Bucket=session.bucket, Key=session.object_name)
        except ClientError as e:
            logger.error(f"complete_multipart_upload failed for upload {session.id}: {e}")
            raise UploadStorageError(f"Storage could not assemble the file: {_s3_error_code(e)}")

        actual = int(head["ContentLength"])
        if actual != session.size:
            # Should be impossible given the per-part size checks; refuse rather
            # than hand the pipeline a truncated file.
            logger.error(
                f"Upload {session.id}: assembled object is {actual} bytes, declared {session.size}"
            )
            self._delete_object(session)
            session.status = UploadStatus.PENDING
            raise UploadConflict(
                f"Assembled file is {actual} bytes but {session.size} were declared; upload again"
            )

        session.status = UploadStatus.COMPLETED
        session.s3_upload_id = None
        session.completed_at = _utcnow()
        self.db.commit()
        logger.info(f"Upload session {session.id} completed: {session.object_name} ({format_size(actual)})")
        return session

    def abort(self, session: UploadSession) -> None:
        """Discard a session and whatever it stored. Attached sessions belong to a job and are refused."""
        if session.status == UploadStatus.ATTACHED:
            raise UploadConflict(f"Upload {session.id} is already used by job {session.job_id}")
        self._discard_storage(session)
        self.db.delete(session)
        self.db.commit()
        logger.info(f"Upload session {session.id} aborted")

    # ── submit side ───────────────────────────────────────────────────────

    def attach_to_job(self, session: UploadSession, job_id: str) -> UploadSession:
        """Mark a completed session as consumed by `job_id`."""
        if session.status != UploadStatus.COMPLETED:
            raise UploadConflict(
                f"Upload {session.id} ({session.filename}) is {session.status.value}, "
                f"it must be completed before it can be submitted"
            )
        session.status = UploadStatus.ATTACHED
        session.job_id = job_id
        self.db.commit()
        return session

    # ── housekeeping ──────────────────────────────────────────────────────

    def cleanup_stale(self, max_age_hours: Optional[int] = None, limit: int = 100) -> Dict[str, int]:
        """
        Remove sessions nobody will finish: pending ones (multipart upload
        aborted) and completed ones never attached to a job (object deleted),
        both older than UPLOAD_SESSION_MAX_AGE_HOURS. Attached sessions are
        owned by their job and go away with it (FK ON DELETE CASCADE).
        """
        hours = settings.UPLOAD_SESSION_MAX_AGE_HOURS if max_age_hours is None else max_age_hours
        cutoff = _utcnow() - timedelta(hours=hours)
        stale = (
            self.db.query(UploadSession)
            .filter(
                UploadSession.status.in_([UploadStatus.PENDING, UploadStatus.COMPLETED]),
                UploadSession.updated_at < cutoff,
            )
            .order_by(UploadSession.updated_at)
            .limit(limit)
            .all()
        )
        summary = {"found": len(stale), "removed": 0, "errors": 0}
        for session in stale:
            try:
                self._discard_storage(session)
                self.db.delete(session)
                self.db.commit()
                summary["removed"] += 1
                logger.info(f"Stale upload session {session.id} ({session.status.value}) removed")
            except Exception as e:  # keep going; retried on the next run
                self.db.rollback()
                summary["errors"] += 1
                logger.warning(f"Could not remove stale upload session {session.id}: {e}")
        return summary

    # ── storage internals ─────────────────────────────────────────────────

    def _discard_storage(self, session: UploadSession) -> None:
        if session.status == UploadStatus.PENDING and session.s3_upload_id:
            try:
                self.s3.abort_multipart_upload(
                    Bucket=session.bucket, Key=session.object_name, UploadId=session.s3_upload_id
                )
            except ClientError as e:
                if _s3_error_code(e) != "NoSuchUpload":
                    raise
        else:
            self._delete_object(session)

    def _delete_object(self, session: UploadSession) -> None:
        try:
            self.s3.delete_object(Bucket=session.bucket, Key=session.object_name)
        except ClientError as e:
            if _s3_error_code(e) not in ("NoSuchKey", "404"):
                raise


def cleanup_stale_uploads() -> None:
    """Entry point for FastAPI BackgroundTasks: own DB session, never raises."""
    from app.db.session import SessionLocal

    db = SessionLocal()
    try:
        UploadService(db).cleanup_stale()
    except Exception as e:
        logger.warning(f"cleanup_stale_uploads failed: {e}")
    finally:
        db.close()
