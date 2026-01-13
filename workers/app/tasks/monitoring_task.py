# workers/app/tasks/monitoring_task.py
"""Monitoring and queue processing tasks."""

import logging
from datetime import datetime, timedelta, timezone
from typing import Dict, Any

from app.celery_app import celery_app
from app.utils.db_client import DBClient, JobStatus
from app.utils.redis_client import RedisClient

logger = logging.getLogger(__name__)


@celery_app.task(name='app.tasks.monitoring_task.process_queued_jobs')
def process_queued_jobs() -> Dict[str, Any]:
    """
    Periodic task to process queued jobs and start execution when slots are available.
    """
    try:
        db_client = DBClient()
        redis_client = RedisClient()
        
        # Get pending jobs
        pending_jobs = db_client.get_pending_jobs(limit=10)
        jobs_started = 0
        
        for job in pending_jobs:
            job_id = job["job_id"]  # Use public job_id, not internal id
            pipeline_type = job["pipeline_type"]
            
            # Check concurrency (simple limit of 5 per pipeline type)
            running_count = redis_client.get_running_jobs_count(pipeline_type)
            if running_count >= 5:
                continue
            
            # Import here to avoid circular imports
            from app.tasks.pipeline_task import execute_pipeline
            
            # Dispatch the job
            execute_pipeline.apply_async(
                args=[
                    job_id,
                    pipeline_type,
                    job.get("input_file_path"),  # Correct field name
                    job.get("parameters"),  # Use parameters field
                ],
                queue="pipeline",
            )
            
            # Update status to queued
            db_client.update_job_status(
                job_id,
                JobStatus.QUEUED,
                message="Job dispatched to worker",
            )
            
            jobs_started += 1
            logger.info(f"Dispatched job {job_id}")
        
        if jobs_started > 0:
            logger.info(f"Started {jobs_started} queued jobs")
        
        return {"jobs_started": jobs_started}
        
    except Exception as e:
        logger.error(f"Failed to process queued jobs: {e}")
        return {"error": str(e)}


@celery_app.task(name='app.tasks.monitoring_task.health_check')
def health_check() -> Dict[str, Any]:
    """
    Health check task to ensure workers are responsive.
    """
    return {
        "status": "healthy",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@celery_app.task(name='app.tasks.monitoring_task.check_stuck_jobs')
def check_stuck_jobs() -> Dict[str, Any]:
    """
    Check for jobs that are stuck in running state and handle them.
    """
    try:
        db_client = DBClient()
        
        # Find jobs that have been running for too long (> 2 hours)
        stuck_threshold = datetime.now(timezone.utc) - timedelta(hours=2)
        stuck_jobs = db_client.get_stuck_jobs(stuck_threshold) if hasattr(db_client, 'get_stuck_jobs') else []
        
        handled_count = 0
        for job in stuck_jobs:
            logger.warning(f"Found stuck job: {job['job_id']}")
            
            # Check if the Celery task is still active
            if job.get('celery_task_id'):
                result = celery_app.AsyncResult(job['celery_task_id'])
                
                if result.state in ['PENDING', 'FAILURE']:
                    # Task is not running, mark job as failed
                    db_client.update_job_status(
                        job_id=job['job_id'],
                        status=JobStatus.FAILED,
                        error='Job stuck in running state, task not found',
                    )
                    handled_count += 1
                    logger.info(f"Marked stuck job {job['job_id']} as failed")
        
        return {"stuck_jobs_found": len(stuck_jobs), "handled": handled_count}
        
    except Exception as e:
        logger.error(f"Failed to check stuck jobs: {e}")
        return {"error": str(e)}
