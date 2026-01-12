# workers/app/config/settings.py
"""Worker configuration settings."""

import os
from dataclasses import dataclass, field
from typing import Optional


@dataclass
class Settings:
    """Application settings loaded from environment variables."""
    
    # Database
    database_url: str = field(
        default_factory=lambda: os.getenv(
            "DATABASE_URL", 
            "postgresql://pipeline_user:password@postgres:5432/pipeline_db"
        )
    )
    
    # Redis
    redis_url: str = field(
        default_factory=lambda: os.getenv("REDIS_URL", "redis://redis:6379/0")
    )
    
    # MinIO
    minio_endpoint: str = field(
        default_factory=lambda: os.getenv("MINIO_ENDPOINT", "minio:9000")
    )
    minio_access_key: str = field(
        default_factory=lambda: os.getenv("MINIO_ACCESS_KEY", "minioadmin")
    )
    minio_secret_key: str = field(
        default_factory=lambda: os.getenv("MINIO_SECRET_KEY", "minioadmin")
    )
    minio_bucket: str = field(
        default_factory=lambda: os.getenv("MINIO_BUCKET", "pipeline-data")
    )
    minio_secure: bool = field(
        default_factory=lambda: os.getenv("MINIO_SECURE", "false").lower() == "true"
    )
    
    # Docker
    docker_network: str = field(
        default_factory=lambda: os.getenv("DOCKER_NETWORK", "pipeline-network")
    )
    docker_timeout: int = field(
        default_factory=lambda: int(os.getenv("DOCKER_TIMEOUT", "3600"))
    )
    
    # Pipeline execution
    pipeline_data_dir: str = field(
        default_factory=lambda: os.getenv("PIPELINE_DATA_DIR", "/tmp/pipeline-data")
    )
    max_concurrent_jobs: int = field(
        default_factory=lambda: int(os.getenv("MAX_CONCURRENT_JOBS", "10"))
    )
    
    # Logging
    log_level: str = field(
        default_factory=lambda: os.getenv("LOG_LEVEL", "INFO")
    )


# Singleton instance
settings = Settings()
