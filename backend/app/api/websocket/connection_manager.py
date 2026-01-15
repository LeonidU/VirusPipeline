# backend/app/api/websocket/connection_manager.py
"""
WebSocket connection manager for real-time job status updates.
"""

import asyncio
import logging
from typing import Dict, Set, Optional, Any
from fastapi import WebSocket
from starlette.websockets import WebSocketState

logger = logging.getLogger(__name__)


class ConnectionManager:
    """
    Manages WebSocket connections for real-time job updates.
    """
    
    def __init__(self):
        # job_id -> set of WebSocket connections
        self.active_connections: Dict[str, Set[WebSocket]] = {}
        self._lock = asyncio.Lock()
    
    async def connect(self, websocket: WebSocket, job_id: str) -> bool:
        """Accept a WebSocket connection and register it for a specific job."""
        try:
            await websocket.accept()
            
            async with self._lock:
                if job_id not in self.active_connections:
                    self.active_connections[job_id] = set()
                self.active_connections[job_id].add(websocket)
            
            logger.info(f"WebSocket connected for job {job_id}")
            return True
            
        except Exception as e:
            logger.error(f"Failed to accept WebSocket connection for job {job_id}: {e}")
            return False
    
    async def disconnect(self, websocket: WebSocket, job_id: str):
        """Remove a WebSocket connection."""
        async with self._lock:
            if job_id in self.active_connections:
                self.active_connections[job_id].discard(websocket)
                if not self.active_connections[job_id]:
                    del self.active_connections[job_id]
        
        logger.info(f"WebSocket disconnected for job {job_id}")
    
    async def send_personal_message(self, message: dict, websocket: WebSocket):
        """Send a message to a specific WebSocket connection."""
        try:
            if websocket.client_state == WebSocketState.CONNECTED:
                await websocket.send_json(message)
        except Exception as e:
            logger.error(f"Failed to send personal message: {e}")
    
    async def broadcast_to_job(self, job_id: str, message: dict):
        """Broadcast a message to all connections subscribed to a job."""
        if job_id not in self.active_connections:
            return
        
        disconnected = set()
        
        for websocket in self.active_connections[job_id]:
            try:
                if websocket.client_state == WebSocketState.CONNECTED:
                    await websocket.send_json(message)
                else:
                    disconnected.add(websocket)
            except Exception as e:
                logger.error(f"Failed to send message: {e}")
                disconnected.add(websocket)
        
        # Clean up disconnected websockets
        if disconnected:
            async with self._lock:
                if job_id in self.active_connections:
                    self.active_connections[job_id] -= disconnected
    
    async def send_job_update(
        self,
        job_id: str,
        status: str,
        progress: Optional[int] = None,
        message: Optional[str] = None,
        result: Optional[Any] = None,
        error: Optional[str] = None
    ):
        """Send a job status update to all subscribers."""
        update = {
            "type": "job_update",
            "job_id": job_id,
            "status": status,
        }
        
        if progress is not None:
            update["progress"] = progress
        if message:
            update["message"] = message
        if result is not None:
            update["result"] = result
        if error:
            update["error"] = error
        
        await self.broadcast_to_job(job_id, update)


# Global connection manager instance
manager = ConnectionManager()
