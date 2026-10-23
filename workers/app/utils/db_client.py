# workers/app/utils/db_client.py
"""PostgreSQL database client for job management."""

import os
from contextlib import contextmanager
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, Generator, Optional

from sqlalchemy import create_engine, func, Column, String, Integer, DateTime, Text, JSON, Boolean
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session

from app.utils.logger import get_logger


def utc_now() -> datetime:
    """Return current UTC time as timezone-aware datetime."""
    return datetime.now(timezone.utc)

logger = get_logger(__name__)

# SQLAlchemy setup
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://pipeline_user:f5wjZ6hNLUWmeDVE@postgres:5432/pipeline_db"
)
engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class JobStatus(str, Enum):
    """Job status enumeration - must match backend enum values (UPPERCASE)."""
    PENDING = "PENDING"
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


class Job(Base):
    """Job database model - matches backend schema."""
    
    __tablename__ = "jobs"
    
    # Primary key (internal auto-increment)
    id = Column(Integer, primary_key=True, autoincrement=True)
    
    # Public job identifier (JOB-XXXXXXXXXXXX)
    job_id = Column(String(255), unique=True, nullable=False, index=True)
    
    # Pipeline info
    pipeline_type = Column(String(100), nullable=False)
    pipeline_name = Column(String(255), nullable=True)
    pipeline_version = Column(String(50), nullable=True)
    
    # Status and priority
    status = Column(String(50), default=JobStatus.PENDING.value)
    priority = Column(String(50), default='NORMAL')  # CRITICAL, HIGH, NORMAL, LOW

    # Progress tracking — same columns as backend/app/models/job.py.
    # progress: 0-100 (= completed Nextflow processes / total for wf-vera)
    # status_message: human-readable "what is happening now"
    # progress_detail: per-process breakdown (NextflowProgressTracker snapshot)
    progress = Column(Integer, default=0)
    status_message = Column(Text, nullable=True)
    progress_detail = Column(JSON, nullable=True)

    # Celery/Worker info
    celery_task_id = Column(String(255), nullable=True)
    worker_name = Column(String(255), nullable=True)
    queue_name = Column(String(100), nullable=True)
    
    # Timestamps
    created_at = Column(DateTime(timezone=True), default=utc_now)
    queued_at = Column(DateTime, nullable=True)
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    
    # Data (JSON)
    input_data = Column(JSON, nullable=True)
    parameters = Column(JSON, nullable=True)
    output_data = Column(JSON, nullable=True)
    
    # Error handling
    error_message = Column(Text, nullable=True)
    execution_time_seconds = Column(Integer, nullable=True)
    retry_count = Column(Integer, default=0)
    max_retries = Column(Integer, default=3)
    
    # Tracking/audit
    submitted_by = Column(String(255), nullable=True)
    source_ip = Column(String(45), nullable=True)
    
    # File references
    input_file_path = Column(String(500), nullable=True)
    output_file_path = Column(String(500), nullable=True)
    log_file_path = Column(String(500), nullable=True)
    
    # Job hierarchy
    parent_job_id = Column(String(255), nullable=True)
    
    # Flags
    is_test = Column(Boolean, default=False)
    is_scheduled = Column(Boolean, default=False)


@contextmanager
def get_db() -> Generator[Session, None, None]:
    """Get database session context manager."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


class DBClient:
    """Database client for job operations."""
    
    @staticmethod
    def get_job(job_id: str) -> Optional[Dict[str, Any]]:
        """Get job by job_id (public identifier)."""
        with get_db() as db:
            job = db.query(Job).filter(Job.job_id == job_id).first()
            if job:
                return {
                    "id": job.id,
                    "job_id": job.job_id,
                    "pipeline_type": job.pipeline_type,
                    "pipeline_name": job.pipeline_name,
                    "status": job.status,
                    "priority": job.priority,
                    "celery_task_id": job.celery_task_id,
                    "input_data": job.input_data,
                    "parameters": job.parameters,
                    "output_data": job.output_data,
                    "error_message": job.error_message,
                    "progress": job.progress or 0,
                    "status_message": job.status_message,
                    "progress_detail": job.progress_detail,
                    "execution_time_seconds": job.execution_time_seconds,
                    "created_at": job.created_at.isoformat() if job.created_at else None,
                    "started_at": job.started_at.isoformat() if job.started_at else None,
                    "completed_at": job.completed_at.isoformat() if job.completed_at else None,
                    "input_file_path": job.input_file_path,
                    "output_file_path": job.output_file_path,
                }
            return None
    
    @staticmethod
    def update_job_status(
        job_id: str,
        status: JobStatus,
        message: Optional[str] = None,
        progress: Optional[int] = None,
        error: Optional[str] = None,
        output_data: Optional[Dict] = None,
        output_file: Optional[str] = None,
        celery_task_id: Optional[str] = None,
        progress_detail: Optional[Dict] = None,
    ) -> bool:
        """Update job status and metadata.

        `progress`, `message` and `progress_detail` are only written when given,
        so a status-only update keeps the last reported progress.
        """
        with get_db() as db:
            job = db.query(Job).filter(Job.job_id == job_id).first()
            if not job:
                logger.error(f"Job {job_id} not found")
                return False

            job.status = status.value

            if progress is not None:
                job.progress = max(0, min(100, int(progress)))
            if message is not None:
                job.status_message = message
            if progress_detail is not None:
                job.progress_detail = progress_detail

            if error is not None:
                job.error_message = error
            if output_data is not None:
                job.output_data = output_data
            if output_file is not None:
                job.output_file_path = output_file
            if celery_task_id is not None:
                job.celery_task_id = celery_task_id
            
            # Set timestamps based on status
            if status == JobStatus.QUEUED and not job.queued_at:
                job.queued_at = utc_now()
            elif status == JobStatus.RUNNING and not job.started_at:
                job.started_at = utc_now()
            elif status in (JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED):
                job.completed_at = utc_now()
                # Calculate execution time
                if job.started_at:
                    job.execution_time_seconds = int(
                        (job.completed_at - job.started_at).total_seconds()
                    )
            
            db.commit()
            logger.info(
                f"Job {job_id} status={status.value}"
                + (f" progress={job.progress}%" if progress is not None else "")
                + (f" msg={message!r}" if message else "")
            )
            return True
    
    @staticmethod
    def get_pending_jobs(pipeline_type: Optional[str] = None, limit: int = 10) -> list:
        """Get pending jobs ordered by priority."""
        with get_db() as db:
            query = db.query(Job).filter(Job.status == JobStatus.PENDING.value)
            
            if pipeline_type:
                query = query.filter(Job.pipeline_type == pipeline_type)
            
            jobs = query.order_by(Job.priority, Job.created_at).limit(limit).all()
            
            return [
                {
                    "id": job.id,
                    "job_id": job.job_id,
                    "pipeline_type": job.pipeline_type,
                    "priority": job.priority,
                    "input_data": job.input_data,
                    "parameters": job.parameters,
                    "input_file_path": job.input_file_path,
                }
                for job in jobs
            ]
    
    @staticmethod
    def count_running_jobs(pipeline_type: Optional[str] = None) -> int:
        """Count currently running jobs."""
        with get_db() as db:
            query = db.query(Job).filter(Job.status == JobStatus.RUNNING.value)
            
            if pipeline_type:
                query = query.filter(Job.pipeline_type == pipeline_type)
            
            return query.count()
    
    @staticmethod
    def get_stuck_jobs(threshold: datetime) -> list:
        """Get jobs that have been running longer than threshold."""
        with get_db() as db:
            jobs = db.query(Job).filter(
                Job.status == JobStatus.RUNNING.value,
                Job.started_at < threshold
            ).all()
            
            return [
                {
                    "id": job.id,
                    "job_id": job.job_id,
                    "celery_task_id": job.celery_task_id,
                    "started_at": job.started_at.isoformat() if job.started_at else None,
                }
                for job in jobs
            ]
    
    @staticmethod
    def get_jobs_before_date(cutoff_date: datetime) -> list:
        """Finished jobs (completed / failed / cancelled) that ended before cutoff_date.

        Jobs that never recorded completed_at fall back to created_at, so a job
        that failed before it was marked as such still ages out.
        """
        with get_db() as db:
            jobs = db.query(Job).filter(
                Job.status.in_([
                    JobStatus.COMPLETED.value,
                    JobStatus.FAILED.value,
                    JobStatus.CANCELLED.value,
                ]),
                func.coalesce(Job.completed_at, Job.created_at) < cutoff_date,
            ).all()

            return [
                {
                    "id": job.id,
                    "job_id": job.job_id,
                    "status": job.status,
                    "completed_at": (job.completed_at or job.created_at),
                    "output_file_path": job.output_file_path,
                    "input_data": job.input_data or {},
                }
                for job in jobs
            ]

    @staticmethod
    def delete_job(job_id: str) -> bool:
        """Delete a job by job_id."""
        with get_db() as db:
            job = db.query(Job).filter(Job.job_id == job_id).first()
            if job:
                db.delete(job)
                db.commit()
                logger.info(f"Deleted job {job_id}")
                return True
            return False


# Export client instance
db_client = DBClient()
