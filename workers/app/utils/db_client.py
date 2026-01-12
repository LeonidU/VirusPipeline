# workers/app/utils/db_client.py
"""PostgreSQL database client for job management."""

import os
from contextlib import contextmanager
from datetime import datetime
from enum import Enum
from typing import Any, Dict, Generator, Optional

from sqlalchemy import create_engine, Column, String, Integer, DateTime, Text, JSON
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session

from app.utils.logger import get_logger

logger = get_logger(__name__)

# SQLAlchemy setup
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://pipeline_user:password@postgres:5432/pipeline_db"
)
engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class JobStatus(str, Enum):
    """Job status enumeration."""
    PENDING = "pending"
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class Job(Base):
    """Job database model."""
    
    __tablename__ = "jobs"
    
    id = Column(String, primary_key=True)
    pipeline_type = Column(String, nullable=False)
    status = Column(String, default=JobStatus.PENDING.value)
    priority = Column(Integer, default=2)  # 0=critical, 1=high, 2=normal, 3=low
    
    input_data = Column(JSON, nullable=False)
    output_data = Column(JSON, nullable=True)
    
    progress = Column(Integer, default=0)
    message = Column(Text, nullable=True)
    error = Column(Text, nullable=True)
    
    celery_task_id = Column(String, nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow)
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    
    # File references
    input_file = Column(String, nullable=True)
    output_file = Column(String, nullable=True)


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
        """Get job by ID."""
        with get_db() as db:
            job = db.query(Job).filter(Job.id == job_id).first()
            if job:
                return {
                    "id": job.id,
                    "pipeline_type": job.pipeline_type,
                    "status": job.status,
                    "priority": job.priority,
                    "input_data": job.input_data,
                    "output_data": job.output_data,
                    "progress": job.progress,
                    "message": job.message,
                    "error": job.error,
                    "celery_task_id": job.celery_task_id,
                    "created_at": job.created_at.isoformat() if job.created_at else None,
                    "started_at": job.started_at.isoformat() if job.started_at else None,
                    "completed_at": job.completed_at.isoformat() if job.completed_at else None,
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
    ) -> bool:
        """Update job status and metadata."""
        with get_db() as db:
            job = db.query(Job).filter(Job.id == job_id).first()
            if not job:
                logger.error(f"Job {job_id} not found")
                return False
            
            job.status = status.value
            
            if message is not None:
                job.message = message
            if progress is not None:
                job.progress = progress
            if error is not None:
                job.error = error
            if output_data is not None:
                job.output_data = output_data
            if output_file is not None:
                job.output_file = output_file
            if celery_task_id is not None:
                job.celery_task_id = celery_task_id
            
            # Set timestamps
            if status == JobStatus.RUNNING and not job.started_at:
                job.started_at = datetime.utcnow()
            elif status in (JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED):
                job.completed_at = datetime.utcnow()
            
            db.commit()
            logger.info(f"Job {job_id} status updated to {status.value}")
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
                    "pipeline_type": job.pipeline_type,
                    "priority": job.priority,
                    "input_data": job.input_data,
                    "input_file": job.input_file,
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


# Create tables (safe to call multiple times)
try:
    Base.metadata.create_all(bind=engine)
except Exception as e:
    logger.warning(f"Could not create tables: {e}")

# Export client instance
db_client = DBClient()
