# workers/app/tasks/pipeline_task.py
"""Pipeline execution tasks."""

import logging
import json
import subprocess
import time
from typing import Dict, Any, Optional
from celery import shared_task, current_app
from celery.exceptions import Terminated
from datetime import datetime

from app.utils.db_client import DBClient, JobStatus
from app.utils.logger import get_logger

logger = get_logger(__name__)

# Initialize DB client
db_client = DBClient()


@shared_task(name='pipeline_tasks.cancel_pipeline', bind=True)
def cancel_pipeline(self, job_id: str, task_id: str) -> Dict[str, Any]:
    """
    Cancel a running pipeline task.
    
    Args:
        job_id: The job ID to cancel
        task_id: The Celery task ID to revoke
        
    Returns:
        Dict with cancellation status
    """
    logger.info(f"Cancelling pipeline: job_id={job_id}, task_id={task_id}")
    
    try:
        # Revoke the task
        current_app.control.revoke(task_id, terminate=True, signal='SIGTERM')
        
        # Update job status to cancelled using DBClient
        db_client.update_job_status(job_id, JobStatus.CANCELLED, message="Cancelled by user")
        
        logger.info(f"Successfully cancelled job {job_id}")
        return {
            "success": True,
            "job_id": job_id,
            "task_id": task_id,
            "message": "Pipeline cancelled successfully"
        }
        
    except Exception as e:
        logger.error(f"Failed to cancel pipeline {job_id}: {e}")
        return {
            "success": False,
            "job_id": job_id,
            "task_id": task_id,
            "error": str(e)
        }


@shared_task(
    name='pipeline_tasks.execute_pipeline',
    bind=True,
    max_retries=3,
    default_retry_delay=60
)
def execute_pipeline(
    self,
    job_id: str,
    pipeline_type: str,
    input_file_path: Optional[str] = None,
    parameters: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    """
    Execute a pipeline task.
    
    This task:
    1. Downloads input file from MinIO
    2. Runs the appropriate Docker container
    3. Uploads results to MinIO
    4. Updates job status in database
    """
    logger.info(f"Starting pipeline execution: {job_id}, type: {pipeline_type}")
    
    try:
        # Store the Celery task ID for potential cancellation
        db_client.update_job_status(
            job_id, 
            JobStatus.RUNNING, 
            message="Pipeline started",
            celery_task_id=self.request.id
        )
        
        # Get storage configuration from environment
        import os
        minio_endpoint = os.getenv('MINIO_ENDPOINT', 'minio:9000')
        minio_access_key = os.getenv('MINIO_ACCESS_KEY', 'minioadmin')
        minio_secret_key = os.getenv('MINIO_SECRET_KEY', 'minioadmin')
        input_bucket = os.getenv('MINIO_INPUT_BUCKET', 'pipeline-inputs')
        output_bucket = os.getenv('MINIO_OUTPUT_BUCKET', 'pipeline-outputs')
        
        # Download input file
        local_input_path = None
        if input_file_path:
            local_input_path = download_from_minio(
                endpoint=minio_endpoint,
                access_key=minio_access_key,
                secret_key=minio_secret_key,
                bucket=input_bucket,
                object_name=input_file_path,
                job_id=job_id
            )
        
        # Update progress
        db_client.update_job_status(
            job_id, 
            JobStatus.RUNNING, 
            message="Running pipeline",
            progress=20
        )
        
        # Run Docker container based on pipeline type
        result = run_docker_pipeline(
            pipeline_type=pipeline_type,
            input_path=local_input_path,
            parameters=parameters or {},
            job_id=job_id
        )
        
        # Update progress
        db_client.update_job_status(
            job_id, 
            JobStatus.RUNNING, 
            message="Uploading results",
            progress=80
        )
        
        # Upload results to MinIO
        output_file_path = None
        if result.get("output_path"):
            output_file_path = upload_to_minio(
                endpoint=minio_endpoint,
                access_key=minio_access_key,
                secret_key=minio_secret_key,
                bucket=output_bucket,
                local_path=result["output_path"],
                job_id=job_id
            )
        
        # Update job with results - COMPLETED
        db_client.update_job_status(
            job_id=job_id,
            status=JobStatus.COMPLETED,
            message="Pipeline completed successfully",
            progress=100,
            output_data=result.get("data", {}),
            output_file=output_file_path
        )
        
        logger.info(f"Pipeline execution completed: {job_id}")
        return {
            "success": True,
            "job_id": job_id,
            "result": result.get("data", {})
        }
        
    except Exception as e:
        logger.error(f"Pipeline execution failed: {job_id}, error: {e}")
        db_client.update_job_status(
            job_id=job_id,
            status=JobStatus.FAILED,
            error=str(e),
            message=f"Pipeline failed: {str(e)}"
        )
        raise


def download_from_minio(
    endpoint: str,
    access_key: str,
    secret_key: str,
    bucket: str,
    object_name: str,
    job_id: str
) -> str:
    """Download file from MinIO"""
    from minio import Minio
    import tempfile
    import os
    
    client = Minio(
        endpoint=endpoint,
        access_key=access_key,
        secret_key=secret_key,
        secure=False
    )
    
    # Create temp directory for job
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
    job_id: str
) -> str:
    """Upload file to MinIO"""
    from minio import Minio
    import os
    
    client = Minio(
        endpoint=endpoint,
        access_key=access_key,
        secret_key=secret_key,
        secure=False
    )
    
    filename = os.path.basename(local_path)
    object_name = f"{job_id}/{filename}"
    
    # Ensure bucket exists
    if not client.bucket_exists(bucket):
        client.make_bucket(bucket)
    
    client.fput_object(bucket, object_name, local_path)
    logger.info(f"Uploaded {local_path} to {bucket}/{object_name}")
    
    return object_name

def run_docker_pipeline(
    pipeline_type: str,
    input_path: Optional[str],
    parameters: Dict[str, Any],
    job_id: str
) -> Dict[str, Any]:
    import os
    import tempfile

    output_dir = tempfile.mkdtemp(prefix=f"output_{job_id}_")
    output_path = os.path.join(output_dir, "results.json")

    docker_images = {
        "virus_identification": "virus-identifier:latest",
        "phylogenetic_analysis": "phylogenetics:latest",
        "sequence_alignment": "sequence-aligner:latest"
    }
    image = docker_images.get(pipeline_type, "pipeline-runner:latest")

    # ВАЖНО: компактный JSON без пробелов — меньше сюрпризов
    params_json = json.dumps(parameters or {}, separators=(",", ":"))

    cmd = ["docker", "run", "--rm"]

    # Не добавляем пустых аргументов
    if input_path:
        cmd += ["-v", f"{input_path}:/input/data:ro"]

    cmd += [
        "-v", f"{output_dir}:/output",
        "-e", f"JOB_ID={job_id}",
        "-e", f"PARAMETERS={params_json}",
        "-e", "DATABASE_URL=postgresql://pipeline_user:pipeline_password@postgres:5432/pipeline_db",
        "--network", "project_pipeline_network",
        image,
    ]

    # Явно укажем DOCKER_HOST (иногда помогает при странных окружениях)
    env = os.environ.copy()
    env.setdefault("DOCKER_HOST", "unix:///var/run/docker.sock")

    logger.info("Running Docker command: %s", " ".join(cmd))

    result = subprocess.run(cmd, capture_output=True, text=True, env=env)

    # Логи — обязательно, иначе ты не увидишь реальную причину
    if result.stdout:
        logger.info("docker stdout:\n%s", result.stdout)
    if result.stderr:
        logger.warning("docker stderr:\n%s", result.stderr)

    if result.returncode != 0:
        raise RuntimeError(f"Docker run failed (code={result.returncode}). Stderr:\n{result.stderr}")

    # TODO: тут у тебя "toy" логика. Если контейнер реально пишет результаты в /output,
    # то вместо generate_mock_results надо читать output_path или артефакты из output_dir.
    time.sleep(1)
    result_data = generate_mock_results(pipeline_type, input_path, parameters)

    with open(output_path, "w") as f:
        json.dump(result_data, f, indent=2)

    return {"success": True, "output_path": output_path, "data": result_data}


def generate_mock_results(
    pipeline_type: str,
    input_path: Optional[str],
    parameters: Dict[str, Any]
) -> Dict[str, Any]:
    """Generate mock results for toy service demonstration"""
    import random
    
    if pipeline_type == "virus_identification":
        return {
            "viruses": [
                {
                    "species": "SARS-CoV-2",
                    "confidence": round(random.uniform(85, 99), 1),
                    "coverage": round(random.uniform(80, 98), 1),
                    "mutations": random.randint(5, 20)
                },
                {
                    "species": "Influenza A H1N1",
                    "confidence": round(random.uniform(70, 95), 1),
                    "coverage": round(random.uniform(75, 95), 1),
                    "mutations": random.randint(3, 15)
                },
                {
                    "species": "Human Rhinovirus",
                    "confidence": round(random.uniform(60, 85), 1),
                    "coverage": round(random.uniform(70, 90), 1),
                    "mutations": random.randint(2, 10)
                }
            ],
            "phylogeneticData": {
                "nodes": ["Root", "SARS-CoV-2", "Influenza A", "Rhinovirus"],
                "edges": [
                    {"from": "Root", "to": "SARS-CoV-2", "distance": 0.15},
                    {"from": "Root", "to": "Influenza A", "distance": 0.23},
                    {"from": "Root", "to": "Rhinovirus", "distance": 0.31}
                ]
            },
            "summary": {
                "total_sequences_analyzed": random.randint(100, 5000),
                "execution_time_seconds": random.randint(30, 300),
                "database_version": parameters.get("database", "viral_refseq")
            }
        }
    
    elif pipeline_type == "phylogenetic_analysis":
        return {
            "tree": {
                "newick": "(A:0.1,B:0.2,(C:0.3,D:0.4):0.5);",
                "bootstrap_support": [95, 87, 92, 78],
                "method": parameters.get("method", "maximum_likelihood")
            },
            "statistics": {
                "sequences_aligned": random.randint(50, 500),
                "alignment_length": random.randint(1000, 10000),
                "bootstrap_replicates": parameters.get("bootstrap", 1000)
            }
        }
    
    else:
        return {
            "status": "completed",
            "pipeline_type": pipeline_type,
            "message": "Pipeline executed successfully"
        }
