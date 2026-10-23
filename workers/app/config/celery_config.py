# workers/app/config/celery_config.py
import os
from celery.schedules import crontab
from kombu import Exchange, Queue


class CeleryConfig:
    """Celery configuration"""
    
    # Broker settings
    broker_url = os.getenv('CELERY_BROKER_URL', 'redis://redis:6379/0')
    result_backend = os.getenv('CELERY_RESULT_BACKEND', 'redis://redis:6379/1')
    
    # Connection retry settings (fixes deprecation warning)
    broker_connection_retry_on_startup = True
    
    # Task settings
    task_serializer = 'json'
    accept_content = ['json']
    result_serializer = 'json'
    timezone = 'UTC'
    enable_utc = True
    broker_transport_options = {"visibility_timeout": 43200}  # 12 h, must exceed task_time_limit
    # Worker settings
    worker_prefetch_multiplier = 1
    worker_max_tasks_per_child = 100
    task_acks_late = True
    task_track_started = True
    
    # Time limits
    task_time_limit = 7200*2  # 2 hour
    task_soft_time_limit = 7200*2
    
    # Result backend settings
    result_expires = 86400  # 24 hours
    
    # Queue definitions
    task_default_queue = 'default'
    task_queues = (
        Queue('default', Exchange('default'), routing_key='default'),
        Queue('pipeline', Exchange('pipeline'), routing_key='pipeline'),
        Queue('data_processing', Exchange('data_processing'), routing_key='data_processing'),
        Queue('ml_heavy', Exchange('ml_heavy'), routing_key='ml_heavy'),
        Queue('etl', Exchange('etl'), routing_key='etl'),
        Queue('maintenance', Exchange('maintenance'), routing_key='maintenance'),
        Queue('monitoring', Exchange('monitoring'), routing_key='monitoring'),
    )
    
    # Periodic tasks (run by `celery -A app.celery_app beat`, see docker-compose.yml).
    # The worker consumes the queues listed in its command line, 'maintenance' is
    # not among them, so periodic tasks are sent to 'default' explicitly.
    beat_schedule = {
        'cleanup-old-jobs': {
            'task': 'app.tasks.cleanup_task.cleanup_old_jobs',
            # daily, 03:17 UTC: delete finished jobs older than CLEANUP_RETENTION_DAYS
            # (inputs, outputs, DB record) and trigger a SeaweedFS vacuum
            'schedule': crontab(hour=3, minute=17),
            'options': {'queue': 'default'},
        },
    }

    # Task routing
    task_routes = {
        'workers.app.tasks.pipeline_task.*': {'queue': 'pipeline'},
        'workers.app.tasks.cleanup_task.*': {'queue': 'maintenance'},
        'workers.app.tasks.monitoring_task.*': {'queue': 'monitoring'},
    }
