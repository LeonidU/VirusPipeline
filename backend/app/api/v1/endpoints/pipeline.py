# backend/app/api/v1/endpoints/pipeline.py
"""
Pipeline submission and management endpoints.
"""

import logging
import os
import glob
import uuid
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.job_service import JobService
from app.schemas.pipeline import PipelineSubmit, PipelineResponse, SubmitResponse, ApiResponseWrapper
from app.models.job import JobPriority, JobStatus
from app.models.upload_session import UploadStatus
from app.services.upload_service import UploadService, UploadError
from app.core.exceptions import PipelineNotFoundException
from app.core.config import settings
from app.core.auth import get_current_user
from app.models.user import User

router = APIRouter()
logger = logging.getLogger(__name__)


class SubmitFile(BaseModel):
    upload_id: str = Field(..., description="Completed upload session id (POST /uploads ... /complete)")
    role: str = Field("single", description="'single' | 'R1' | 'R2'")

    @field_validator("role")
    @classmethod
    def normalize_role(cls, v: str) -> str:
        v = (v or "single").strip()
        if v.lower() == "single":
            return "single"
        if v.upper() in ("R1", "R2"):
            return v.upper()
        raise ValueError("role must be 'single', 'R1' or 'R2'")


class SubmitRequest(BaseModel):
    files: List[SubmitFile] = Field(..., min_length=1, max_length=2)
    parameters: Dict[str, Any] = Field(default_factory=dict)
    pipeline_type: str = Field(default="virus_identification")
    priority: int = Field(default=2, description="Job priority (1=LOW, 2=NORMAL, 3=HIGH, 4=CRITICAL)")


@router.get("/limits")
async def get_upload_limits():
    """
    Upload constraints the client should enforce before sending anything.

    MAX_UPLOAD_SIZE is configured once in the project-root .env; the frontend
    reads it from here instead of carrying its own copy.
    """
    return {
        "max_upload_size": settings.MAX_UPLOAD_SIZE,
        "max_upload_size_human": settings.MAX_UPLOAD_SIZE_HUMAN,
        "chunk_size": settings.UPLOAD_CHUNK_SIZE,
        "allowed_extensions": settings.ALLOWED_EXTENSIONS,
    }


@router.post("/submit")
async def submit_pipeline(
    body: SubmitRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Submit a new pipeline run over files that were already uploaded through
    the chunked upload API (POST /uploads, PUT parts, POST complete).

    JSON body:
    - files: one entry {upload_id, role: "single"} or two entries with roles
      "R1" and "R2" for paired-end reads
    - parameters: pipeline parameters
    - pipeline_type, priority

    The file bytes never pass through this endpoint: it only validates the
    sessions, records their object paths in the job and marks them attached.
    """
    try:
        # ── Resolve roles ───────────────────────────────────────────────
        roles = [f.role for f in body.files]
        if len(body.files) == 1 and roles != ["single"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A single file must have role 'single'; paired-end needs both R1 and R2",
            )
        if len(body.files) == 2 and sorted(roles) != ["R1", "R2"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Paired-end submission needs exactly one R1 and one R2 file",
            )
        is_paired = len(body.files) == 2
        ordered = sorted(body.files, key=lambda f: {"single": 0, "R1": 0, "R2": 1}[f.role])

        # ── Resolve upload sessions (must be this user's and completed) ───
        upload_service = UploadService(db)
        sessions = []
        for f in ordered:
            try:
                sessions.append(upload_service.get_session(f.upload_id, user_id=current_user.id))
            except UploadError as e:
                raise HTTPException(status_code=e.status_code, detail=e.detail)
        if is_paired and sessions[0].id == sessions[1].id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="R1 and R2 refer to the same upload",
            )
        for sess, f in zip(sessions, ordered):
            if sess.status != UploadStatus.COMPLETED:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Upload {sess.id} ({f.role}, {sess.filename}) is {sess.status.value}; "
                        f"it must be completed before submitting"
                    ),
                )

        # ── Priority ────────────────────────────────────────────────────
        try:
            priority_enum = JobPriority(body.priority)
        except ValueError:
            priority_enum = JobPriority.NORMAL

        # ── Generate job ID ─────────────────────────────────────────────
        job_id = f"JOB-{uuid.uuid4().hex[:12].upper()}"

        # ── Client IP ───────────────────────────────────────────────────
        client_ip = request.client.host if request.client else None

        # ── Build input_data (same shape the worker already reads) ──────
        r1 = sessions[0]
        input_data = {
            "filename": r1.filename,
            "file_size": r1.size,
            "content_type": r1.content_type,
            "is_paired": is_paired,
        }
        files_list = [
            {"path": r1.object_name, "filename": r1.filename, "role": "R1", "upload_id": r1.id},
        ]
        if is_paired:
            r2 = sessions[1]
            input_data["filename_r2"] = r2.filename
            input_data["file_size_r2"] = r2.size
            files_list.append(
                {"path": r2.object_name, "filename": r2.filename, "role": "R2", "upload_id": r2.id}
            )
        input_data["files"] = files_list

        # ── Create job ──────────────────────────────────────────────────
        job_service = JobService(db)
        job = job_service.create_job(
            job_id=job_id,
            pipeline_type=body.pipeline_type,
            pipeline_name=f"{body.pipeline_type.replace('_', ' ').title()} Pipeline",
            parameters=body.parameters,
            input_data=input_data,
            priority=priority_enum,
            submitted_by=current_user.username,
            source_ip=client_ip,
            input_file_path=r1.object_name,
        )

        # The job row exists now, so the sessions can reference it (FK).
        for sess in sessions:
            upload_service.attach_to_job(sess, job_id)

        # ── Submit to Celery queue ──────────────────────────────────────
        job_service.queue_job(job)

        logger.info(
            f"Pipeline submitted: {job_id} "
            f"({'paired' if is_paired else 'single'}, "
            f"R1={r1.filename}"
            f"{', R2=' + sessions[1].filename if is_paired else ''})"
        )

        return {
            "success": True,
            "data": {
                "taskId": job.job_id,
                "message": "Pipeline submitted successfully",
                "status": job.status.value,
            },
        }

    except HTTPException:
        raise
    except PipelineNotFoundException as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(e),
        )
    except Exception as e:
        logger.error(f"Error submitting pipeline: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Internal error: {str(e)}",
        )


@router.get("/host-genomes")
async def list_host_genomes(
    current_user: User = Depends(get_current_user),
):
    """
    List host genomes available for host read removal.

    A genome is a subfolder of settings.HOST_GENOMES_DIR (/host) containing a
    bowtie2 index (<prefix>.1.bt2 / .1.bt2l) AND a fasta. wf-vera's host step
    is gated on BOTH host_index and host_fasta, so a genome is only `ready`
    when a fasta is present alongside the index.
    """
    host_root = settings.HOST_GENOMES_DIR
    fasta_exts = (".fa", ".fasta", ".fna", ".fa.gz", ".fasta.gz", ".fna.gz")

    def find_fasta(index_dir: str, prefix_base: str):
        # prefer a fasta whose name matches the index prefix
        for ext in fasta_exts:
            cand = os.path.join(index_dir, prefix_base + ext)
            if os.path.isfile(cand):
                return cand
        # otherwise the first fasta in the directory
        for f in sorted(os.listdir(index_dir)):
            if f.lower().endswith(fasta_exts):
                return os.path.join(index_dir, f)
        return None

    found = {}
    if os.path.isdir(host_root):
        for pattern in ("**/*.1.bt2", "**/*.1.bt2l"):
            for path in glob.glob(os.path.join(host_root, pattern), recursive=True):
                name = os.path.basename(path)
                if name.endswith((".rev.1.bt2", ".rev.1.bt2l")):
                    continue  # reverse half of an existing index, not a new one
                prefix = path[:-7] if path.endswith(".1.bt2l") else path[:-6]
                index_dir = os.path.dirname(prefix)
                fasta = find_fasta(index_dir, os.path.basename(prefix))
                rel = os.path.relpath(prefix, host_root)
                found[prefix] = {
                    "id": rel,
                    "name": rel,
                    "host_index": index_dir,     # directory of *.bt2 files
                    "host_fasta": fasta,         # may be None
                    "ready": fasta is not None,
                }
    return sorted(found.values(), key=lambda g: g["name"])