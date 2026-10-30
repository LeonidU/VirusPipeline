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
from app.api.v1.endpoints.auth import router as auth_router
from app.api.v1.endpoints.users import router as users_router
from app.api.v1.endpoints.uploads import router as uploads_router
from app.api.v1.endpoints.contigs import router as contigs_router
from app.api.v1.endpoints.reports import router as reports_router

api_router = APIRouter()

# Auth endpoints: /api/v1/auth/...
api_router.include_router(auth_router)

# Admin user-management endpoints: /api/v1/users/...
api_router.include_router(users_router)

# Pipeline endpoints: /api/v1/pipeline/...
api_router.include_router(pipeline_router, prefix="/pipeline")

# Chunked uploads of pipeline input files
api_router.include_router(uploads_router, prefix="/uploads", tags=["uploads"])

# Jobs endpoints: /api/v1/jobs/...
api_router.include_router(jobs_router)

# Monitoring endpoints: /api/v1/monitoring/...
api_router.include_router(monitoring_router)

# Results endpoints: /api/v1/results/...
api_router.include_router(results_router)

# Storage endpoints: /api/v1/storage/...
api_router.include_router(storage_router)
api_router.include_router(contigs_router)

# Per-job HTML report (REPORTS_ON): /api/v1/reports/...
api_router.include_router(reports_router)
