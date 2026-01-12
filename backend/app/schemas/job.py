# backend/app/schemas/job.py
from datetime import datetime
from typing import Optional, Dict, Any, List
from pydantic import BaseModel, Field
from app.models.job import JobStatus, JobPriority


class JobCreate(BaseModel):
    """Schema for creating a new job"""
    pipeline_type: str
    pipeline_name: str = ""
    parameters: Optional[Dict[str, Any]] = None
    input_data: Optional[Dict[str, Any]] = None
    priority: JobPriority = JobPriority.NORMAL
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
    pipeline_version: Optional[str] = None
    status: JobStatus
    priority: JobPriority
    
    created_at: datetime
    queued_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    
    execution_time_seconds: Optional[int] = None
    retry_count: int = 0
    error_message: Optional[str] = None
    
    input_data: Optional[Dict[str, Any]] = None
    output_data: Optional[Dict[str, Any]] = None
    input_file_path: Optional[str] = None
    output_file_path: Optional[str] = None
    
    celery_task_id: Optional[str] = None
    worker_name: Optional[str] = None
    queue_name: str = "default"
    
    class Config:
        from_attributes = True
        use_enum_values = True


class JobStatusUpdate(BaseModel):
    """Schema for updating job status"""
    status: JobStatus
    error_message: Optional[str] = None
    
    class Config:
        use_enum_values = True


class JobStatistics(BaseModel):
    """Schema for job statistics"""
    total_jobs: int
    pending_jobs: int = 0
    queued_jobs: int = 0
    running_jobs: int = 0
    completed_jobs: int = 0
    failed_jobs: int = 0
    average_execution_time: Optional[float] = None
    success_rate: Optional[float] = None


class TaskStatusResponse(BaseModel):
    """Schema for task status (frontend format)"""
    task_id: str = Field(..., serialization_alias="taskId")
    status: str
    progress: int = 0
    message: Optional[str] = None
    sequences_processed: Optional[int] = Field(default=None, serialization_alias="sequencesProcessed")
    total_sequences: Optional[int] = Field(default=None, serialization_alias="totalSequences")
    
    class Config:
        populate_by_name = True


class VirusResult(BaseModel):
    """Schema for virus identification result"""
    species: str
    confidence: float
    coverage: float
    mutations: int


class PhylogeneticEdge(BaseModel):
    """Schema for phylogenetic tree edge"""
    from_node: str = Field(..., serialization_alias="from")
    to_node: str = Field(..., serialization_alias="to")
    distance: float
    
    class Config:
        populate_by_name = True


class PhylogeneticData(BaseModel):
    """Schema for phylogenetic tree data"""
    nodes: List[str]
    edges: List[PhylogeneticEdge]


class GetResultsResponse(BaseModel):
    """Schema for results response"""
    task_id: str = Field(..., serialization_alias="taskId")
    viruses: List[VirusResult]
    phylogenetic_data: Optional[PhylogeneticData] = Field(default=None, serialization_alias="phylogeneticData")
    
    class Config:
        populate_by_name = True


class QueuePosition(BaseModel):
    """Schema for queue position information"""
    job_id: str
    position: int
    estimated_wait_time_seconds: Optional[int] = None
    ahead_in_queue: int = 0
