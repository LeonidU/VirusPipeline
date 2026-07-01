# backend/app/schemas/pipeline.py
from datetime import datetime
from typing import Optional, Dict, Any, List, Union
from pydantic import BaseModel, Field
from app.models.job import JobPriority


class PipelineSubmit(BaseModel):
    """Schema for submitting a pipeline job"""
    pipeline_type: str = Field(..., description="Type of pipeline to execute")
    input_data: Dict[str, Any] = Field(default_factory=dict, description="Input data for the pipeline")
    parameters: Optional[Dict[str, Any]] = Field(default_factory=dict, description="Pipeline parameters")
    priority: Optional[JobPriority] = Field(default=JobPriority.NORMAL, description="Job priority")
    submitted_by: Optional[str] = Field(None, description="User or system submitting the job")
    
    class Config:
        use_enum_values = True
        json_schema_extra = {
            "example": {
                "pipeline_type": "virus_identification",
                "input_data": {
                    "source_file": "sequences.fasta",
                    "format": "fasta"
                },
                "parameters": {
                    "database": "viral_refseq",
                    "min_coverage": 80
                },
                "priority": "normal"
            }
        }


class PipelineResponse(BaseModel):
    """Schema for pipeline type information"""
    id: int
    type: str
    name: str
    description: Optional[str] = None
    version: str
    queue_name: str = "default"
    max_concurrent_jobs: int = 1
    max_execution_time: int = 7200
    is_active: bool = True
    default_config: Optional[Dict[str, Any]] = None
    parameter_schema: Optional[Dict[str, Any]] = None
    
    class Config:
        from_attributes = True


class SubmitResponse(BaseModel):
    """Response schema for successful pipeline submission"""
    task_id: str = Field(..., serialization_alias="taskId")
    message: str
    status: str = "pending"
    
    class Config:
        populate_by_name = True


class ApiResponseWrapper(BaseModel):
    """Standard API response wrapper"""
    success: bool = True
    data: Optional[Any] = None
    message: Optional[str] = None
    error: Optional[str] = None
