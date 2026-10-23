# workers/app/config/settings.py
"""Worker configuration settings."""

import os
from dataclasses import dataclass, field
from urllib.parse import quote_plus
from typing import Optional


@dataclass
class Settings:
    """Application settings loaded from environment variables."""
    
    # Database
    database_password: str = field(default_factory=lambda: os.getenv("POSTGRES_PASSWORD", ""))
    database_user: str = field(default_factory=lambda: os.getenv("POSTGRES_USER", ""))
    database_name: str = field(default_factory=lambda: os.getenv("POSTGRES_DB", ""))
    database_url: str = field(default_factory=lambda: os.getenv("DATABASE_URL", ""))
    def __post_init__(self) -> None:
        if not self.database_url:
            self.database_url = (
                f"postgresql://{quote_plus(self.database_user)}:"
                f"{quote_plus(self.database_password)}"
                f"@postgres:5432/{self.database_name}"
            )

    pipeline_cpus: int = field(
        default_factory=lambda: int(os.environ["PIPELINE_CPUS"])
    )
    pipeline_memory_gb: int = field(
        default_factory=lambda: int(os.environ["PIPELINE_MEMORY_GB"])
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
        default_factory=lambda: os.getenv("MINIO_ACCESS_KEY", "")
    )
    minio_secret_key: str = field(
        default_factory=lambda: os.getenv("MINIO_SECRET_KEY", "")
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
        default_factory=lambda: int(os.getenv("DOCKER_TIMEOUT", "14400"))
    )
    
    # Pipeline execution
    pipeline_data_dir: str = field(
        default_factory=lambda: os.getenv("PIPELINE_DATA_DIR", "/tmp/pipeline-data")
    )
    max_concurrent_jobs: int = field(
        default_factory=lambda: int(os.getenv("MAX_CONCURRENT_JOBS", "10"))
    )
    
    # Retention / cleanup (see app.tasks.cleanup_task)
    cleanup_retention_days: int = field(
        default_factory=lambda: int(os.getenv("CLEANUP_RETENTION_DAYS", "14"))
    )
    seaweedfs_master_url: str = field(
        default_factory=lambda: os.getenv("SEAWEEDFS_MASTER_URL", "http://seaweedfs:9333")
    )
    vacuum_garbage_threshold: float = field(
        default_factory=lambda: float(os.getenv("VACUUM_GARBAGE_THRESHOLD", "0.1"))
    )
    input_bucket: str = field(
        default_factory=lambda: os.getenv("MINIO_INPUT_BUCKET", "pipeline-inputs")
    )
    output_bucket: str = field(
        default_factory=lambda: os.getenv("MINIO_OUTPUT_BUCKET", "pipeline-outputs")
    )
    logs_bucket: str = field(
        default_factory=lambda: os.getenv("MINIO_LOGS_BUCKET", "pipeline-logs")
    )

    # Logging
    log_level: str = field(
        default_factory=lambda: os.getenv("LOG_LEVEL", "INFO")
    )

    @property
    def nextflow_memory_gb(self) -> int:
        return max(2, self.pipeline_memory_gb - 4)

# Singleton instance
settings = Settings()
