# backend/app/api/v1/endpoints/pipeline.py
"""
Pipeline submission and management endpoints.
"""

import logging
import json
import os
import glob
import uuid
from typing import List, Optional
from io import BytesIO
from fastapi import APIRouter, Depends, HTTPException, status, Request, UploadFile, File, Form
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.job_service import JobService
from app.services.storage_service import get_storage_service, StorageService
from app.schemas.pipeline import PipelineSubmit, PipelineResponse, SubmitResponse, ApiResponseWrapper
from app.models.job import JobPriority, JobStatus
from app.core.exceptions import PipelineNotFoundException
from app.core.config import settings
from app.core.auth import get_current_user
from app.models.user import User

router = APIRouter()
logger = logging.getLogger(__name__)


def validate_file_extension(filename: str) -> bool:
    """Validate if file extension is allowed"""
    if not filename or '.' not in filename:
        return False
    extension = filename.rsplit('.', 1)[1].lower()
    return extension in settings.ALLOWED_EXTENSIONS


def ensure_within_upload_limit(upload: UploadFile, label: str) -> None:
    """
    Reject an upload that exceeds settings.MAX_UPLOAD_SIZE (per file).

    Starlette already knows the size after parsing the multipart body
    (UploadFile.size), so this check runs before the file is read into memory.
    """
    if upload.size is not None and upload.size > settings.MAX_UPLOAD_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"{label} file too large. Maximum: {settings.MAX_UPLOAD_SIZE_HUMAN}",
        )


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
        "allowed_extensions": settings.ALLOWED_EXTENSIONS,
    }


@router.post("/submit")
async def submit_pipeline(
    request: Request,
    file: UploadFile = File(..., description="Input file (FASTA/FASTQ) — R1 for paired-end"),
    file_r2: Optional[UploadFile] = File(None, description="Reverse reads (R2) for paired-end"),
    parameters: str = Form(default="{}", description="Pipeline parameters as JSON string"),
    pipeline_type: str = Form(default="virus_identification", description="Pipeline type"),
    priority: int = Form(default=2, description="Job priority (1-4)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Submit a new pipeline for execution with file upload.

    Accepts multipart form data with:
    - file: The input file (FASTA/FASTQ format) — R1 for paired-end
    - file_r2: (Optional) Reverse reads file (R2) for paired-end
    - parameters: JSON string with pipeline parameters
    - pipeline_type: Type of pipeline to execute
    - priority: Job priority level (1=LOW, 2=NORMAL, 3=HIGH, 4=CRITICAL)
    """
    try:
        # ── Validate R1 file ────────────────────────────────────────────
        if not validate_file_extension(file.filename):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid file type for R1. Allowed: {', '.join(settings.ALLOWED_EXTENSIONS)}",
            )

        ensure_within_upload_limit(file, "R1")

        # Check R2 before reading R1 into memory, so an oversized R2 is
        # rejected without first buffering a full R1.
        if file_r2 and file_r2.filename:
            if not validate_file_extension(file_r2.filename):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid file type for R2. Allowed: {', '.join(settings.ALLOWED_EXTENSIONS)}",
                )
            ensure_within_upload_limit(file_r2, "R2")

        file_content = await file.read()
        if len(file_content) > settings.MAX_UPLOAD_SIZE:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"R1 file too large. Maximum: {settings.MAX_UPLOAD_SIZE_HUMAN}",
            )

        # ── Read R2 file (if provided) ──────────────────────────────────
        file_r2_content = None
        if file_r2 and file_r2.filename:
            file_r2_content = await file_r2.read()
            if len(file_r2_content) > settings.MAX_UPLOAD_SIZE:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"R2 file too large. Maximum: {settings.MAX_UPLOAD_SIZE_HUMAN}",
                )

        # ── Parse parameters ────────────────────────────────────────────
        try:
            params_dict = json.loads(parameters) if parameters else {}
        except json.JSONDecodeError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid JSON in parameters field",
            )

        # ── Priority ────────────────────────────────────────────────────
        try:
            priority_enum = JobPriority(priority)
        except ValueError:
            priority_enum = JobPriority.NORMAL

        # ── Generate job ID ─────────────────────────────────────────────
        job_id = f"JOB-{uuid.uuid4().hex[:12].upper()}"

        # ── Upload R1 to MinIO ──────────────────────────────────────────
        storage_service = get_storage_service()
        r1_data = BytesIO(file_content)
        input_file_path = storage_service.upload_input_file(
            file_data=r1_data,
            filename=file.filename,
            job_id=job_id,
            content_type=file.content_type,
        )

        # ── Upload R2 to MinIO (if provided) ────────────────────────────
        input_file_r2_path = None
        if file_r2_content:
            r2_data = BytesIO(file_r2_content)
            input_file_r2_path = storage_service.upload_input_file(
                file_data=r2_data,
                filename=file_r2.filename,
                job_id=job_id,
                content_type=file_r2.content_type,
            )

        # ── Client IP ───────────────────────────────────────────────────
        client_ip = request.client.host if request.client else None

        # ── Build input_data with all file info ─────────────────────────
        is_paired = input_file_r2_path is not None
        input_data = {
            "filename": file.filename,
            "file_size": len(file_content),
            "content_type": file.content_type,
            "is_paired": is_paired,
        }

        # Store all files for the worker to download
        files_list = [
            {"path": input_file_path, "filename": file.filename, "role": "R1"},
        ]
        if is_paired:
            input_data["filename_r2"] = file_r2.filename
            input_data["file_size_r2"] = len(file_r2_content)
            files_list.append(
                {"path": input_file_r2_path, "filename": file_r2.filename, "role": "R2"}
            )

        input_data["files"] = files_list

        # ── Create job ──────────────────────────────────────────────────
        job_service = JobService(db)
        job = job_service.create_job(
            job_id=job_id,
            pipeline_type=pipeline_type,
            pipeline_name=f"{pipeline_type.replace('_', ' ').title()} Pipeline",
            parameters=params_dict,
            input_data=input_data,
            priority=priority_enum,
            submitted_by=current_user.username,
            source_ip=client_ip,
            input_file_path=input_file_path,
        )

        # ── Submit to Celery queue ──────────────────────────────────────
        job_service.queue_job(job)

        logger.info(
            f"Pipeline submitted: {job_id} "
            f"({'paired' if is_paired else 'single'}, "
            f"R1={file.filename}"
            f"{', R2=' + file_r2.filename if is_paired else ''})"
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