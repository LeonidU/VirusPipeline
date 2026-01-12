# backend/app/api/websocket/handlers.py
import logging
import json
import uuid
from fastapi import WebSocket, WebSocketDisconnect, Depends
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.job_service import JobService
from app.api.websocket.connection_manager import connection_manager

logger = logging.getLogger(__name__)


async def websocket_endpoint(websocket: WebSocket, client_id: Optional[str] = None):
    """WebSocket endpoint for real-time updates"""
    
    # Generate client ID if not provided
    if not client_id:
        client_id = str(uuid.uuid4())
    
    # Accept connection
    await connection_manager.connect(websocket, client_id)
    
    try:
        while True:
            # Receive message from client
            data = await websocket.receive_json()
            
            message_type = data.get("type")
            
            if message_type == "ping":
                # Respond to ping
                await connection_manager.send_personal_message(
                    {"type": "pong", "timestamp": datetime.utcnow().isoformat()},
                    client_id
                )
            
            elif message_type == "subscribe_job":
                # Subscribe to job updates
                job_id = data.get("job_id")
                if job_id:
                    connection_manager.subscribe_to_job(client_id, job_id)
                    await connection_manager.send_personal_message(
                        {"type": "subscribed", "entity": "job", "id": job_id},
                        client_id
                    )
            
            elif message_type == "unsubscribe_job":
                # Unsubscribe from job updates
                job_id = data.get("job_id")
                if job_id:
                    connection_manager.unsubscribe_from_job(client_id, job_id)
                    await connection_manager.send_personal_message(
                        {"type": "unsubscribed", "entity": "job", "id": job_id},
                        client_id
                    )
            
            elif message_type == "subscribe_pipeline":
                # Subscribe to pipeline type updates
                pipeline_type = data.get("pipeline_type")
                if pipeline_type:
                    connection_manager.subscribe_to_pipeline(client_id, pipeline_type)
                    await connection_manager.send_personal_message(
                        {"type": "subscribed", "entity": "pipeline", "id": pipeline_type},
                        client_id
                    )
            
            elif message_type == "unsubscribe_pipeline":
                # Unsubscribe from pipeline updates
                pipeline_type = data.get("pipeline_type")
                if pipeline_type:
                    connection_manager.unsubscribe_from_pipeline(client_id, pipeline_type)
                    await connection_manager.send_personal_message(
                        {"type": "unsubscribed", "entity": "pipeline", "id": pipeline_type},
                        client_id
                    )
            
            elif message_type == "get_stats":
                # Send connection statistics
                stats = connection_manager.get_connection_stats()
                await connection_manager.send_personal_message(
                    {"type": "stats", "data": stats},
                    client_id
                )
                
    except WebSocketDisconnect:
        connection_manager.disconnect(client_id)
        logger.info(f"Client {client_id} disconnected")
    except Exception as e:
        logger.error(f"WebSocket error for client {client_id}: {e}")
        connection_manager.disconnect(client_id)
