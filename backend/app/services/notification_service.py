# backend/app/services/notification_service.py
import logging
from typing import Dict, Any, Optional
import asyncio
from app.api.websocket.connection_manager import connection_manager

logger = logging.getLogger(__name__)


class NotificationService:
    """Service for sending real-time notifications"""
    
    @staticmethod
    async def notify_job_status_change(
        job_id: str,
        job_data: Dict[str, Any]
    ):
        """Send notification when job status changes"""
        try:
            await connection_manager.notify_job_update(job_id, job_data)
            logger.info(f"Sent job update notification for {job_id}")
        except Exception as e:
            logger.error(f"Failed to send job notification: {e}")
    
    @staticmethod
    async def notify_queue_change(queue_data: Dict[str, Any]):
        """Send notification when queue status changes"""
        try:
            await connection_manager.notify_queue_update(queue_data)
            logger.info("Sent queue update notification")
        except Exception as e:
            logger.error(f"Failed to send queue notification: {e}")
    
    @staticmethod
    async def notify_worker_status(worker_data: Dict[str, Any]):
        """Send notification about worker status"""
        try:
            await connection_manager.notify_worker_update(worker_data)
            logger.info("Sent worker update notification")
        except Exception as e:
            logger.error(f"Failed to send worker notification: {e}")
    
    @staticmethod
    def send_notification_sync(coro):
        """Helper to send async notifications from sync context"""
        try:
            loop = asyncio.get_event_loop()
            if loop.is_running():
                # Schedule the coroutine
                asyncio.create_task(coro)
            else:
                # Run in new event loop
                asyncio.run(coro)
        except Exception as e:
            logger.error(f"Failed to send notification: {e}")
