# backend/app/api/v1/endpoints/__init__.py
"""API v1 endpoints"""
from . import pipeline, jobs, monitoring

__all__ = ["pipeline", "jobs", "monitoring"]

# backend/app/__init__.py
"""Pipeline System Backend Application"""
__version__ = "1.0.0"
