# backend/app/services/queue_service.py
import logging
from typing import Dict, Any, Optional, List
from celery import Celery
from celery.result import AsyncResult
from kombu import Queue, Exchange
from app.core.config import settings

logger = logging.getLogger(__name__)


class QueueService:
    """Service for managing Celery task queue operations"""
    
    def __init__(self):
        self.celery_app = self._create_celery_app()
        # Alias for compatibility
        self.celery = self.celery_app
    
    def _create_celery_app(self) -> Celery:
        """Create and configure Celery application"""
        celery_app = Celery(
            "pipeline_system",
            broker=settings.CELERY_BROKER_URL,
            backend=settings.CELERY_RESULT_BACKEND
        )
        
        # Configure Celery
        celery_app.conf.update(
            task_serializer='json',
            accept_content=['json'],
            result_serializer='json',
            timezone='UTC',
            enable_utc=True,
            task_track_started=True,
            task_time_limit=7200,  # 1 hour hard limit
            task_soft_time_limit=7200,  # 55 minutes soft limit
            task_acks_late=True,
            worker_prefetch_multiplier=1,
            worker_max_tasks_per_child=100,
            
            # Define queues with different priorities
            task_routes={
                'workers.tasks.pipeline_task.*': {'queue': 'pipeline'},
                'workers.tasks.cleanup_task.*': {'queue': 'maintenance'},
                'workers.tasks.monitoring_task.*': {'queue': 'monitoring'},
            },
            
            # Queue configuration
            task_default_queue='default',
            task_queues=(
                Queue('default', Exchange('default'), routing_key='default'),
                Queue('pipeline', Exchange('pipeline'), routing_key='pipeline'),
                Queue('data_processing', Exchange('data_processing'), routing_key='data_processing'),
                Queue('ml_heavy', Exchange('ml_heavy'), routing_key='ml_heavy'),
                Queue('etl', Exchange('etl'), routing_key='etl'),
                Queue('maintenance', Exchange('maintenance'), routing_key='maintenance'),
                Queue('monitoring', Exchange('monitoring'), routing_key='monitoring'),
            ),
            
            # Result backend configuration
            result_expires=86400,  # Results expire after 24 hours
            
            # Beat schedule for periodic tasks
            beat_schedule={
                'process-queued-jobs': {
                    'task': 'workers.tasks.monitoring_task.process_queued_jobs',
                    'schedule': 30.0,  # Run every 30 seconds
                },
                'cleanup-old-jobs': {
                    'task': 'workers.tasks.cleanup_task.cleanup_old_jobs',
                    'schedule': 7200.0,  # Run every hour
                },
                'health-check': {
                    'task': 'workers.tasks.monitoring_task.health_check',
                    'schedule': 60.0,  # Run every minute
                },
            }
        )
        
        return celery_app

    def submit_task(
        self,
        job_id: str,
        pipeline_type: str,
        input_file_path: Optional[str] = None,
        parameters: Optional[Dict[str, Any]] = None,
        priority: int = 2
    ) -> str:
        """
        Submit a pipeline task to Celery queue (simplified interface)
        
        This is the method called by job_service.py
        
        Args:
            job_id: Unique job identifier
            pipeline_type: Type of pipeline to execute
            input_file_path: Path to input file in MinIO
            parameters: Pipeline parameters
            priority: Task priority (1-4)
        
        Returns:
            Celery task ID
        """
        try:
            # Submit task to Celery
            result = self.celery_app.send_task(
                "pipeline_tasks.execute_pipeline",
                args=[job_id, pipeline_type],
                kwargs={
                    "input_file_path": input_file_path,
                    "parameters": parameters or {}
                },
                queue="default",
                priority=priority,
            )
            
            logger.info(f"Submitted task {result.id} for job {job_id}")
            return result.id
            
        except Exception as e:
            logger.error(f"Failed to submit task for job {job_id}: {str(e)}")
            raise
    
    def submit_pipeline_task(
        self,
        job_id: str,
        pipeline_type: str,
        input_data: Dict[str, Any],
        parameters: Dict[str, Any],
        queue_name: str = "pipeline",
        priority: int = 2,
        countdown: Optional[int] = None,
        eta: Optional[str] = None
    ) -> AsyncResult:
        """
        Submit a pipeline task to Celery queue (full interface)
        
        Args:
            job_id: Unique job identifier
            pipeline_type: Type of pipeline to execute
            input_data: Input data for the pipeline
            parameters: Pipeline parameters
            queue_name: Name of the queue to use
            priority: Task priority (0-9, higher is more important)
            countdown: Delay in seconds before task execution
            eta: Exact time for task execution
        
        Returns:
            AsyncResult object for tracking task status
        """
        try:
            # Prepare task arguments
            task_args = {
                "job_id": job_id,
                "pipeline_type": pipeline_type,
                "input_data": input_data,
                "parameters": parameters
            }
            
            # Submit task to Celery
            result = self.celery_app.send_task(
                "workers.tasks.pipeline_task.execute_pipeline",
                args=[task_args],
                queue=queue_name,
                priority=priority,
                countdown=countdown,
                eta=eta,
                task_id=f"{job_id}_task"
            )
            
            logger.info(f"Submitted task {result.id} for job {job_id} to queue {queue_name}")
            return result
            
        except Exception as e:
            logger.error(f"Failed to submit task for job {job_id}: {str(e)}")
            raise
    
    def get_task_status(self, task_id: str) -> Dict[str, Any]:
        """Get status of a Celery task"""
        try:
            result = AsyncResult(task_id, app=self.celery_app)
            
            return {
                "task_id": task_id,
                "status": result.status,
                "ready": result.ready(),
                "successful": result.successful() if result.ready() else None,
                "result": result.result if result.successful() else None,
                "traceback": result.traceback if result.failed() else None
            }
        except Exception as e:
            logger.error(f"Failed to get status for task {task_id}: {str(e)}")
            return {
                "task_id": task_id,
                "status": "UNKNOWN",
                "error": str(e)
            }
    
    def revoke_task(self, task_id: str, terminate: bool = True) -> bool:
        """
        Revoke/cancel a Celery task
        
        Args:
            task_id: Task ID to revoke
            terminate: If True, terminate the task if it's already running
        
        Returns:
            True if revocation was successful
        """
        try:
            self.celery_app.control.revoke(
                task_id,
                terminate=terminate,
                signal='SIGTERM'
            )
            logger.info(f"Revoked task {task_id}")
            return True
        except Exception as e:
            logger.error(f"Failed to revoke task {task_id}: {str(e)}")
            return False
    
    def get_active_queues(self) -> List[str]:
        """Get active queues and their message counts"""
        try:
            inspect = self.celery_app.control.inspect()
            active_queues = inspect.active_queues()
            
            if not active_queues:
                return []
            
            queue_names = set()
            for worker, queues in active_queues.items():
                for queue in queues:
                    queue_names.add(queue.get('name', 'unknown'))
            
            return list(queue_names)
        except Exception as e:
            logger.error(f"Failed to get active queues: {str(e)}")
            return []
    
    def get_worker_stats(self) -> Dict[str, Any]:
        """Get statistics about Celery workers"""
        try:
            inspect = self.celery_app.control.inspect()
            
            stats = {
                "active_workers": [],
                "total_active_tasks": 0,
                "total_reserved_tasks": 0,
                "total_scheduled_tasks": 0,
                "active_tasks": {},
                "reserved_tasks": {},
                "scheduled_tasks": {}
            }
            
            # Get active workers
            active = inspect.active()
            if active:
                stats["active_workers"] = list(active.keys())
                stats["active_tasks"] = active
                for worker, tasks in active.items():
                    stats["total_active_tasks"] += len(tasks)
            
            # Get reserved tasks
            reserved = inspect.reserved()
            if reserved:
                stats["reserved_tasks"] = reserved
                for worker, tasks in reserved.items():
                    stats["total_reserved_tasks"] += len(tasks)
            
            # Get scheduled tasks
            scheduled = inspect.scheduled()
            if scheduled:
                stats["scheduled_tasks"] = scheduled
                for worker, tasks in scheduled.items():
                    stats["total_scheduled_tasks"] += len(tasks)
            
            return stats
        except Exception as e:
            logger.error(f"Failed to get worker stats: {str(e)}")
            return {
                "error": str(e),
                "active_workers": [],
                "total_active_tasks": 0
            }
    
    def purge_queue(self, queue_name: str = 'default') -> int:
        """
        Purge all messages from a queue
        
        Args:
            queue_name: Name of the queue to purge
        
        Returns:
            Number of messages purged
        """
        try:
            result = self.celery_app.control.purge()
            logger.warning(f"Purged queue {queue_name}")
            return result
        except Exception as e:
            logger.error(f"Failed to purge queue {queue_name}: {str(e)}")
            return 0
