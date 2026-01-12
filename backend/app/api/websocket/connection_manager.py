# backend/app/api/websocket/connection_manager.py
import json
import logging
from typing import Dict, Set, Optional
from fastapi import WebSocket
from datetime import datetime

logger = logging.getLogger(__name__)


class ConnectionManager:
    """Manage WebSocket connections for real-time updates"""
    
    def __init__(self):
        # Store active connections by client ID
        self.active_connections: Dict[str, WebSocket] = {}
        # Store job subscriptions (job_id -> set of client_ids)
        self.job_subscriptions: Dict[str, Set[str]] = {}
        # Store pipeline subscriptions (pipeline_type -> set of client_ids)
        self.pipeline_subscriptions: Dict[str, Set[str]] = {}
    
    async def connect(self, websocket: WebSocket, client_id: str):
        """Accept and register a new WebSocket connection"""
        await websocket.accept()
        self.active_connections[client_id] = websocket
        logger.info(f"Client {client_id} connected via WebSocket")
        
        # Send initial connection confirmation
        await self.send_personal_message(
            {
                "type": "connection",
                "status": "connected",
                "client_id": client_id,
                "timestamp": datetime.utcnow().isoformat()
            },
            client_id
        )
    
    def disconnect(self, client_id: str):
        """Remove a WebSocket connection"""
        if client_id in self.active_connections:
            del self.active_connections[client_id]
            
            # Clean up subscriptions
            for job_id, subscribers in self.job_subscriptions.items():
                subscribers.discard(client_id)
            
            for pipeline_type, subscribers in self.pipeline_subscriptions.items():
                subscribers.discard(client_id)
            
            logger.info(f"Client {client_id} disconnected")
    
    async def send_personal_message(self, message: dict, client_id: str):
        """Send message to a specific client"""
        if client_id in self.active_connections:
            websocket = self.active_connections[client_id]
            try:
                await websocket.send_json(message)
            except Exception as e:
                logger.error(f"Failed to send message to {client_id}: {e}")
                self.disconnect(client_id)
    
    async def broadcast(self, message: dict):
        """Broadcast message to all connected clients"""
        disconnected = []
        for client_id, websocket in self.active_connections.items():
            try:
                await websocket.send_json(message)
            except Exception as e:
                logger.error(f"Failed to send message to {client_id}: {e}")
                disconnected.append(client_id)
        
        # Clean up disconnected clients
        for client_id in disconnected:
            self.disconnect(client_id)
    
    def subscribe_to_job(self, client_id: str, job_id: str):
        """Subscribe a client to job updates"""
        if job_id not in self.job_subscriptions:
            self.job_subscriptions[job_id] = set()
        self.job_subscriptions[job_id].add(client_id)
        logger.info(f"Client {client_id} subscribed to job {job_id}")
    
    def unsubscribe_from_job(self, client_id: str, job_id: str):
        """Unsubscribe a client from job updates"""
        if job_id in self.job_subscriptions:
            self.job_subscriptions[job_id].discard(client_id)
    
    def subscribe_to_pipeline(self, client_id: str, pipeline_type: str):
        """Subscribe a client to pipeline type updates"""
        if pipeline_type not in self.pipeline_subscriptions:
            self.pipeline_subscriptions[pipeline_type] = set()
        self.pipeline_subscriptions[pipeline_type].add(client_id)
        logger.info(f"Client {client_id} subscribed to pipeline {pipeline_type}")
    
    def unsubscribe_from_pipeline(self, client_id: str, pipeline_type: str):
        """Unsubscribe a client from pipeline updates"""
        if pipeline_type in self.pipeline_subscriptions:
            self.pipeline_subscriptions[pipeline_type].discard(client_id)
    
    async def notify_job_update(self, job_id: str, job_data: dict):
        """Notify subscribers about job status update"""
        message = {
            "type": "job_update",
            "job_id": job_id,
            "data": job_data,
            "timestamp": datetime.utcnow().isoformat()
        }
        
        # Notify job-specific subscribers
        if job_id in self.job_subscriptions:
            for client_id in self.job_subscriptions[job_id]:
                await self.send_personal_message(message, client_id)
        
        # Also notify pipeline type subscribers
        pipeline_type = job_data.get("pipeline_type")
        if pipeline_type and pipeline_type in self.pipeline_subscriptions:
            for client_id in self.pipeline_subscriptions[pipeline_type]:
                await self.send_personal_message(message, client_id)
    
    async def notify_queue_update(self, queue_data: dict):
        """Notify all clients about queue status changes"""
        message = {
            "type": "queue_update",
            "data": queue_data,
            "timestamp": datetime.utcnow().isoformat()
        }
        await self.broadcast(message)
    
    async def notify_worker_update(self, worker_data: dict):
        """Notify about worker status changes"""
        message = {
            "type": "worker_update",
            "data": worker_data,
            "timestamp": datetime.utcnow().isoformat()
        }
        await self.broadcast(message)
    
    def get_connection_stats(self) -> dict:
        """Get statistics about current connections"""
        return {
            "total_connections": len(self.active_connections),
            "active_clients": list(self.active_connections.keys()),
            "job_subscriptions": {
                job_id: len(subscribers) 
                for job_id, subscribers in self.job_subscriptions.items()
            },
            "pipeline_subscriptions": {
                pipeline_type: len(subscribers)
                for pipeline_type, subscribers in self.pipeline_subscriptions.items()
            }
        }


# Global connection manager instance
connection_manager = ConnectionManager()
