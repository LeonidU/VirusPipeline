# backend/app/api/v1/endpoints/monitoring.py
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.queue_service import QueueService

router = APIRouter()


@router.get("/health")
async def health_check():
    """Health check endpoint"""
    return {"status": "healthy"}


@router.get("/workers")
async def get_worker_status():
    """Get Celery worker status"""
    queue_service = QueueService()
    return queue_service.get_worker_stats()


@router.get("/queues")
async def get_queue_info():
    """Get queue information"""
    queue_service = QueueService()
    return {
        "active_queues": queue_service.get_active_queues(),
        "worker_stats": queue_service.get_worker_stats()
    }
