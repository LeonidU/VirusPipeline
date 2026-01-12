# workers/app/celery_app.py
"""Celery application instance."""

from celery import Celery

from app.config.celery_config import CeleryConfig

# Create Celery app
celery_app = Celery("pipeline_worker")

# Load configuration from class
celery_app.config_from_object(CeleryConfig)

# Auto-discover tasks
celery_app.autodiscover_tasks([
    "app.tasks",
])
