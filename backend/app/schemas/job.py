# backend/app/schemas/job.py
"""
Pydantic schemas for job-related API requests and responses.
"""

from datetime import datetime
from typing import Optional, List, Any, Dict
from pydantic import BaseModel, ConfigDict, Field


# ============================================================
# Job Creation and Update Schemas
# ============================================================

class JobCreate(BaseModel):
    """Schema for creating a new job."""
    job_id: str
    pipeline_type: str
    pipeline_name: Optional[str] = None
    parameters: Optional[Dict[str, Any]] = None
    input_data: Optional[Dict[str, Any]] = None
    priority: Optional[int] = 2
    submitted_by: Optional[str] = None
    source_ip: Optional[str] = None
    input_file_path: Optional[str] = None


class JobUpdate(BaseModel):
    """Schema for updating a job."""
    status: Optional[str] = None
    progress: Optional[int] = None
    status_message: Optional[str] = None
    error_message: Optional[str] = None
    result: Optional[Dict[str, Any]] = None
    output_path: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None


class JobStatusUpdate(BaseModel):
    """Schema for status updates (used by workers)."""
    status: str
    progress: Optional[int] = None
    message: Optional[str] = None
    error: Optional[str] = None
    result: Optional[Dict[str, Any]] = None


# ============================================================
# Job Response Schemas
# ============================================================

class JobStatusResponse(BaseModel):
    """Lightweight status response for polling."""
    job_id: str
    status: str
    progress: int = 0
    message: Optional[str] = None
    progress_detail: Optional[Dict[str, Any]] = None
    error: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None


class JobResponse(BaseModel):
    """Full job details response."""
    model_config = ConfigDict(from_attributes=True)
    
    job_id: str
    pipeline_type: str
    status: str
    progress: Optional[int] = 0
    status_message: Optional[str] = None
    progress_detail: Optional[Dict[str, Any]] = None
    error_message: Optional[str] = None

    # Input/Output
    input_path: Optional[str] = None
    output_path: Optional[str] = None
    parameters: Optional[Dict[str, Any]] = None
    result: Optional[Dict[str, Any]] = None
    
    # Timestamps
    created_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    
    # Metadata
    submitted_by: Optional[str] = None
    celery_task_id: Optional[str] = None

    @classmethod
    def model_validate(cls, obj, **kwargs):
        """Custom validation to handle enum conversion."""
        if hasattr(obj, '__dict__'):
            data = {}
            for field in cls.model_fields:
                value = getattr(obj, field, None)
                # Convert enum to string
                if hasattr(value, 'value'):
                    value = value.value
                data[field] = value
            return cls(**data)
        return super().model_validate(obj, **kwargs)


class JobListResponse(BaseModel):
    """Paginated job list response."""
    jobs: List[JobResponse]
    total: int
    limit: int
    offset: int


# ============================================================
# Task Status Response (for frontend compatibility)
# ============================================================

class TaskStatusResponse(BaseModel):
    """Response for task status queries (frontend compatible)."""
    taskId: str = Field(..., alias="task_id")
    status: str
    progress: int = 0
    message: Optional[str] = None
    error: Optional[str] = None
    result: Optional[Dict[str, Any]] = None
    createdAt: Optional[datetime] = Field(None, alias="created_at")
    startedAt: Optional[datetime] = Field(None, alias="started_at")
    completedAt: Optional[datetime] = Field(None, alias="completed_at")
    
    model_config = ConfigDict(populate_by_name=True)


# ============================================================
# Results Schemas
# ============================================================

class VirusResult(BaseModel):
    """Schema for virus identification result."""
    virus_name: Optional[str] = None
    virus_id: Optional[str] = None
    taxonomy: Optional[str] = None
    confidence: Optional[float] = None
    coverage: Optional[float] = None
    identity: Optional[float] = None
    sequence_count: Optional[int] = None
    additional_info: Optional[Dict[str, Any]] = None


class GetResultsResponse(BaseModel):
    """Response for getting job results."""
    taskId: str = Field(..., alias="task_id")
    status: str
    pipelineType: str = Field(..., alias="pipeline_type")
    result: Optional[Dict[str, Any]] = None
    viruses: Optional[List[VirusResult]] = None
    phylogeneticTree: Optional[str] = Field(None, alias="phylogenetic_tree")
    outputFiles: Optional[List[str]] = Field(None, alias="output_files")
    executionTime: Optional[float] = Field(None, alias="execution_time")
    error: Optional[str] = None
    
    model_config = ConfigDict(populate_by_name=True)


# ============================================================
# Queue and Statistics Schemas
# ============================================================

class QueuePosition(BaseModel):
    """Schema for queue position information."""
    position: int
    job_id: str
    pipeline_type: str
    priority: str
    created_at: Optional[datetime] = None
    estimated_wait: Optional[int] = None  # seconds


class JobStatistics(BaseModel):
    """Schema for job statistics summary."""
    total_jobs: int = 0
    status_counts: Dict[str, int] = Field(default_factory=dict)
    currently_running: int = 0
    in_queue: int = 0
    average_execution_time_seconds: float = 0.0
    jobs_by_pipeline: Optional[Dict[str, int]] = None
    jobs_last_24h: Optional[int] = None
    jobs_last_7d: Optional[int] = None
