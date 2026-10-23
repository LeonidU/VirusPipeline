# backend/app/api/v1/endpoints/jobs.py
"""
Job management endpoints for checking status, canceling jobs, etc.
"""

import logging
from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import desc

from app.db.session import get_db
from app.models.job import Job, JobStatus

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/jobs", tags=["jobs"])


# ============================================================
# IMPORTANT: Specific routes MUST come before parameterized routes!
# Otherwise /jobs/queue/status matches /{job_id} with job_id="queue"
# ============================================================


@router.get("/queue/status")
async def get_queue_status(
    db: Session = Depends(get_db)
):
    """
    Get current queue status.
    """
    try:
        running_count = db.query(Job).filter(Job.status == JobStatus.RUNNING).count()
        queued_count = db.query(Job).filter(Job.status == JobStatus.QUEUED).count()
        
        # Get queued jobs in order
        queued_jobs = db.query(Job).filter(
            Job.status == JobStatus.QUEUED
        ).order_by(Job.created_at).all()
        
        queue_list = []
        for idx, job in enumerate(queued_jobs, 1):
            priority_val = "normal"
            if hasattr(job, 'priority') and job.priority:
                priority_val = job.priority.value if hasattr(job.priority, 'value') else str(job.priority)
            
            queue_list.append({
                "position": idx,
                "job_id": job.job_id,
                "pipeline_type": job.pipeline_type,
                "priority": priority_val,
                "created_at": job.created_at.isoformat() if job.created_at else None
            })
        
        return {
            "running_jobs": running_count,
            "queued_jobs": queued_count,
            "queue": queue_list
        }
    except Exception as e:
        logger.error(f"Error getting queue status: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/statistics/summary")
async def get_job_statistics(
    db: Session = Depends(get_db)
):
    """
    Get job statistics summary.
    """
    try:
        total_jobs = db.query(Job).count()
        
        # Count by status
        status_counts = {}
        for status in JobStatus:
            count = db.query(Job).filter(Job.status == status).count()
            status_counts[status.value.lower()] = count
        
        # Calculate average execution time for completed jobs
        completed_jobs = db.query(Job).filter(
            Job.status == JobStatus.COMPLETED,
            Job.started_at.isnot(None),
            Job.completed_at.isnot(None)
        ).all()
        
        avg_execution_time = 0.0
        if completed_jobs:
            total_time = sum(
                (job.completed_at - job.started_at).total_seconds()
                for job in completed_jobs
            )
            avg_execution_time = round(total_time / len(completed_jobs), 2)
        
        return {
            "total_jobs": total_jobs,
            "status_counts": status_counts,
            "currently_running": status_counts.get("running", 0),
            "in_queue": status_counts.get("queued", 0),
            "average_execution_time_seconds": avg_execution_time
        }
    except Exception as e:
        logger.error(f"Error getting job statistics: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


# ============================================================
# Parameterized routes come AFTER specific routes
# ============================================================


@router.get("/{job_id}/status")
async def get_job_status(
    job_id: str,
    db: Session = Depends(get_db)
):
    """
    Get job status (lightweight endpoint for polling).
    """
    try:
        job = db.query(Job).filter(Job.job_id == job_id).first()
        
        if not job:
            raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
        
        # Safely get status value
        status_value = "unknown"
        if job.status:
            status_value = job.status.value if hasattr(job.status, 'value') else str(job.status)
        
        progress = getattr(job, 'progress', 0) or 0
        # A finished job is 100 % regardless of what the worker last wrote.
        if job.status == JobStatus.COMPLETED:
            progress = 100

        return {
            "job_id": job.job_id,
            "status": status_value,
            "progress": progress,
            "message": getattr(job, 'status_message', None),
            # Per-process breakdown written by the worker (see
            # workers/app/executor/nf_progress.py): {completed, total, running[], processes[]}
            "progress_detail": getattr(job, 'progress_detail', None),
            "error": getattr(job, 'error_message', None),
            "created_at": job.created_at.isoformat() if job.created_at else None,
            "started_at": job.started_at.isoformat() if job.started_at else None,
            "completed_at": job.completed_at.isoformat() if job.completed_at else None
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting job status for {job_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/{job_id}/cancel")
async def cancel_job(
    job_id: str,
    db: Session = Depends(get_db)
):
    """
    Cancel a pending or running job.
    """
    try:
        job = db.query(Job).filter(Job.job_id == job_id).first()
        
        if not job:
            raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
        
        # Check if job can be cancelled
        cancelable_statuses = [JobStatus.QUEUED, JobStatus.PENDING, JobStatus.RUNNING]
        if job.status not in cancelable_statuses:
            raise HTTPException(
                status_code=400,
                detail=f"Job {job_id} cannot be cancelled. Current status: {job.status.value}"
            )
        
        # Update job status
        job.status = JobStatus.CANCELLED
        job.completed_at = datetime.now(timezone.utc)
        if hasattr(job, 'status_message'):
            job.status_message = "Job cancelled by user"
        
        db.commit()
        db.refresh(job)
        
        logger.info(f"Job {job_id} cancelled")
        
        return {"job_id": job_id, "status": "cancelled", "message": "Job cancelled successfully"}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error cancelling job {job_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/{job_id}")
async def get_job(
    job_id: str,
    db: Session = Depends(get_db)
):
    """
    Get full job details by ID.
    """
    try:
        job = db.query(Job).filter(Job.job_id == job_id).first()
        
        if not job:
            raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
        
        # Safely build response dict
        status_value = "unknown"
        if job.status:
            status_value = job.status.value if hasattr(job.status, 'value') else str(job.status)
        
        return {
            "job_id": job.job_id,
            "pipeline_type": job.pipeline_type,
            "status": status_value,
            "progress": getattr(job, 'progress', 0) or 0,
            "status_message": getattr(job, 'status_message', None),
            "progress_detail": getattr(job, 'progress_detail', None),
            "error_message": getattr(job, 'error_message', None),
            "input_path": getattr(job, 'input_path', None) or getattr(job, 'input_file_path', None),
            "output_path": getattr(job, 'output_path', None) or getattr(job, 'output_file_path', None),
            "parameters": getattr(job, 'parameters', None),
            "result": getattr(job, 'result', None),
            "created_at": job.created_at.isoformat() if job.created_at else None,
            "started_at": job.started_at.isoformat() if job.started_at else None,
            "completed_at": job.completed_at.isoformat() if job.completed_at else None,
            "submitted_by": getattr(job, 'submitted_by', None),
            "celery_task_id": getattr(job, 'celery_task_id', None)
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting job {job_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


# Root route must come last
@router.get("/")
async def list_jobs(
    status: Optional[str] = Query(None, description="Filter by status"),
    pipeline_type: Optional[str] = Query(None, description="Filter by pipeline type"),
    limit: int = Query(50, ge=1, le=200, description="Maximum number of results"),
    offset: int = Query(0, ge=0, description="Offset for pagination"),
    db: Session = Depends(get_db)
):
    """
    List jobs with optional filtering.
    """
    try:
        query = db.query(Job)
        
        # Apply filters
        if status:
            try:
                status_enum = JobStatus(status.upper())
                query = query.filter(Job.status == status_enum)
            except ValueError:
                raise HTTPException(status_code=400, detail=f"Invalid status: {status}")
        
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        
        # Get total count
        total = query.count()
        
        # Apply pagination and ordering
        jobs = query.order_by(desc(Job.created_at)).offset(offset).limit(limit).all()
        
        # Build response
        job_list = []
        for job in jobs:
            status_value = "unknown"
            if job.status:
                status_value = job.status.value if hasattr(job.status, 'value') else str(job.status)
            
            job_list.append({
                "job_id": job.job_id,
                "pipeline_type": job.pipeline_type,
                "status": status_value,
                "progress": getattr(job, 'progress', 0) or 0,
                "created_at": job.created_at.isoformat() if job.created_at else None,
                "completed_at": job.completed_at.isoformat() if job.completed_at else None
            })
        
        return {
            "jobs": job_list,
            "total": total,
            "limit": limit,
            "offset": offset
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error listing jobs: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
