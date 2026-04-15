# workers/app/tasks/pipeline_task.py
"""Pipeline execution tasks."""

import json
import logging
import os
import subprocess
import tempfile
import time
from datetime import datetime
from typing import Any, Dict, Optional

from celery import current_app, shared_task
from celery.exceptions import Terminated

from app.executor.pipeline_executor import PipelineExecutor
from app.utils.db_client import DBClient, JobStatus
from app.utils.logger import get_logger

logger = get_logger(__name__)

# Initialize DB client
db_client = DBClient()

# Pipeline types that use the wf-vera container
WF_VERA_TYPES = {"wf-vera", "virus_annotation"}


@shared_task(name="pipeline_tasks.cancel_pipeline", bind=True)
def cancel_pipeline(self, job_id: str, task_id: str) -> Dict[str, Any]:
    """Cancel a running pipeline task."""
    logger.info(f"Cancelling pipeline: job_id={job_id}, task_id={task_id}")
    try:
        current_app.control.revoke(task_id, terminate=True, signal="SIGTERM")
        PipelineExecutor.cancel_job(job_id)
        db_client.update_job_status(
            job_id, JobStatus.CANCELLED, message="Cancelled by user"
        )
        return {
            "success": True,
            "job_id": job_id,
            "task_id": task_id,
            "message": "Pipeline cancelled successfully",
        }
    except Exception as e:
        logger.error(f"Failed to cancel pipeline {job_id}: {e}")
        return {
            "success": False,
            "job_id": job_id,
            "task_id": task_id,
            "error": str(e),
        }


@shared_task(
    name="pipeline_tasks.execute_pipeline",
    bind=True,
    max_retries=3,
    default_retry_delay=60,
)
def execute_pipeline(
    self,
    job_id: str,
    pipeline_type: str,
    input_file_path: Optional[str] = None,
    parameters: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Execute a pipeline task.

    1. Downloads input file from MinIO
    2. Restores original filename (critical for FASTQ R1/R2 detection)
    3. Runs the appropriate Docker container via PipelineExecutor
    4. Uploads results to MinIO
    5. Updates job status in database
    """
    logger.info(f"Starting pipeline execution: {job_id}, type: {pipeline_type}")

    try:
        db_client.update_job_status(
            job_id,
            JobStatus.RUNNING,
            message="Pipeline started",
            celery_task_id=self.request.id,
        )

        # Storage configuration
        minio_endpoint = os.getenv("MINIO_ENDPOINT", "minio:9000")
        minio_access_key = os.getenv("MINIO_ACCESS_KEY", "minioadmin")
        minio_secret_key = os.getenv("MINIO_SECRET_KEY", "minioadmin")
        input_bucket = os.getenv("MINIO_INPUT_BUCKET", "pipeline-inputs")
        output_bucket = os.getenv("MINIO_OUTPUT_BUCKET", "pipeline-outputs")

        # ── Retrieve original filename from job record ──────────────────
        original_filename = None
        try:
            job_record = db_client.get_job(job_id)
            if job_record and job_record.get("input_data"):
                original_filename = job_record["input_data"].get("filename")
                logger.info(f"Original filename: {original_filename}")
        except Exception as e:
            logger.warning(f"Could not retrieve original filename: {e}")

        # ── Download input file from MinIO ──────────────────────────────
        local_input_path = None
        if input_file_path:
            local_input_path = download_from_minio(
                endpoint=minio_endpoint,
                access_key=minio_access_key,
                secret_key=minio_secret_key,
                bucket=input_bucket,
                object_name=input_file_path,
                job_id=job_id,
            )

            # Rename the file back to its original name so the entrypoint
            # can detect R1/R2 patterns (e.g. sample_R1.fastq.gz)
            if local_input_path and original_filename:
                original_path = os.path.join(
                    os.path.dirname(local_input_path), original_filename
                )
                if local_input_path != original_path:
                    os.rename(local_input_path, original_path)
                    logger.info(f"Renamed {os.path.basename(local_input_path)} -> {original_filename}")
                    local_input_path = original_path

        # Update progress
        db_client.update_job_status(
            job_id,
            JobStatus.RUNNING,
            message="Running pipeline",
            progress=10,
        )

        # ── Progress callback ───────────────────────────────────────────
        def progress_callback(progress: int, message: str):
            try:
                db_client.update_job_status(
                    job_id,
                    JobStatus.RUNNING,
                    message=message,
                    progress=progress,
                )
            except Exception as e:
                logger.warning(f"Failed to update progress: {e}")

        # ── Execute via PipelineExecutor ────────────────────────────────
        executor = PipelineExecutor(progress_callback=progress_callback)

        input_data = {
            "job_id": job_id,
            "pipeline_type": pipeline_type,
            "parameters": parameters or {},
            "original_filename": original_filename,
        }
        if local_input_path:
            input_data["input_file"] = local_input_path

        exec_result = executor.execute(
            pipeline_type=pipeline_type,
            input_data=input_data,
            job_id=job_id,
            input_file=local_input_path,
        )

        # ── Handle results ──────────────────────────────────────────────
        db_client.update_job_status(
            job_id, JobStatus.RUNNING, message="Processing results", progress=90,
        )

        if exec_result.success:
            output_data = exec_result.output or {}

            output_file_path = None
            if pipeline_type in WF_VERA_TYPES:
                output_file_path = _upload_vera_results(
                    output_data=output_data,
                    job_id=job_id,
                    endpoint=minio_endpoint,
                    access_key=minio_access_key,
                    secret_key=minio_secret_key,
                    bucket=output_bucket,
                )
            elif exec_result.output and exec_result.output.get("output_file_key"):
                output_file_path = exec_result.output["output_file_key"]

            db_client.update_job_status(
                job_id=job_id,
                status=JobStatus.COMPLETED,
                message="Pipeline completed successfully",
                progress=100,
                output_data=output_data,
                output_file=output_file_path,
            )

            logger.info(f"Pipeline execution completed: {job_id}")
            return {"success": True, "job_id": job_id, "result": output_data}
        else:
            error_msg = exec_result.error or "Pipeline execution failed"
            # Include executor logs in the error for debugging
            if exec_result.logs:
                logger.error(f"Executor logs for {job_id}:\n{exec_result.logs}")

            db_client.update_job_status(
                job_id=job_id,
                status=JobStatus.FAILED,
                error=error_msg,
                message=f"Pipeline failed: {error_msg}",
            )
            logger.error(f"Pipeline failed: {job_id} – {error_msg}")
            return {"success": False, "job_id": job_id, "error": error_msg}

    except Exception as e:
        logger.error(f"Pipeline execution failed: {job_id}, error: {e}")
        db_client.update_job_status(
            job_id=job_id,
            status=JobStatus.FAILED,
            error=str(e),
            message=f"Pipeline failed: {str(e)}",
        )
        raise


# ─────────────────────────────────────────────────────────────────────────────
# MinIO helpers
# ─────────────────────────────────────────────────────────────────────────────

def download_from_minio(
    endpoint: str,
    access_key: str,
    secret_key: str,
    bucket: str,
    object_name: str,
    job_id: str,
) -> str:
    """Download file from MinIO."""
    from minio import Minio

    client = Minio(
        endpoint=endpoint,
        access_key=access_key,
        secret_key=secret_key,
        secure=False,
    )

    temp_dir = tempfile.mkdtemp(prefix=f"job_{job_id}_")
    local_path = os.path.join(temp_dir, os.path.basename(object_name))

    client.fget_object(bucket, object_name, local_path)
    logger.info(f"Downloaded {object_name} to {local_path}")

    return local_path


def upload_to_minio(
    endpoint: str,
    access_key: str,
    secret_key: str,
    bucket: str,
    local_path: str,
    job_id: str,
) -> str:
    """Upload file to MinIO."""
    from minio import Minio

    client = Minio(
        endpoint=endpoint,
        access_key=access_key,
        secret_key=secret_key,
        secure=False,
    )

    filename = os.path.basename(local_path)
    object_name = f"{job_id}/{filename}"

    if not client.bucket_exists(bucket):
        client.make_bucket(bucket)

    client.fput_object(bucket, object_name, local_path)
    logger.info(f"Uploaded {local_path} to {bucket}/{object_name}")

    return object_name


def _upload_vera_results(
    output_data: Dict[str, Any],
    job_id: str,
    endpoint: str,
    access_key: str,
    secret_key: str,
    bucket: str,
) -> Optional[str]:
    """Upload wf-vera results.json to MinIO."""
    try:
        tmp = tempfile.NamedTemporaryFile(
            mode="w", suffix=".json", prefix=f"vera_{job_id}_", delete=False
        )
        json.dump(output_data, tmp, indent=2, default=str)
        tmp.close()

        object_name = upload_to_minio(
            endpoint=endpoint,
            access_key=access_key,
            secret_key=secret_key,
            bucket=bucket,
            local_path=tmp.name,
            job_id=job_id,
        )
        os.unlink(tmp.name)
        return object_name

    except Exception as e:
        logger.error(f"Failed to upload wf-vera results: {e}")
        return None
