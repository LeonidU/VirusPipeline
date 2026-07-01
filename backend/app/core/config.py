# backend/app/core/config.py
import os
from typing import Optional, List
from pydantic import field_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings"""
    
    # Application
    APP_NAME: str = "Pipeline System API"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False
    DEBUG_SQL: bool = False
    
    # API
    API_V1_PREFIX: str = "/api/v1"
    ALLOWED_ORIGINS: List[str] = ["http://localhost:3000", "http://localhost:8000", "http://localhost:5173"]
    
    # Database
    POSTGRES_USER: str = "pipeline_user"
    POSTGRES_PASSWORD: str = "f5wjZ6hNLUWmeDVE"
    POSTGRES_HOST: str = "postgres"
    POSTGRES_PORT: int = 5432
    POSTGRES_DB: str = "pipeline_db"
    DATABASE_URL: Optional[str] = None
    
    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def assemble_db_connection(cls, v: Optional[str], info) -> str:
        if isinstance(v, str) and v:
            return v
        # Build from individual components
        user = os.getenv("POSTGRES_USER", "pipeline_user")
        password = os.getenv("POSTGRES_PASSWORD", "f5wjZ6hNLUWmeDVE")
        host = os.getenv("POSTGRES_HOST", "postgres")
        port = os.getenv("POSTGRES_PORT", "5432")
        db = os.getenv("POSTGRES_DB", "pipeline_db")
        return f"postgresql://{user}:{password}@{host}:{port}/{db}"
    
    # Redis/Celery
    REDIS_HOST: str = "redis"
    REDIS_PORT: int = 6379
    REDIS_PASSWORD: Optional[str] = None
    REDIS_URL: Optional[str] = None
    CELERY_BROKER_URL: Optional[str] = None
    CELERY_RESULT_BACKEND: Optional[str] = None
    
    @field_validator("REDIS_URL", mode="before")
    @classmethod
    def assemble_redis_url(cls, v: Optional[str], info) -> str:
        if isinstance(v, str) and v:
            return v
        host = os.getenv("REDIS_HOST", "redis")
        port = os.getenv("REDIS_PORT", "6379")
        password = os.getenv("REDIS_PASSWORD", "")
        if password:
            return f"redis://:{password}@{host}:{port}/0"
        return f"redis://{host}:{port}/0"
    
    @field_validator("CELERY_BROKER_URL", mode="before")
    @classmethod
    def assemble_broker_url(cls, v: Optional[str], info) -> str:
        if isinstance(v, str) and v:
            return v
        host = os.getenv("REDIS_HOST", "redis")
        port = os.getenv("REDIS_PORT", "6379")
        password = os.getenv("REDIS_PASSWORD", "")
        if password:
            return f"redis://:{password}@{host}:{port}/0"
        return f"redis://{host}:{port}/0"
    
    @field_validator("CELERY_RESULT_BACKEND", mode="before")
    @classmethod
    def assemble_result_backend(cls, v: Optional[str], info) -> str:
        if isinstance(v, str) and v:
            return v
        host = os.getenv("REDIS_HOST", "redis")
        port = os.getenv("REDIS_PORT", "6379")
        password = os.getenv("REDIS_PASSWORD", "")
        if password:
            return f"redis://:{password}@{host}:{port}/1"
        return f"redis://{host}:{port}/1"
    
    # MinIO
    MINIO_ENDPOINT: str = "minio:9000"
    MINIO_ACCESS_KEY: str = "sexy_minioadmin"
    MINIO_SECRET_KEY: str = "y4YWJXuXW84Wx"
    MINIO_BUCKET: str = "pipeline-data"
    MINIO_SECURE: bool = False
    MINIO_INPUT_BUCKET: str = "pipeline-inputs"
    MINIO_OUTPUT_BUCKET: str = "pipeline-outputs"
    MINIO_LOGS_BUCKET: str = "pipeline-logs"
    
    # File Upload Settings
    MAX_UPLOAD_SIZE: int = 100 * 1024 * 1024  # 100MB
    ALLOWED_EXTENSIONS: List[str] = [
        "fasta", "fa", "fna", "ffn", "faa", "frn",  # FASTA formats
        "fastq", "fq",  # FASTQ formats
        "gz", "gzip",  # Compressed files
        "zip",  # Archives
        "json", "csv", "txt", "tsv"  # Text formats
    ]
    
    # Pipeline Configuration
    DEFAULT_PIPELINE_TIMEOUT: int = 7200  # 2 hour
    MAX_CONCURRENT_JOBS_PER_PIPELINE: int = 5
    # Host genome removal — bowtie2 indexes mounted read-only at this path
    HOST_GENOMES_DIR: str = "/host"
    # Security
    SECRET_KEY: str = "Is7F870LqDPin23KUTysGEi13GzGGGrjc1vqIKUxXOMfNMYeeK82tinuc0mUaNZFQ000ItNXB8oabHJ0s786OA=="
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    
    # Logging
    LOG_LEVEL: str = "INFO"
    LOG_FORMAT: str = "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
    
    class Config:
        env_file = ".env"
        case_sensitive = True


settings = Settings()
