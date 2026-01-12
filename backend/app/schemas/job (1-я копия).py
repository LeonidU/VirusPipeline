# backend/app/schemas/job.py
from typing import Optional, Dict, Any, List
from datetime import datetime
from pydantic import BaseModel, Field
from app.models.job import JobStatus, JobPriority


class JobCreate(BaseModel):
    """Schema for creating a job"""
    pipeline_type: str
    input_data: Dict[str, Any] = Field(default_factory=dict)
    parameters: Dict[str, Any] = Field(default_factory=dict)
    priority: JobPriority = Field(default=JobPriority.NORMAL)
    submitted_by: Optional[str] = None
    
    class Config:
        use_enum_values = True


class JobUpdate(BaseModel):
    """Schema for updating job status"""
    status: JobStatus
    output_data: Optional[Dict[str, Any]] = None
    error_message: Optional[str] = None
    
    class Config:
        use_enum_values = True


class JobResponse(BaseModel):
    """Schema for job response"""
    id: int
    job_id: str
    pipeline_type: str
    pipeline_name: str
    pipeline_version: Optional[str]
    status: JobStatus
    priority: JobPriority
    
    created_at: datetime
    queued_at: Optional[datetime]
    started_at: Optional[datetime]
    completed_at: Optional[datetime]
    
    execution_time_seconds: Optional[int]
    retry_count: int
    error_message: Optional[str]
    
    input_data: Optional[Dict[str, Any]]
    output_data: Optional[Dict[str, Any]]
    
    celery_task_id: Optional[str]
    worker_name: Optional[str]
    queue_name: str
    
    class Config:
        orm_mode = True
        use_enum_values = True
        json_encoders = {
            datetime: lambda v: v.isoformat() if v else None
        }


class JobStatusUpdate(BaseModel):
    """Schema for job status update from workers"""
    job_id: str
    status: JobStatus
    output_data: Optional[Dict[str, Any]] = None
    error_message: Optional[str] = None
    worker_name: Optional[str] = None
    
    class Config:
        use_enum_values = True


class JobStatistics(BaseModel):
    """Schema for job statistics"""
    total_jobs: int
    status_counts: Dict[str, int]
    average_execution_time_seconds: float
    currently_running: int
    in_queue: int


class QueuePosition(BaseModel):
    """Schema for queue position information"""
    job_id: str
    position: int
    estimated_wait_time_seconds: Optional[int]
    ahead_in_queue: int
