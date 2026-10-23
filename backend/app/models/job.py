# backend/app/models/job.py
from datetime import datetime
from enum import Enum as PyEnum
from sqlalchemy import Column, Integer, String, DateTime, JSON, Text, Enum, Index, ForeignKey, Boolean
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from .base import Base


class JobStatus(PyEnum):
    """Job execution status enumeration"""
    PENDING = "pending"
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"
    RETRYING = "retrying"


class JobPriority(PyEnum):
    """Job priority levels"""
    LOW = 1
    NORMAL = 2
    HIGH = 3
    CRITICAL = 4


class Job(Base):
    """Job execution model for tracking pipeline runs"""
    __tablename__ = "jobs"
    
    id = Column(Integer, primary_key=True, index=True)
    job_id = Column(String(255), unique=True, index=True, nullable=False)
    
    # Pipeline information
    pipeline_type = Column(String(100), nullable=False, index=True)
    pipeline_name = Column(String(255), nullable=False)
    pipeline_version = Column(String(50))
    
    # Job metadata
    status = Column(Enum(JobStatus), default=JobStatus.PENDING, nullable=False, index=True)
    priority = Column(Enum(JobPriority), default=JobPriority.NORMAL, nullable=False)
    
    # Progress tracking — written by the worker (workers/app/utils/db_client.py)
    # progress: 0-100 = completed Nextflow processes / total processes of the run
    # status_message: what the pipeline is doing right now
    # progress_detail: per-process breakdown {completed, total, running, processes[]}
    progress = Column(Integer, default=0)
    status_message = Column(Text)
    progress_detail = Column(JSON)
    
    # Execution details
    celery_task_id = Column(String(255), unique=True, index=True)
    worker_name = Column(String(255))
    queue_name = Column(String(100), default="default")
    
    # Timing information
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
    queued_at = Column(DateTime(timezone=True))
    started_at = Column(DateTime(timezone=True))
    completed_at = Column(DateTime(timezone=True))
    
    # Job configuration and results
    input_data = Column(JSON)
    parameters = Column(JSON)
    output_data = Column(JSON)
    result = Column(JSON)  # Store pipeline results
    error_message = Column(Text)
    
    # Resource tracking
    execution_time_seconds = Column(Integer)
    retry_count = Column(Integer, default=0)
    max_retries = Column(Integer, default=3)
    
    # User/source tracking
    submitted_by = Column(String(255))
    source_ip = Column(String(45))
    
    # File references (MinIO)
    input_file_path = Column(String(500))
    output_file_path = Column(String(500))
    log_file_path = Column(String(500))
    
    # Aliases for compatibility
    @property
    def input_path(self):
        return self.input_file_path
    
    @property
    def output_path(self):
        return self.output_file_path
    
    # Relationships
    parent_job_id = Column(Integer, ForeignKey("jobs.id"))
    parent_job = relationship("Job", remote_side=[id], backref="child_jobs")
    
    # Flags
    is_test = Column(Boolean, default=False)
    is_scheduled = Column(Boolean, default=False)
    
    # Composite indexes for common queries
    __table_args__ = (
        Index('idx_status_priority_created', 'status', 'priority', 'created_at'),
        Index('idx_pipeline_type_status', 'pipeline_type', 'status'),
        Index('idx_created_at_desc', created_at.desc()),
    )
    
    def __repr__(self):
        return f"<Job(id={self.id}, job_id={self.job_id}, status={self.status})>"
    
    def to_dict(self):
        """Convert job to dictionary representation"""
        return {
            "id": self.id,
            "job_id": self.job_id,
            "pipeline_type": self.pipeline_type,
            "pipeline_name": self.pipeline_name,
            "status": self.status.value if self.status else None,
            "priority": self.priority.value if self.priority else None,
            "progress": self.progress or 0,
            "status_message": self.status_message,
            "progress_detail": self.progress_detail,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "completed_at": self.completed_at.isoformat() if self.completed_at else None,
            "execution_time_seconds": self.execution_time_seconds,
            "retry_count": self.retry_count,
            "error_message": self.error_message,
            "result": self.result
        }
