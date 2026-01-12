# backend/app/api/v1/endpoints/results.py
import logging
import json
from typing import Optional
from io import BytesIO
from fastapi import APIRouter, Depends, HTTPException, status, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.job_service import JobService
from app.services.storage_service import get_storage_service
from app.models.job import JobStatus
from app.core.config import settings

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/{task_id}")
async def get_results(task_id: str, db: Session = Depends(get_db)):
    """
    Get results for a completed pipeline job.
    
    Returns virus identification results and phylogenetic data.
    """
    job_service = JobService(db)
    job = job_service.get_job(task_id)
    
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {task_id} not found"
        )
    
    if job.status != JobStatus.COMPLETED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Job is not completed. Current status: {job.status.value}"
        )
    
    # Get output data from job or fetch from storage
    output_data = job.output_data or {}
    
    # If output file path exists, try to load results from storage
    if job.output_file_path and not output_data:
        try:
            storage_service = get_storage_service()
            result_bytes = storage_service.download_file(
                bucket=settings.MINIO_OUTPUT_BUCKET,
                object_name=job.output_file_path
            )
            output_data = json.loads(result_bytes.decode('utf-8'))
        except Exception as e:
            logger.error(f"Failed to load results from storage: {e}")
    
    # Format response for frontend
    return {
        "success": True,
        "data": {
            "taskId": task_id,
            "viruses": output_data.get("viruses", []),
            "phylogeneticData": output_data.get("phylogeneticData", output_data.get("phylogenetic_data"))
        }
    }


@router.get("/{task_id}/download")
async def download_results(
    task_id: str,
    format: str = Query(default="csv", enum=["csv", "json", "pdf"]),
    db: Session = Depends(get_db)
):
    """
    Download results in specified format.
    
    Supported formats:
    - csv: Comma-separated values
    - json: JSON format
    - pdf: PDF report (if available)
    """
    job_service = JobService(db)
    job = job_service.get_job(task_id)
    
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {task_id} not found"
        )
    
    if job.status != JobStatus.COMPLETED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Job is not completed. Current status: {job.status.value}"
        )
    
    output_data = job.output_data or {}
    
    # Try to load from storage if not in database
    if job.output_file_path and not output_data:
        try:
            storage_service = get_storage_service()
            result_bytes = storage_service.download_file(
                bucket=settings.MINIO_OUTPUT_BUCKET,
                object_name=job.output_file_path
            )
            output_data = json.loads(result_bytes.decode('utf-8'))
        except Exception as e:
            logger.error(f"Failed to load results from storage: {e}")
    
    viruses = output_data.get("viruses", [])
    
    if format == "csv":
        # Generate CSV content
        csv_lines = ["Species,Confidence,Coverage,Mutations"]
        for virus in viruses:
            csv_lines.append(
                f"{virus.get('species', '')},{virus.get('confidence', '')},{virus.get('coverage', '')},{virus.get('mutations', '')}"
            )
        content = "\n".join(csv_lines)
        
        return StreamingResponse(
            BytesIO(content.encode('utf-8')),
            media_type="text/csv",
            headers={
                "Content-Disposition": f"attachment; filename={task_id}_results.csv"
            }
        )
    
    elif format == "json":
        content = json.dumps(output_data, indent=2)
        
        return StreamingResponse(
            BytesIO(content.encode('utf-8')),
            media_type="application/json",
            headers={
                "Content-Disposition": f"attachment; filename={task_id}_results.json"
            }
        )
    
    elif format == "pdf":
        # PDF generation would require additional libraries
        # For now, return a placeholder or check if PDF exists in storage
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="PDF export is not yet implemented"
        )
    
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported format: {format}"
        )


@router.get("/{task_id}/files")
async def list_result_files(task_id: str, db: Session = Depends(get_db)):
    """List all result files for a job"""
    job_service = JobService(db)
    job = job_service.get_job(task_id)
    
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {task_id} not found"
        )
    
    storage_service = get_storage_service()
    
    # List files in output bucket for this job
    files = storage_service.list_files(
        bucket=settings.MINIO_OUTPUT_BUCKET,
        prefix=f"{task_id}/"
    )
    
    return {
        "success": True,
        "data": {
            "taskId": task_id,
            "files": files
        }
    }


@router.get("/{task_id}/files/{filename:path}")
async def download_result_file(
    task_id: str,
    filename: str,
    db: Session = Depends(get_db)
):
    """Download a specific result file"""
    job_service = JobService(db)
    job = job_service.get_job(task_id)
    
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {task_id} not found"
        )
    
    storage_service = get_storage_service()
    object_name = f"{task_id}/{filename}"
    
    if not storage_service.file_exists(settings.MINIO_OUTPUT_BUCKET, object_name):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"File {filename} not found"
        )
    
    try:
        file_data = storage_service.download_file(
            bucket=settings.MINIO_OUTPUT_BUCKET,
            object_name=object_name
        )
        
        # Determine content type based on extension
        content_type = "application/octet-stream"
        if filename.endswith('.json'):
            content_type = "application/json"
        elif filename.endswith('.csv'):
            content_type = "text/csv"
        elif filename.endswith('.txt'):
            content_type = "text/plain"
        elif filename.endswith('.html'):
            content_type = "text/html"
        
        return StreamingResponse(
            BytesIO(file_data),
            media_type=content_type,
            headers={
                "Content-Disposition": f"attachment; filename={filename}"
            }
        )
        
    except Exception as e:
        logger.error(f"Failed to download file {filename}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to download file: {str(e)}"
        )
