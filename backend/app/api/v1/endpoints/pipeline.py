# backend/app/api/v1/endpoints/pipeline.py
"""
Pipeline submission and management endpoints.
"""

import logging
import json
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

router = APIRouter()
logger = logging.getLogger(__name__)


def validate_file_extension(filename: str) -> bool:
    """Validate if file extension is allowed"""
    if not filename or '.' not in filename:
        return False
    extension = filename.rsplit('.', 1)[1].lower()
    return extension in settings.ALLOWED_EXTENSIONS


@router.post("/submit")
async def submit_pipeline(
    request: Request,
    file: UploadFile = File(..., description="Input file (FASTA/FASTQ)"),
    parameters: str = Form(default="{}", description="Pipeline parameters as JSON string"),
    pipeline_type: str = Form(default="virus_identification", description="Pipeline type"),
    priority: int = Form(default=2, description="Job priority (1-4)"),
    db: Session = Depends(get_db)
):
    """
    Submit a new pipeline for execution with file upload.
    
    This endpoint accepts multipart form data with:
    - file: The input file (FASTA/FASTQ format)
    - parameters: JSON string with pipeline parameters
    - pipeline_type: Type of pipeline to execute
    - priority: Job priority level (1=LOW, 2=NORMAL, 3=HIGH, 4=CRITICAL)
    """
    try:
        # Validate file extension
        if not validate_file_extension(file.filename):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid file type. Allowed extensions: {', '.join(settings.ALLOWED_EXTENSIONS)}"
            )
        
        # Check file size
        file_content = await file.read()
        if len(file_content) > settings.MAX_UPLOAD_SIZE:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"File too large. Maximum size: {settings.MAX_UPLOAD_SIZE // (1024*1024)}MB"
            )
        
        # Parse parameters
        try:
            params_dict = json.loads(parameters) if parameters else {}
        except json.JSONDecodeError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid JSON in parameters field"
            )
        
        # Convert priority to enum
        try:
            priority_enum = JobPriority(priority)
        except ValueError:
            priority_enum = JobPriority.NORMAL
        
        # Generate job ID
        job_id = f"JOB-{uuid.uuid4().hex[:12].upper()}"
        
        # Upload file to MinIO
        storage_service = get_storage_service()
        file_data = BytesIO(file_content)
        input_file_path = storage_service.upload_input_file(
            file_data=file_data,
            filename=file.filename,
            job_id=job_id,
            content_type=file.content_type
        )
        
        # Get client IP
        client_ip = request.client.host if request.client else None
        
        # Create job in database
        job_service = JobService(db)
        job = job_service.create_job(
            job_id=job_id,
            pipeline_type=pipeline_type,
            pipeline_name=f"{pipeline_type.replace('_', ' ').title()} Pipeline",
            parameters=params_dict,
            input_data={
                "filename": file.filename,
                "file_size": len(file_content),
                "content_type": file.content_type
            },
            priority=priority_enum,
            submitted_by=params_dict.get("submitted_by"),
            source_ip=client_ip,
            input_file_path=input_file_path
        )
        
        # Submit to Celery queue
        job_service.queue_job(job)
        
        logger.info(f"Pipeline submitted successfully: {job_id}")
        
        # Return response in format expected by frontend
        return {
            "success": True,
            "data": {
                "taskId": job.job_id,
                "message": "Pipeline submitted successfully",
                "status": job.status.value
            }
        }
        
    except HTTPException:
        raise
    except PipelineNotFoundException as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Failed to submit pipeline: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to submit pipeline: {str(e)}"
        )


@router.get("/types", response_model=List[PipelineResponse])
async def get_pipeline_types(db: Session = Depends(get_db)):
    """Get available pipeline types"""
    from app.models.base import Pipeline
    
    try:
        pipelines = db.query(Pipeline).filter(Pipeline.is_active == True).all()
        return [PipelineResponse.model_validate(p) for p in pipelines]
    except Exception as e:
        logger.error(f"Failed to get pipeline types: {e}")
        # Return default pipeline if database query fails
        return [{
            "id": 1,
            "type": "virus_identification",
            "name": "Virus Identification Pipeline",
            "description": "Identify viruses from genomic sequences",
            "version": "1.0.0",
            "default_config": {},
            "parameter_schema": {},
            "max_execution_time": 3600,
            "is_active": True
        }]
