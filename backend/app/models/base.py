# backend/app/models/base.py
from sqlalchemy.ext.declarative import declarative_base

Base = declarative_base()


# backend/app/models/pipeline.py
from datetime import datetime
from sqlalchemy import Column, Integer, String, DateTime, JSON, Boolean, Text
from sqlalchemy.sql import func
from .base import Base


class Pipeline(Base):
    """Pipeline type definitions and configurations"""
    __tablename__ = "pipelines"
    
    id = Column(Integer, primary_key=True, index=True)
    type = Column(String(100), unique=True, nullable=False, index=True)
    name = Column(String(255), nullable=False)
    description = Column(Text)
    version = Column(String(50), nullable=False)
    
    # Configuration
    default_config = Column(JSON)
    parameter_schema = Column(JSON)  # JSON Schema for validation
    max_execution_time = Column(Integer, default=3600)  # seconds
    
    # Queue configuration
    queue_name = Column(String(100), default="default")
    priority = Column(Integer, default=2)
    max_concurrent_jobs = Column(Integer, default=1)
    
    # Status
    is_active = Column(Boolean, default=True)
    is_deprecated = Column(Boolean, default=False)
    
    # Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    
    def __repr__(self):
        return f"<Pipeline(type={self.type}, name={self.name}, version={self.version})>"

