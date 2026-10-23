# backend/app/main.py
"""
FastAPI application entry point for Pipeline System API.
"""

import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.db.session import engine, SessionLocal
from app.db.base import Base
from app.db.migrations import ensure_columns
from app.api.v1.router import api_router
from app.api.websocket.handlers import router as websocket_router
from app.core.auth import ensure_default_admin

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    logger.info("Starting Pipeline System API...")

    # Create database tables (creates the new `users` table; existing tables
    # are left untouched).
    Base.metadata.create_all(bind=engine)
    # create_all() does not add new columns to existing tables — do that here.
    ensure_columns(engine)
    logger.info("Database initialized")

    # Bootstrap the first admin if no users exist yet.
    db = SessionLocal()
    try:
        ensure_default_admin(db)
    finally:
        db.close()

    yield

    logger.info("Shutting down Pipeline System API...")


app = FastAPI(
    title="Pipeline System API",
    description="API for managing bioinformatics pipeline jobs",
    version="1.0.0",
    lifespan=lifespan
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # In production, specify exact origins
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include API routes
app.include_router(api_router, prefix="/api/v1")

# Include WebSocket routes at root level (not under /api/v1)
app.include_router(websocket_router)


@app.get("/")
async def root():
    return {
        "message": "Pipeline System API",
        "docs": "/docs",
        "version": "1.0.0"
    }


@app.get("/health")
async def health_check():
    return {"status": "healthy"}
