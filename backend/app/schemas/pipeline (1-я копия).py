# backend/app/schemas/pipeline.py
from typing import Optional, Dict, Any
from datetime import datetime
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
        schema_extra = {
            "example": {
                "pipeline_type": "data_processing",
                "input_data": {
                    "source_file": "data/input.csv",
                    "format": "csv"
                },
                "parameters": {
                    "processing_steps": ["clean", "transform", "analyze"],
                    "output_format": "parquet"
                },
                "priority": "normal"
            }
        }


class PipelineResponse(BaseModel):
    """Schema for pipeline type information"""
    id: int
    type: str
    name: str
    description: Optional[str]
    version: str
    queue_name: str
    max_concurrent_jobs: int
    is_active: bool
    parameter_schema: Optional[Dict[str, Any]]
    
    class Config:
        orm_mode = True
