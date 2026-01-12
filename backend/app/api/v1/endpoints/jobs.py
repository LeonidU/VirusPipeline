# backend/app/api/v1/endpoints/jobs.py
import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.job_service import JobService
from app.schemas.job import JobResponse, JobStatusUpdate, JobStatistics
from app.models.job import JobStatus
from app.core.exceptions import JobNotFoundException

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/{job_id}", response_model=JobResponse)
async def get_job(job_id: str, db: Session = Depends(get_db)):
    """Get job details by ID"""
    job_service = JobService(db)
    job = job_service.get_job(job_id)
    
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {job_id} not found"
        )
    
    return JobResponse.from_orm(job)


@router.get("/", response_model=List[JobResponse])
async def get_jobs(
    pipeline_type: Optional[str] = Query(None, description="Filter by pipeline type"),
    status: Optional[JobStatus] = Query(None, description="Filter by status"),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db)
):
    """Get list of jobs with optional filters"""
    job_service = JobService(db)
    jobs = job_service.get_jobs(
        pipeline_type=pipeline_type,
        status=status,
        limit=limit,
        offset=offset
    )
    
    return [JobResponse.from_orm(job) for job in jobs]


@router.get("/queue/status", response_model=dict)
async def get_queue_status(
    pipeline_type: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """Get current queue status"""
    job_service = JobService(db)
    
    running_jobs = job_service.get_running_jobs()
    queued_jobs = job_service.get_queued_jobs(pipeline_type)
    
    return {
        "running_jobs": len(running_jobs),
        "queued_jobs": len(queued_jobs),
        "queue": [
            {
                "job_id": job.job_id,
                "pipeline_type": job.pipeline_type,
                "priority": job.priority.value if job.priority else None,
                "created_at": job.created_at.isoformat() if job.created_at else None,
                "position": idx + 1
            }
            for idx, job in enumerate(queued_jobs)
        ]
    }


@router.post("/{job_id}/cancel", response_model=JobResponse)
async def cancel_job(job_id: str, db: Session = Depends(get_db)):
    """Cancel a pending, queued, or running job"""
    try:
        job_service = JobService(db)
        job = job_service.cancel_job(job_id)
        return JobResponse.from_orm(job)
        
    except JobNotFoundException as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Failed to cancel job {job_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to cancel job: {str(e)}"
        )


@router.get("/statistics/summary", response_model=JobStatistics)
async def get_job_statistics(
    pipeline_type: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """Get job execution statistics"""
    job_service = JobService(db)
    stats = job_service.get_job_statistics(pipeline_type)
    return JobStatistics(**stats)

