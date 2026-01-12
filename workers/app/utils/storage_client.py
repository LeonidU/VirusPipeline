# workers/app/utils/storage_client.py
"""MinIO storage client for file operations."""

import os
from pathlib import Path
from typing import Optional

from minio import Minio
from minio.error import S3Error

from app.utils.logger import get_logger

logger = get_logger(__name__)

MINIO_ENDPOINT = os.getenv("MINIO_ENDPOINT", "minio:9000")
MINIO_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "minioadmin")
MINIO_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "minioadmin")
MINIO_BUCKET = os.getenv("MINIO_BUCKET", "pipeline-data")
MINIO_SECURE = os.getenv("MINIO_SECURE", "false").lower() == "true"


class StorageClient:
    """MinIO storage client for pipeline data."""
    
    def __init__(self):
        self.client = Minio(
            MINIO_ENDPOINT,
            access_key=MINIO_ACCESS_KEY,
            secret_key=MINIO_SECRET_KEY,
            secure=MINIO_SECURE,
        )
        self.bucket = MINIO_BUCKET
        self._ensure_bucket()
    
    def _ensure_bucket(self):
        """Ensure the bucket exists."""
        try:
            if not self.client.bucket_exists(self.bucket):
                self.client.make_bucket(self.bucket)
                logger.info(f"Created bucket: {self.bucket}")
        except S3Error as e:
            logger.error(f"Failed to create bucket: {e}")
    
    def upload_file(self, local_path: str, object_name: str) -> str:
        """Upload a file to MinIO."""
        try:
            self.client.fput_object(self.bucket, object_name, local_path)
            logger.info(f"Uploaded {local_path} to {object_name}")
            return f"{self.bucket}/{object_name}"
        except S3Error as e:
            logger.error(f"Failed to upload file: {e}")
            raise
    
    def download_file(self, object_name: str, local_path: str) -> str:
        """Download a file from MinIO."""
        try:
            # Ensure directory exists
            Path(local_path).parent.mkdir(parents=True, exist_ok=True)
            
            self.client.fget_object(self.bucket, object_name, local_path)
            logger.info(f"Downloaded {object_name} to {local_path}")
            return local_path
        except S3Error as e:
            logger.error(f"Failed to download file: {e}")
            raise
    
    def delete_file(self, object_name: str) -> bool:
        """Delete a file from MinIO."""
        try:
            self.client.remove_object(self.bucket, object_name)
            logger.info(f"Deleted {object_name}")
            return True
        except S3Error as e:
            logger.error(f"Failed to delete file: {e}")
            return False
    
    def get_presigned_url(self, object_name: str, expires_hours: int = 24) -> str:
        """Get a presigned URL for downloading a file."""
        from datetime import timedelta
        
        try:
            url = self.client.presigned_get_object(
                self.bucket,
                object_name,
                expires=timedelta(hours=expires_hours),
            )
            return url
        except S3Error as e:
            logger.error(f"Failed to generate presigned URL: {e}")
            raise
    
    def list_objects(self, prefix: Optional[str] = None) -> list:
        """List objects in the bucket."""
        try:
            objects = self.client.list_objects(self.bucket, prefix=prefix, recursive=True)
            return [obj.object_name for obj in objects]
        except S3Error as e:
            logger.error(f"Failed to list objects: {e}")
            raise


# Export client instance
storage_client = StorageClient()
