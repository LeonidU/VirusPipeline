# backend/app/services/storage_service.py
import logging
import uuid
from datetime import timedelta
from typing import Optional, BinaryIO
from io import BytesIO
from minio import Minio
from minio.error import S3Error
from app.core.config import settings

logger = logging.getLogger(__name__)


class StorageService:
    """MinIO storage service for file operations"""
    
    def __init__(self):
        self.client = Minio(
            endpoint=settings.MINIO_ENDPOINT,
            access_key=settings.MINIO_ACCESS_KEY,
            secret_key=settings.MINIO_SECRET_KEY,
            secure=settings.MINIO_SECURE
        )
        self._ensure_buckets()
    
    def _ensure_buckets(self):
        """Ensure required buckets exist"""
        buckets = [
            settings.MINIO_INPUT_BUCKET,
            settings.MINIO_OUTPUT_BUCKET,
            settings.MINIO_LOGS_BUCKET
        ]
        
        for bucket in buckets:
            try:
                if not self.client.bucket_exists(bucket):
                    self.client.make_bucket(bucket)
                    logger.info(f"Created bucket: {bucket}")
            except S3Error as e:
                logger.error(f"Error creating bucket {bucket}: {e}")
    
    def upload_file(
        self,
        file_data: BinaryIO,
        filename: str,
        bucket: str,
        content_type: Optional[str] = None,
        job_id: Optional[str] = None
    ) -> str:
        """
        Upload a file to MinIO storage
        
        Args:
            file_data: File-like object with the data
            filename: Original filename
            bucket: Target bucket name
            content_type: MIME type of the file
            job_id: Optional job ID for path organization
            
        Returns:
            The object path in MinIO
        """
        # Generate unique path
        file_extension = filename.split('.')[-1] if '.' in filename else ''
        unique_id = str(uuid.uuid4())
        
        if job_id:
            object_name = f"{job_id}/{unique_id}.{file_extension}" if file_extension else f"{job_id}/{unique_id}"
        else:
            object_name = f"{unique_id}/{filename}"
        
        try:
            # Get file size
            file_data.seek(0, 2)  # Seek to end
            file_size = file_data.tell()
            file_data.seek(0)  # Seek back to start
            
            # Upload file
            self.client.put_object(
                bucket_name=bucket,
                object_name=object_name,
                data=file_data,
                length=file_size,
                content_type=content_type or "application/octet-stream"
            )
            
            logger.info(f"Uploaded file to {bucket}/{object_name}")
            return object_name
            
        except S3Error as e:
            logger.error(f"Error uploading file: {e}")
            raise
    
    def upload_input_file(
        self,
        file_data: BinaryIO,
        filename: str,
        job_id: str,
        content_type: Optional[str] = None
    ) -> str:
        """Upload an input file for pipeline processing"""
        return self.upload_file(
            file_data=file_data,
            filename=filename,
            bucket=settings.MINIO_INPUT_BUCKET,
            content_type=content_type,
            job_id=job_id
        )
    
    def upload_output_file(
        self,
        file_data: BinaryIO,
        filename: str,
        job_id: str,
        content_type: Optional[str] = None
    ) -> str:
        """Upload an output file from pipeline processing"""
        return self.upload_file(
            file_data=file_data,
            filename=filename,
            bucket=settings.MINIO_OUTPUT_BUCKET,
            content_type=content_type,
            job_id=job_id
        )
    
    def download_file(self, bucket: str, object_name: str) -> bytes:
        """Download a file from MinIO"""
        try:
            response = self.client.get_object(bucket, object_name)
            data = response.read()
            response.close()
            response.release_conn()
            return data
        except S3Error as e:
            logger.error(f"Error downloading file: {e}")
            raise
    
    def get_presigned_url(
        self,
        bucket: str,
        object_name: str,
        expires: timedelta = timedelta(hours=1)
    ) -> str:
        """Generate a presigned URL for file download"""
        try:
            return self.client.presigned_get_object(
                bucket_name=bucket,
                object_name=object_name,
                expires=expires
            )
        except S3Error as e:
            logger.error(f"Error generating presigned URL: {e}")
            raise
    
    def delete_file(self, bucket: str, object_name: str) -> bool:
        """Delete a file from MinIO"""
        try:
            self.client.remove_object(bucket, object_name)
            logger.info(f"Deleted file: {bucket}/{object_name}")
            return True
        except S3Error as e:
            logger.error(f"Error deleting file: {e}")
            return False
    
    def file_exists(self, bucket: str, object_name: str) -> bool:
        """Check if a file exists in MinIO"""
        try:
            self.client.stat_object(bucket, object_name)
            return True
        except S3Error:
            return False
    
    def list_files(self, bucket: str, prefix: str = "") -> list:
        """List files in a bucket with optional prefix"""
        try:
            objects = self.client.list_objects(bucket, prefix=prefix, recursive=True)
            return [obj.object_name for obj in objects]
        except S3Error as e:
            logger.error(f"Error listing files: {e}")
            return []


# Singleton instance
_storage_service: Optional[StorageService] = None


def get_storage_service() -> StorageService:
    """Get or create storage service singleton"""
    global _storage_service
    if _storage_service is None:
        _storage_service = StorageService()
    return _storage_service
