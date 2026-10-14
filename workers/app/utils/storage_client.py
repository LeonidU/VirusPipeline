# workers/app/utils/storage_client.py
"""S3-compatible storage client (SeaweedFS) for pipeline data.

No network calls happen at import time: the client is created lazily on
first use via ``get_storage_client()``, and the bucket is ensured lazily on
the first operation that needs it.  This keeps ``import app.utils`` safe in
processes that never touch storage (celery beat, flower, CLI helpers).
"""

import os
from datetime import timedelta
from pathlib import Path
from typing import Optional

from minio import Minio
from minio.error import S3Error

from app.utils.logger import get_logger

logger = get_logger(__name__)

# Env names kept as MINIO_* for now to avoid touching compose/backend in the
# same commit as the SeaweedFS migration.  Rename to S3_* in a follow-up.
S3_ENDPOINT = os.getenv("MINIO_ENDPOINT", "seaweedfs:8333")
S3_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "")
S3_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "")
S3_BUCKET = os.getenv("MINIO_BUCKET", "pipeline-data")
S3_SECURE = os.getenv("MINIO_SECURE", "false").lower() == "true"


class StorageClient:
    """Thin wrapper over the S3 API for a single pipeline bucket."""

    def __init__(
        self,
        endpoint: str = S3_ENDPOINT,
        access_key: str = S3_ACCESS_KEY,
        secret_key: str = S3_SECRET_KEY,
        bucket: str = S3_BUCKET,
        secure: bool = S3_SECURE,
    ):
        if not access_key or not secret_key:
            logger.warning(
                "S3 credentials are empty — check MINIO_ACCESS_KEY/MINIO_SECRET_KEY"
            )
        # Minio() constructor does not open a connection; safe to build here.
        self.client = Minio(
            endpoint,
            access_key=access_key,
            secret_key=secret_key,
            secure=secure,
        )
        self.bucket = bucket
        self._bucket_ready = False

    # ------------------------------------------------------------------
    # Bucket lifecycle
    # ------------------------------------------------------------------
    def ensure_bucket(self) -> None:
        """Create the bucket if it does not exist. Idempotent, raises on failure."""
        if self._bucket_ready:
            return
        try:
            if not self.client.bucket_exists(self.bucket):
                self.client.make_bucket(self.bucket)
                logger.info(f"Created bucket: {self.bucket}")
            self._bucket_ready = True
        except Exception as e:  # S3Error, urllib3 connection errors, etc.
            logger.error(f"Cannot ensure bucket {self.bucket} at {S3_ENDPOINT}: {e}")
            raise

    # ------------------------------------------------------------------
    # Object operations
    # ------------------------------------------------------------------
    def upload_file(self, local_path: str, object_name: str) -> str:
        self.ensure_bucket()
        try:
            self.client.fput_object(self.bucket, object_name, local_path)
            logger.info(f"Uploaded {local_path} to {object_name}")
            return f"{self.bucket}/{object_name}"
        except S3Error as e:
            logger.error(f"Failed to upload file: {e}")
            raise

    def download_file(self, object_name: str, local_path: str) -> str:
        self.ensure_bucket()
        try:
            Path(local_path).parent.mkdir(parents=True, exist_ok=True)
            self.client.fget_object(self.bucket, object_name, local_path)
            logger.info(f"Downloaded {object_name} to {local_path}")
            return local_path
        except S3Error as e:
            logger.error(f"Failed to download file: {e}")
            raise

    def delete_file(self, object_name: str) -> bool:
        try:
            self.client.remove_object(self.bucket, object_name)
            logger.info(f"Deleted {object_name}")
            return True
        except S3Error as e:
            logger.error(f"Failed to delete file: {e}")
            return False

    def get_presigned_url(self, object_name: str, expires_hours: int = 24) -> str:
        try:
            return self.client.presigned_get_object(
                self.bucket,
                object_name,
                expires=timedelta(hours=expires_hours),
            )
        except S3Error as e:
            logger.error(f"Failed to generate presigned URL: {e}")
            raise

    def delete_prefix(self, prefix: str, bucket: Optional[str] = None) -> int:
        """Delete every object under ``prefix`` in ``bucket`` (default: own bucket).

        Returns the number of objects removed. A missing bucket counts as empty.
        Deleting in SeaweedFS only marks the needles; the disk space comes back
        after a vacuum (see cleanup_task).
        """
        from minio.deleteobjects import DeleteObject

        bucket = bucket or self.bucket
        if not prefix:
            raise ValueError("refusing to delete with an empty prefix")
        try:
            if not self.client.bucket_exists(bucket):
                return 0
            names = [
                obj.object_name
                for obj in self.client.list_objects(bucket, prefix=prefix, recursive=True)
            ]
            if not names:
                return 0
            errors = list(self.client.remove_objects(
                bucket, [DeleteObject(n) for n in names]
            ))
            for err in errors:
                logger.warning(f"Failed to delete {bucket}/{err.object_name}: {err.message}")
            removed = len(names) - len(errors)
            logger.info(f"Deleted {removed} object(s) under {bucket}/{prefix}")
            return removed
        except S3Error as e:
            logger.error(f"Failed to delete prefix {bucket}/{prefix}: {e}")
            raise

    def list_objects(self, prefix: Optional[str] = None) -> list:
        self.ensure_bucket()
        try:
            objects = self.client.list_objects(self.bucket, prefix=prefix, recursive=True)
            return [obj.object_name for obj in objects]
        except S3Error as e:
            logger.error(f"Failed to list objects: {e}")
            raise


# ----------------------------------------------------------------------
# Lazy singleton
# ----------------------------------------------------------------------
_storage_client: Optional[StorageClient] = None


def get_storage_client() -> StorageClient:
    """Return the process-wide StorageClient, creating it on first call."""
    global _storage_client
    if _storage_client is None:
        _storage_client = StorageClient()
    return _storage_client