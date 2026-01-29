# backend/app/api/v1/router.py
"""
API router aggregation - includes all v1 endpoints.
"""

from fastapi import APIRouter

# Import routers from endpoint modules
from app.api.v1.endpoints.pipeline import router as pipeline_router
from app.api.v1.endpoints.jobs import router as jobs_router
from app.api.v1.endpoints.monitoring import router as monitoring_router
from app.api.v1.endpoints.results import router as results_router
from app.api.v1.endpoints.storage import router as storage_router

api_router = APIRouter()

# Include all endpoint routers
# Pipeline endpoints: /api/v1/pipeline/...
api_router.include_router(pipeline_router, prefix="/pipeline")

# Jobs endpoints: /api/v1/jobs/...
api_router.include_router(jobs_router)

# Monitoring endpoints: /api/v1/monitoring/...
api_router.include_router(monitoring_router)

# Results endpoints: /api/v1/results/...
api_router.include_router(results_router)

# Storage endpoints: /api/v1/storage/...
api_router.include_router(storage_router)
