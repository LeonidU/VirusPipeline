# backend/app/api/v1/endpoints/results.py
"""
Results retrieval endpoints.
"""

import logging
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.job import Job, JobStatus
from app.services.storage_service import get_storage_service
from app.schemas.job import GetResultsResponse

from app.core.auth import get_current_user
from app.models.user import User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/results", tags=["results"])


@router.get("/{job_id}")
async def get_results(
    job_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Get results for a completed job.
    """
    try:
        job = db.query(Job).filter(Job.job_id == job_id).first()
        
        if not job:
            raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
        if not current_user.is_admin and job.submitted_by != current_user.username:
            raise HTTPException(status_code=403, detail="You do not have access to this job")
        status_value = job.status.value if hasattr(job.status, 'value') else str(job.status)
        
        # Get result data from either output_data or result column
        result_json = getattr(job, 'output_data', None) or getattr(job, 'result', None) or {}
        
        # Extract viruses array from result
        viruses = None
        phylogenetic_data = None
        summary = None
        
        if isinstance(result_json, dict):
            viruses = result_json.get('viruses')
            phylogenetic_data = result_json.get('phylogeneticData')
            summary = result_json.get('summary')
        
        # Build response with viruses at top level for frontend compatibility
        result_data = {
            "taskId": job_id,
            "status": status_value,
            "pipelineType": job.pipeline_type,
            "result": result_json,
            "viruses": viruses,  # Top-level viruses array for VirusTable
            "phylogeneticData": phylogenetic_data,
            "summary": summary,
            "error": job.error_message if job.status == JobStatus.FAILED else None
        }
        
        # Add execution time if completed
        if job.started_at and job.completed_at:
            execution_time = (job.completed_at - job.started_at).total_seconds()
            result_data["executionTime"] = round(execution_time, 2)
        
        # Add output files path if available
        output_path = getattr(job, 'output_file_path', None) or getattr(job, 'output_path', None)
        if output_path:
            result_data["outputPath"] = output_path
        
        return result_data
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting results for {job_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/{job_id}/files")
async def list_result_files(
    job_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    List output files for a job.
    """
    job = db.query(Job).filter(Job.job_id == job_id).first()
    
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
    if not current_user.is_admin and job.submitted_by != current_user.username:
            raise HTTPException(status_code=403, detail="You do not have access to this job")    
    if not job.output_path:
        return {"files": []}
    
    try:
        storage_service = get_storage_service()
        files = storage_service.list_files(job.output_path)
        return {"files": files}
    except Exception as e:
        logger.error(f"Failed to list files for job {job_id}: {e}")
        return {"files": [], "error": str(e)}


@router.get("/{job_id}/files/{filename}")
async def download_result_file(
    job_id: str,
    filename: str,
    db: Session = Depends(get_db)
):
    """
    Download a specific output file.
    """
    job = db.query(Job).filter(Job.job_id == job_id).first()
    
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
    
    if not job.output_path:
        raise HTTPException(status_code=404, detail="No output files available")
    
    try:
        storage_service = get_storage_service()
        file_path = f"{job.output_path}/{filename}"
        file_data = storage_service.get_file(file_path)
        
        return StreamingResponse(
            iter([file_data]),
            media_type="application/octet-stream",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'}
        )
    except Exception as e:
        logger.error(f"Failed to download file {filename} for job {job_id}: {e}")
        raise HTTPException(status_code=404, detail=f"File not found: {filename}")


@router.get("/{job_id}/logs")
async def get_job_logs(
    job_id: str,
    db: Session = Depends(get_db)
):
    """
    Get execution logs for a job.
    """
    job = db.query(Job).filter(Job.job_id == job_id).first()
    
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
    
    try:
        storage_service = get_storage_service()
        log_path = f"pipeline-logs/{job_id}/execution.log"
        
        try:
            log_content = storage_service.get_file(log_path)
            return {
                "job_id": job_id,
                "logs": log_content.decode('utf-8')
            }
        except:
            return {
                "job_id": job_id,
                "logs": None,
                "message": "No logs available"
            }
    except Exception as e:
        logger.error(f"Failed to get logs for job {job_id}: {e}")
        return {
            "job_id": job_id,
            "logs": None,
            "error": str(e)
        }
