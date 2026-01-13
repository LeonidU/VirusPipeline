# backend/app/api/websocket/handlers.py
"""
WebSocket route handlers for real-time updates.
"""

import asyncio
import logging
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from .connection_manager import manager

logger = logging.getLogger(__name__)

router = APIRouter()


@router.websocket("/ws/tasks/{job_id}")
async def websocket_job_status(
    websocket: WebSocket,
    job_id: str
):
    """
    WebSocket endpoint for real-time job status updates.
    
    Connect to receive updates for a specific job.
    """
    # Accept the connection
    connected = await manager.connect(websocket, job_id)
    
    if not connected:
        return
    
    try:
        # Send initial connection confirmation
        await manager.send_personal_message({
            "type": "connected",
            "job_id": job_id,
            "message": f"Connected to job {job_id} updates"
        }, websocket)
        
        # Keep connection alive and listen for client messages
        while True:
            try:
                # Wait for messages from client (heartbeat, etc.)
                data = await asyncio.wait_for(
                    websocket.receive_json(),
                    timeout=30.0
                )
                
                # Handle ping/pong for keepalive
                if data.get("type") == "ping":
                    await manager.send_personal_message({
                        "type": "pong",
                        "job_id": job_id
                    }, websocket)
                    
            except asyncio.TimeoutError:
                # Send heartbeat to keep connection alive
                try:
                    await manager.send_personal_message({
                        "type": "heartbeat",
                        "job_id": job_id
                    }, websocket)
                except:
                    break
                    
    except WebSocketDisconnect:
        logger.info(f"Client disconnected from job {job_id}")
    except Exception as e:
        logger.error(f"WebSocket error for job {job_id}: {e}")
    finally:
        await manager.disconnect(websocket, job_id)
