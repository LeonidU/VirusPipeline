# backend/app/core/config.py
import os
from typing import Optional, List
from pydantic import field_validator
from pydantic_settings import BaseSettings
from app.core.filesize import parse_size, format_size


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
    # Single source of truth: MAX_UPLOAD_SIZE in the project-root .env
    # (e.g. "500 MB", "3 GB"). docker-compose passes it to the backend via
    # env_file and to the frontend/nginx container via environment. The
    # default below only applies when the variable is missing entirely.
    # The limit is per file: in paired-end mode R1 and R2 are each allowed
    # up to this size.
    MAX_UPLOAD_SIZE: int = 100 * 1024 * 1024  # 100 MB

    @field_validator("MAX_UPLOAD_SIZE", mode="before")
    @classmethod
    def parse_max_upload_size(cls, v):
        # Accept "500 MB" / "3GB" / "524288000"; fail loudly on garbage.
        return parse_size(v)

    @property
    def MAX_UPLOAD_SIZE_HUMAN(self) -> str:
        """The limit as shown in error messages and the UI, e.g. "500 MB"."""
        return format_size(self.MAX_UPLOAD_SIZE)

    # Chunked uploads: the client sends each file as parts of this size (one
    # PUT per part), the server stores them as an S3 multipart upload. Part
    # requests are what nginx's client_max_body_size has to admit, so the
    # frontend container derives that limit from the same variable. Minimum
    # 5 MB (S3 multipart rule); the default keeps a 3 GB file at ~48 parts.
    UPLOAD_CHUNK_SIZE: int = 64 * 1024 * 1024  # 64 MB
    # Key prefix in MINIO_INPUT_BUCKET for files uploaded through sessions.
    UPLOAD_OBJECT_PREFIX: str = "uploads"
    # Sessions still pending, or completed but never attached to a job, are
    # removed after this long (multipart upload aborted / object deleted).
    UPLOAD_SESSION_MAX_AGE_HOURS: int = 24

    @field_validator("UPLOAD_CHUNK_SIZE", mode="before")
    @classmethod
    def parse_upload_chunk_size(cls, v):
        size = parse_size(v)
        if size < 5 * 1024 * 1024:
            raise ValueError("UPLOAD_CHUNK_SIZE must be at least 5 MB (S3 multipart minimum part size)")
        return size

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

    # ---- Per-job HTML report with LLM interpretation ------------------------
    # All three live in the project-root .env and are read once at startup.
    #   REPORTS_ON      1 = the report module is enabled (the "Make Report" button
    #                   works, /api/v1/reports/... answers); 0 = disabled.
    #   LLM_ENTRYPOINT  base URL of an OpenAI-compatible chat API, e.g.
    #                   https://api.openai.com/v1, https://openrouter.ai/api/v1,
    #                   http://host.docker.internal:11434/v1 (Ollama), http://vllm:8000/v1
    #   LLM_KEY         bearer token for that API (may be empty for a local Ollama)
    # Optional:
    #   LLM_MODEL       model name; when empty the first model listed by
    #                   GET {LLM_ENTRYPOINT}/models is used (fine for a single-model Ollama).
    #   LLM_TIMEOUT     seconds to wait for the completion (local models are slow).
    REPORTS_ON: bool = False
    LLM_ENTRYPOINT: str = ""
    LLM_KEY: str = ""
    LLM_MODEL: str = ""
    LLM_TIMEOUT: int = 180

    @field_validator("REPORTS_ON", mode="before")
    @classmethod
    def parse_reports_on(cls, v):
        # Accept 1/0, true/false, yes/no, on/off (case-insensitive).
        if isinstance(v, bool):
            return v
        s = str(v).strip().lower()
        if s in ("1", "true", "yes", "on"):
            return True
        if s in ("0", "false", "no", "off", ""):
            return False
        raise ValueError("REPORTS_ON must be 1 or 0")

    @field_validator("LLM_ENTRYPOINT", mode="before")
    @classmethod
    def strip_entrypoint(cls, v):
        return str(v or "").strip().rstrip("/")

    class Config:
        env_file = ".env"
        case_sensitive = True


settings = Settings()
