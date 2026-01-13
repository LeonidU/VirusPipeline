# workers/app/tasks/cleanup_task.py
"""Cleanup and maintenance tasks."""

import logging
from datetime import datetime, timedelta, timezone
from typing import Dict, Any

from app.celery_app import celery_app
from app.utils.db_client import DBClient, JobStatus
from app.utils.storage_client import StorageClient

logger = logging.getLogger(__name__)


@celery_app.task(name='app.tasks.cleanup_task.cleanup_old_jobs')
def cleanup_old_jobs(days: int = 30) -> Dict[str, Any]:
    """
    Clean up old job records and associated files.
    
    Args:
        days: Delete jobs older than this many days
    """
    try:
        db_client = DBClient()
        storage_client = StorageClient()
        
        # Clean up jobs older than specified days
        cutoff_date = datetime.now(timezone.utc) - timedelta(days=days)
        
        # Get old completed/failed jobs
        old_jobs = db_client.get_jobs_before_date(cutoff_date) if hasattr(db_client, 'get_jobs_before_date') else []
        cleaned_count = 0
        
        for job in old_jobs:
            try:
                # Delete associated files from storage
                if job.get('output_file_path'):
                    try:
                        storage_client.delete_file(job['output_file_path'])
                    except Exception as e:
                        logger.warning(f"Failed to delete output file: {e}")
                
                # Delete job record if method exists
                if hasattr(db_client, 'delete_job'):
                    db_client.delete_job(job['job_id'])
                    cleaned_count += 1
                    
            except Exception as e:
                logger.error(f"Failed to clean job {job.get('job_id')}: {e}")
        
        logger.info(f"Cleaned up {cleaned_count} old jobs")
        return {"jobs_cleaned": cleaned_count}
        
    except Exception as e:
        logger.error(f"Failed to cleanup old jobs: {e}")
        return {"error": str(e)}
