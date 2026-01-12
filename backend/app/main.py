# backend/app/main.py
import logging
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from contextlib import asynccontextmanager
from app.core.config import settings
from app.api.v1.endpoints import pipeline, jobs, monitoring, results
from app.db.init_db import init_db
from app.db.session import SessionLocal

# Configure logging
logging.basicConfig(
    level=settings.LOG_LEVEL,
    format=settings.LOG_FORMAT
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage application lifecycle"""
    # Startup
    logger.info("Starting Pipeline System API...")
    
    # Initialize database
    db = SessionLocal()
    try:
        init_db(db)
        logger.info("Database initialized")
    finally:
        db.close()
    
    yield
    
    # Shutdown
    logger.info("Shutting down Pipeline System API...")


# Create FastAPI application
app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    openapi_url=f"{settings.API_V1_PREFIX}/openapi.json",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan
)

# Configure CORS - allow all origins in development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allow all origins for development
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
    max_age=3600,
)


# Exception handlers
@app.exception_handler(404)
async def not_found_handler(request: Request, exc):
    return JSONResponse(
        status_code=404,
        content={"success": False, "error": "Resource not found", "detail": str(exc)}
    )


@app.exception_handler(500)
async def internal_error_handler(request: Request, exc):
    logger.error(f"Internal server error: {exc}")
    return JSONResponse(
        status_code=500,
        content={"success": False, "error": "Internal server error"}
    )


# Root endpoint
@app.get("/")
async def root():
    return {
        "name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "status": "running",
        "docs": "/docs",
        "api": settings.API_V1_PREFIX
    }


# Health check endpoint
@app.get("/health")
async def health():
    return {"status": "healthy"}


# Include routers
# NOTE: Frontend uses /pipeline (singular), so we register both for compatibility
app.include_router(
    pipeline.router,
    prefix=f"{settings.API_V1_PREFIX}/pipeline",  # Singular - matches frontend
    tags=["pipeline"]
)

app.include_router(
    pipeline.router,
    prefix=f"{settings.API_V1_PREFIX}/pipelines",  # Plural - for backward compatibility
    tags=["pipelines"]
)

app.include_router(
    jobs.router,
    prefix=f"{settings.API_V1_PREFIX}/jobs",
    tags=["jobs"]
)

app.include_router(
    results.router,
    prefix=f"{settings.API_V1_PREFIX}/results",
    tags=["results"]
)

app.include_router(
    monitoring.router,
    prefix=f"{settings.API_V1_PREFIX}/monitoring",
    tags=["monitoring"]
)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=8000,
        reload=True
    )
