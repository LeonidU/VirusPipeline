"""Pipeline executor - runs pipeline Docker containers."""
#REFACTOR THAT
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from app.config.settings import settings
from app.utils.logger import get_logger

logger = get_logger(__name__)


@dataclass
class ExecutionResult:
    """Result of pipeline execution."""
    success: bool
    output: Optional[Dict[str, Any]]
    error: Optional[str]
    exit_code: int
    execution_time: float
    logs: str


class PipelineExecutor:
    """Executes pipelines in Docker containers."""
    
    # Pipeline type to Docker image mapping
    PIPELINE_IMAGES = {
        "toy-pipeline": "toy-pipeline:latest",
        "virus-identification": "virus-id-pipeline:latest",
        "phylogenetic-analysis": "phylo-pipeline:latest",
        "quality-control": "qc-pipeline:latest",
    }
    
    def __init__(self, progress_callback: Optional[Callable[[int, str], None]] = None):
        """
        Initialize executor.
        
        Args:
            progress_callback: Optional callback for progress updates (progress%, message)
        """
        self.progress_callback = progress_callback
        self.data_dir = Path(settings.pipeline_data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
    
    def execute(
        self,
        pipeline_type: str,
        input_data: Dict[str, Any],
        job_id: str,
        input_file: Optional[str] = None,
    ) -> ExecutionResult:
        """
        Execute a pipeline in a Docker container.
        
        Args:
            pipeline_type: Type of pipeline to run
            input_data: JSON input data for the pipeline
            job_id: Unique job identifier
            input_file: Optional path to input file in storage
            
        Returns:
            ExecutionResult with output or error
        """
        start_time = time.time()
        work_dir = None
        logs = []
        
        try:
            # Get Docker image
            image = self.PIPELINE_IMAGES.get(pipeline_type)
            if not image:
                return ExecutionResult(
                    success=False,
                    output=None,
                    error=f"Unknown pipeline type: {pipeline_type}",
                    exit_code=1,
                    execution_time=time.time() - start_time,
                    logs="",
                )
            
            # Create working directory
            work_dir = self.data_dir / job_id
            work_dir.mkdir(parents=True, exist_ok=True)
            
            self._log(logs, f"Created work directory: {work_dir}")
            self._update_progress(10, "Preparing execution environment")
            
            # Download input file if provided
            if input_file:
                from app.utils import storage_client
                local_input = work_dir / "input.csv"
                storage_client.download_file(input_file, str(local_input))
                
                # Update input_data with local paths
                input_data["input_file"] = "/data/input.csv"
                input_data["output_file"] = "/data/output.csv"
                self._log(logs, f"Downloaded input file: {input_file}")
            
            # Write input JSON
            input_json_path = work_dir / "input.json"
            with open(input_json_path, "w") as f:
                json.dump(input_data, f, indent=2)
            self._log(logs, f"Input JSON: {json.dumps(input_data)}")
            
            self._update_progress(20, "Starting Docker container")
            
            # Build Docker command
            docker_cmd = [
                "docker", "run",
                "--rm",
                "-i",
                "--name", f"pipeline-{job_id}",
                "-v", f"{work_dir}:/data",
                "--network", settings.docker_network,
                "--memory", "4g",
                "--cpus", "2",
                image,
                "/data/input.json",
            ]
            
            self._log(logs, f"Docker command: {' '.join(docker_cmd)}")
            
            # Execute with real-time log streaming
            result = self._run_with_logging(docker_cmd, logs)
            
            execution_time = time.time() - start_time
            
            if result["returncode"] == 0:
                # Parse JSON output
                try:
                    output = json.loads(result["stdout"])
                    
                    # Upload output file if exists
                    output_file_path = work_dir / "output.csv"
                    if output_file_path.exists():
                        from app.utils import storage_client
                        output_key = f"outputs/{job_id}/output.csv"
                        storage_client.upload_file(str(output_file_path), output_key)
                        output["output_file_key"] = output_key
                        self._log(logs, f"Uploaded output to: {output_key}")
                    
                    self._update_progress(100, "Pipeline completed successfully")
                    
                    return ExecutionResult(
                        success=True,
                        output=output,
                        error=None,
                        exit_code=0,
                        execution_time=execution_time,
                        logs="\n".join(logs),
                    )
                except json.JSONDecodeError as e:
                    self._log(logs, f"Failed to parse output JSON: {e}")
                    return ExecutionResult(
                        success=False,
                        output=None,
                        error=f"Invalid JSON output: {e}",
                        exit_code=1,
                        execution_time=execution_time,
                        logs="\n".join(logs),
                    )
            else:
                self._log(logs, f"Pipeline failed with exit code: {result['returncode']}")
                return ExecutionResult(
                    success=False,
                    output=None,
                    error=result["stderr"] or f"Exit code: {result['returncode']}",
                    exit_code=result["returncode"],
                    execution_time=execution_time,
                    logs="\n".join(logs),
                )
                
        except Exception as e:
            self._log(logs, f"Execution error: {str(e)}")
            return ExecutionResult(
                success=False,
                output=None,
                error=str(e),
                exit_code=1,
                execution_time=time.time() - start_time,
                logs="\n".join(logs),
            )
        finally:
            # Cleanup work directory
            if work_dir and work_dir.exists():
                try:
                    shutil.rmtree(work_dir)
                    logger.debug(f"Cleaned up work directory: {work_dir}")
                except Exception as e:
                    logger.warning(f"Failed to cleanup work directory: {e}")
    
    def _run_with_logging(self, cmd: list, logs: list) -> dict:
        """Run command and stream logs."""
        process = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        
        stdout_lines = []
        stderr_lines = []
        
        # Read stderr for progress (pipeline logs go to stderr)
        def read_stderr():
            for line in process.stderr:
                line = line.strip()
                if line:
                    stderr_lines.append(line)
                    self._log(logs, f"[PIPELINE] {line}")
                    
                    # Parse progress from log lines
                    if "Processing..." in line and "%" in line:
                        try:
                            pct = int(line.split("%")[0].split()[-1])
                            # Scale 0-100% of pipeline to 20-90% of total
                            scaled = 20 + int(pct * 0.7)
                            self._update_progress(scaled, f"Processing: {pct}%")
                        except (ValueError, IndexError):
                            pass
        
        stderr_thread = threading.Thread(target=read_stderr)
        stderr_thread.start()
        
        # Read stdout (JSON output)
        stdout, _ = process.communicate(timeout=settings.docker_timeout)
        stderr_thread.join()
        
        return {
            "returncode": process.returncode,
            "stdout": stdout,
            "stderr": "\n".join(stderr_lines),
        }
    
    def _log(self, logs: list, message: str):
        """Add log entry."""
        timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
        entry = f"[{timestamp}] {message}"
        logs.append(entry)
        logger.debug(message)
    
    def _update_progress(self, progress: int, message: str):
        """Send progress update via callback."""
        if self.progress_callback:
            self.progress_callback(progress, message)
    
    @classmethod
    def cancel_job(cls, job_id: str) -> bool:
        """Cancel a running job by stopping its container."""
        container_name = f"pipeline-{job_id}"
        try:
            result = subprocess.run(
                ["docker", "stop", container_name],
                capture_output=True,
                text=True,
                timeout=30,
            )
            return result.returncode == 0
        except Exception as e:
            logger.error(f"Failed to cancel job {job_id}: {e}")
            return False
