"""Pipeline executor - runs pipeline Docker containers."""

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from app.config.settings import settings
from app.executor.nf_progress import NextflowProgressTracker
from app.utils.logger import get_logger
from app.utils.storage_client import get_storage_client

logger = get_logger(__name__)

# progress_callback(percent, message, detail) — `detail` is a JSON-serialisable
# dict (see NextflowProgressTracker.snapshot().to_detail()) or None.
ProgressCallback = Callable[[int, str, Optional[Dict[str, Any]]], None]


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
        # ── wf-vera (Betty Core) virus annotator ──
        "wf-vera": "wf-vera:latest",
        "virus_annotation": "wf-vera:latest",
    }

    # Pipeline types that need the wf-vera execution path
    WF_VERA_TYPES = {"wf-vera", "virus_annotation"}

    # Seconds between progress writes while Nextflow is running
    NF_PROGRESS_FLUSH_INTERVAL = 2.0

    def __init__(self, progress_callback: Optional[ProgressCallback] = None):
        self.progress_callback = progress_callback
        self.data_dir = Path(settings.pipeline_data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        # Last progress value reported to the callback, so that stages after
        # Nextflow ("collecting results") can re-use it instead of resetting.
        self._last_percent = 0

    # ─────────────────────────────────────────────────────────────────────
    # Public entry point
    # ─────────────────────────────────────────────────────────────────────
    def execute(
        self,
        pipeline_type: str,
        input_data: Dict[str, Any],
        job_id: str,
        input_file: Optional[str] = None,
    ) -> ExecutionResult:
        """
        Execute a pipeline in a Docker container.

        For wf-vera pipelines, the execution flow is different:
        - Input is a directory of FASTQ files (not a single JSON)
        - The container runs Nextflow internally
        - Results are collected from /output/results.json
        """
        if pipeline_type in self.WF_VERA_TYPES:
            return self._execute_wf_vera(
                input_data=input_data,
                job_id=job_id,
                input_file=input_file,
            )
        return self._execute_generic(
            pipeline_type=pipeline_type,
            input_data=input_data,
            job_id=job_id,
            input_file=input_file,
        )

    # ─────────────────────────────────────────────────────────────────────
    # wf-vera specific execution
    # ─────────────────────────────────────────────────────────────────────
    def _execute_wf_vera(
        self,
        input_data: Dict[str, Any],
        job_id: str,
        input_file: Optional[str] = None,
    ) -> ExecutionResult:
        """Run the wf-vera Nextflow pipeline inside Docker."""
        start_time = time.time()
        work_dir = None
        logs: List[str] = []

        try:
            image = self.PIPELINE_IMAGES["wf-vera"]
            work_dir = self.data_dir / job_id
            work_dir.mkdir(parents=True, exist_ok=True)
            input_dir = work_dir / "input"
            output_dir = work_dir / "output"
            dbs_dir = work_dir / "dbs"
            input_dir.mkdir(exist_ok=True)
            output_dir.mkdir(exist_ok=True)
            dbs_dir.mkdir(exist_ok=True)

            self._log(logs, f"wf-vera job {job_id}: work_dir={work_dir}")
            # The progress bar shows "pipeline steps completed / total", so the
            # preparation stages report a message only and leave it at 0 %.
            self._update_progress(0, "Preparing wf-vera execution environment")

            # Copy input file into the container's input directory.
            # The file has already been downloaded from MinIO by pipeline_task,
            # so input_file is a LOCAL path (e.g. /tmp/job_JOB-xxx/file.gz).
            if input_file:
                input_file_path = Path(input_file)
                # The downloaded files are temporary (pipeline_task removes the
                # temp dir afterwards, ignore_errors=True), so MOVE them instead
                # of copying: with multi-GB FASTQ pairs a copy doubles the disk
                # footprint of every job for nothing.
                if input_file_path.is_file():
                    local_input = input_dir / input_file_path.name
                    shutil.move(str(input_file_path), str(local_input))
                    self._log(logs, f"Moved local input: {input_file_path.name}")
                elif input_file_path.is_dir():
                    for f in input_file_path.iterdir():
                        shutil.move(str(f), str(input_dir / f.name))
                    self._log(logs, f"Moved input directory contents: {input_file_path}")
                else:
                    # Fallback: treat as MinIO object name and download
                    try:
#                        from app.utils import storage_client
                        local_input = input_dir / os.path.basename(input_file)
                        get_storage_client().download_file(input_file, str(local_input))
                        self._log(logs, f"Downloaded from MinIO: {input_file}")
                    except Exception as e:
                        self._log(logs, f"ERROR: Cannot find input file: {input_file} ({e})")
                        return ExecutionResult(
                            success=False, output=None,
                            error=f"Input file not found: {input_file}",
                            exit_code=1,
                            execution_time=time.time() - start_time,
                            logs="\n".join(logs),
                        )

                # If the input is a tar/zip archive, extract into input_dir
                # (local_input is only set for single-file paths)
                copied_file = input_dir / input_file_path.name if input_file_path.is_file() else None
                if copied_file and copied_file.exists():
                    fname = str(copied_file)
                    if fname.endswith((".tar.gz", ".tgz")):
                        import tarfile
                        with tarfile.open(fname, "r:gz") as tar:
                            tar.extractall(path=str(input_dir))
                        os.remove(fname)
                        self._log(logs, "Extracted tar.gz archive")
                    elif fname.endswith(".zip"):
                        import zipfile
                        with zipfile.ZipFile(fname, "r") as zf:
                            zf.extractall(path=str(input_dir))
                        os.remove(fname)
                        self._log(logs, "Extracted zip archive")

            self._update_progress(0, "Starting wf-vera Docker container")

            # Determine whether to use pre-built databases
            params = input_data.get("parameters", {})
            skip_db_build = "false"
            if params.get("database_dir"):
                ext_db = Path(params["database_dir"])
                if (ext_db / "kraken2_db").exists():
                    skip_db_build = "true"
                    dbs_dir = ext_db

            # Thread count
#            threads = str(params.get("threads", 8))

            # Parameters JSON for the entrypoint — write to file instead
            # of passing via -e, because JSON braces/quotes break Docker CLI
            params_file = work_dir / "parameters.json"
            with open(params_file, "w") as f:
                json.dump(params, f)

            # Log what's in the input directory (helps debug R1/R2 matching)
            input_files = list(input_dir.iterdir())
            self._log(logs, f"Input directory contains {len(input_files)} file(s): "
                            f"{[f.name for f in input_files]}")

            # Auto-detect the Docker network name
            # docker-compose prefixes with the project dir name, so
            # "pipeline_network" might be "project_pipeline_network"
            network = self._detect_docker_network(settings.docker_network)
            self._log(logs, f"Using Docker network: {network}")

            # Verify the image exists
            img_check = subprocess.run(
                ["docker", "image", "inspect", image],
                capture_output=True, text=True,
            )
            if img_check.returncode != 0:
                error = f"Docker image '{image}' not found. Build it first."
                self._log(logs, f"ERROR: {error}")
                return ExecutionResult(
                    success=False, output=None, error=error,
                    exit_code=1, execution_time=time.time() - start_time,
                    logs="\n".join(logs),
                )

            # Build Docker command.
            #
            # IMPORTANT: The worker runs inside a Docker container.
            # Bind-mounting host paths (-v /tmp/...:/input) does NOT work
            # because the files exist in the WORKER container, not on the
            # host.  Instead we use --volumes-from to share the worker's
            # filesystem with the wf-vera container, and pass the actual
            # paths as environment variables.
            worker_container_id = self._get_own_container_id()
            self._log(logs, f"Worker container ID: {worker_container_id}")
            # clear any stale container from a previous delivery/timeout before launching
            subprocess.run(["docker", "rm", "-f", f"wf-vera-{job_id}"], capture_output=True)
            docker_cmd = [
                "docker", "run",
                "--rm",
                "--name", f"wf-vera-{job_id}",
                # Share the worker container's entire filesystem
                "--volumes-from", worker_container_id,
                # Pass actual paths inside the shared filesystem
                "-e", f"INPUT_DIR={input_dir}",
                "-e", f"OUTPUT_DIR={output_dir}",
                "-e", f"DBS_DIR={dbs_dir}",
                "-e", f"JOB_ID={job_id}",
                "-e", f"THREADS={settings.pipeline_cpus}",
                "-e", f"MAX_MEMORY_GB={settings.nextflow_memory_gb}",
                "-e", f"SKIP_DB_BUILD={skip_db_build}",
                "-e", f"PARAMETERS_FILE={params_file}",
                # Resource limits
                "--memory", f"{settings.pipeline_memory_gb}g",
                "--cpus", str(settings.pipeline_cpus),
                # Apptainer/Singularity inside Docker needs privileges
                "--privileged",
                # Network
                "--network", network,
                # Image + entrypoint
                image,
                "bash", "/root/wf_vera_entrypoint.sh",
            ]

            self._log(logs, f"Docker command: {' '.join(docker_cmd)}")
            self._update_progress(0, "Launching Nextflow pipeline")

            # Execute with real-time log streaming; Nextflow's console output
            # (stdout+stderr merged by the entrypoint) drives the progress bar.
            result = self._run_with_logging(docker_cmd, logs, wf_vera=True)

            execution_time = time.time() - start_time
            self._update_progress(self._last_percent, "Nextflow finished, collecting results")

            # Log stdout/stderr for debugging if container failed
            if result["returncode"] != 0:
                if result["stderr"]:
                    self._log(logs, f"Container stderr: {result['stderr'][:2000]}")
                if result["stdout"]:
                    self._log(logs, f"Container stdout: {result['stdout'][:2000]}")
                if not result["stderr"] and not result["stdout"]:
                    self._log(logs, f"Container exited with code {result['returncode']} "
                                    f"but produced no output")

            # Parse results.json from the output directory
            results_json = output_dir / "results.json"
            error_json = output_dir / "error.json"

            if results_json.exists():
                with open(results_json) as f:
                    output = json.load(f)

                output["execution_time_seconds"] = round(execution_time, 2)

                # Upload entire output directory to MinIO
                output_archive = self._archive_output(output_dir, job_id)
                if output_archive:
                    try:
#                        from app.utils import storage_client
                        output_key = f"outputs/{job_id}/wf_vera_results.tar.gz"
                        get_storage_client().upload_file(output_archive, output_key)
                        output["output_archive_key"] = output_key
                        self._log(logs, f"Uploaded results archive to {output_key}")
                    except Exception as e:
                        self._log(logs, f"Warning: failed to upload archive: {e}")

                # Upload individual key files (reports, LCA)
                self._upload_key_files(output_dir, job_id, logs)

                success = output.get("success", result["returncode"] == 0)

                self._update_progress(100, "wf-vera pipeline completed")

                return ExecutionResult(
                    success=success,
                    output=output,
                    error=None if success else output.get("error"),
                    exit_code=result["returncode"],
                    execution_time=execution_time,
                    logs="\n".join(logs),
                )

            elif error_json.exists():
                with open(error_json) as f:
                    err_data = json.load(f)
                return ExecutionResult(
                    success=False,
                    output=err_data,
                    error=err_data.get("error", "Unknown error"),
                    exit_code=result["returncode"],
                    execution_time=execution_time,
                    logs="\n".join(logs),
                )
            else:
                # Combine all available output for error diagnosis
                all_output = []
                if result.get("stderr"):
                    all_output.append(f"Stderr: {result['stderr'][:2000]}")
                if result.get("stdout"):
                    all_output.append(f"Stdout: {result['stdout'][:2000]}")
                detail = "; ".join(all_output) if all_output else "No output captured"

                return ExecutionResult(
                    success=False,
                    output=None,
                    error=f"No results.json produced. Exit code: {result['returncode']}. "
                          f"{detail}",
                    exit_code=result["returncode"],
                    execution_time=execution_time,
                    logs="\n".join(logs),
                )

        except Exception as e:
            self._log(logs, f"wf-vera execution error: {e}")
            return ExecutionResult(
                success=False,
                output=None,
                error=str(e),
                exit_code=1,
                execution_time=time.time() - start_time,
                logs="\n".join(logs),
            )
        finally:
            if work_dir and work_dir.exists():
                try:
                    shutil.rmtree(work_dir)
                    logger.debug(f"Cleaned up work directory: {work_dir}")
                except Exception as e:
                    logger.warning(f"Failed to cleanup: {e}")

    # ─────────────────────────────────────────────────────────────────────
    # Generic pipeline execution (original logic)
    # ─────────────────────────────────────────────────────────────────────
    def _execute_generic(
        self,
        pipeline_type: str,
        input_data: Dict[str, Any],
        job_id: str,
        input_file: Optional[str] = None,
    ) -> ExecutionResult:
        start_time = time.time()
        work_dir = None
        logs: List[str] = []

        try:
            image = self.PIPELINE_IMAGES.get(pipeline_type)
            if not image:
                return ExecutionResult(
                    success=False, output=None,
                    error=f"Unknown pipeline type: {pipeline_type}",
                    exit_code=1, execution_time=time.time() - start_time,
                    logs="",
                )

            work_dir = self.data_dir / job_id
            work_dir.mkdir(parents=True, exist_ok=True)

            self._log(logs, f"Created work directory: {work_dir}")
            self._update_progress(10, "Preparing execution environment")

            if input_file:
#                from app.utils import storage_client
                local_input = work_dir / "input.csv"
                get_storage_client().download_file(input_file, str(local_input))
                input_data["input_file"] = "/data/input.csv"
                input_data["output_file"] = "/data/output.csv"
                self._log(logs, f"Downloaded input file: {input_file}")

            input_json_path = work_dir / "input.json"
            with open(input_json_path, "w") as f:
                json.dump(input_data, f, indent=2)

            self._log(logs, f"Input JSON: {json.dumps(input_data)}")
            self._update_progress(20, "Starting Docker container")

            docker_cmd = [
                "docker", "run", "--rm", "-i",
                "--name", f"pipeline-{job_id}",
                "-v", f"{work_dir}:/data",
                "--network", settings.docker_network,
                "--memory", f"{settings.pipeline_memory_gb}g",
                "--cpus", str(settings.pipeline_cpus),
                image,
                "/data/input.json",
            ]

            self._log(logs, f"Docker command: {' '.join(docker_cmd)}")
            result = self._run_with_logging(docker_cmd, logs)
            execution_time = time.time() - start_time

            if result["returncode"] == 0:
                try:
                    output = json.loads(result["stdout"])

                    output_file_path = work_dir / "output.csv"
                    if output_file_path.exists():
#                        from app.utils import storage_client
                        output_key = f"outputs/{job_id}/output.csv"
                        get_storage_client().upload_file(str(output_file_path), output_key)
                        output["output_file_key"] = output_key
                        self._log(logs, f"Uploaded output to: {output_key}")

                    self._update_progress(100, "Pipeline completed successfully")
                    return ExecutionResult(
                        success=True, output=output, error=None,
                        exit_code=0, execution_time=execution_time,
                        logs="\n".join(logs),
                    )
                except json.JSONDecodeError as e:
                    self._log(logs, f"Failed to parse output JSON: {e}")
                    return ExecutionResult(
                        success=False, output=None,
                        error=f"Invalid JSON output: {e}",
                        exit_code=1, execution_time=execution_time,
                        logs="\n".join(logs),
                    )
            else:
                self._log(logs, f"Pipeline failed with exit code: {result['returncode']}")
                return ExecutionResult(
                    success=False, output=None,
                    error=result["stderr"] or f"Exit code: {result['returncode']}",
                    exit_code=result["returncode"],
                    execution_time=execution_time,
                    logs="\n".join(logs),
                )

        except Exception as e:
            self._log(logs, f"Execution error: {str(e)}")
            return ExecutionResult(
                success=False, output=None, error=str(e),
                exit_code=1, execution_time=time.time() - start_time,
                logs="\n".join(logs),
            )
        finally:
            if work_dir and work_dir.exists():
                try:
                    shutil.rmtree(work_dir)
                    logger.debug(f"Cleaned up work directory: {work_dir}")
                except Exception as e:
                    logger.warning(f"Failed to cleanup work directory: {e}")

    # ─────────────────────────────────────────────────────────────────────
    # Helper: run process with log streaming
    # ─────────────────────────────────────────────────────────────────────
    def _run_with_logging(
        self, cmd: list, logs: list, wf_vera: bool = False
    ) -> dict:
        """Run command and stream logs.

        Reads stdout and stderr in separate threads to avoid the
        deadlock / race that happens when communicate() and a thread
        both try to drain the same pipe.
        """
        env = os.environ.copy()
        env.setdefault("DOCKER_HOST", "unix:///var/run/docker.sock")

        process = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            env=env,
        )

        stdout_lines: List[str] = []
        stderr_lines: List[str] = []

        # One tracker per run; both pipes feed it (the wf-vera entrypoint
        # merges Nextflow's stderr into stdout, so the process table arrives
        # on stdout — the old code only looked at stderr and never saw it).
        #
        # Reporting is debounced: Nextflow prints its process table line by
        # line, so after the very first line the tracker would say "1 of 1 =
        # 100 %".  A short delay lets the whole table land before the first
        # DB write, and keeps writes to ~1/s instead of one per log line.
        tracker = NextflowProgressTracker() if wf_vera else None
        tracker_lock = threading.Lock()
        tracker_dirty = threading.Event()
        stop_flusher = threading.Event()

        def feed_tracker(line: str):
            if tracker is None:
                return
            with tracker_lock:
                if tracker.feed(line):
                    tracker_dirty.set()

        def flush_tracker():
            if tracker is None or not tracker_dirty.is_set():
                return
            with tracker_lock:
                tracker_dirty.clear()
                self._report_nf_progress(tracker)

        def flusher():
            while not stop_flusher.wait(self.NF_PROGRESS_FLUSH_INTERVAL):
                flush_tracker()

        def read_stdout():
            for line in process.stdout:
                stdout_lines.append(line)
                if wf_vera:
                    feed_tracker(line)

        def read_stderr():
            for line in process.stderr:
                line = line.strip()
                if line:
                    stderr_lines.append(line)
                    self._log(logs, f"[CONTAINER] {line}")

                    if wf_vera:
                        feed_tracker(line)
                    else:
                        if "Processing..." in line and "%" in line:
                            try:
                                pct = int(line.split("%")[0].split()[-1])
                                scaled = 20 + int(pct * 0.7)
                                self._update_progress(scaled, f"Processing: {pct}%")
                            except (ValueError, IndexError):
                                pass

        stdout_thread = threading.Thread(target=read_stdout, daemon=True)
        stderr_thread = threading.Thread(target=read_stderr, daemon=True)
        stdout_thread.start()
        stderr_thread.start()
        flusher_thread = None
        if tracker is not None:
            flusher_thread = threading.Thread(target=flusher, daemon=True)
            flusher_thread.start()

        # Wait for process to finish
        try:
            process.wait(timeout=settings.docker_timeout)
        except subprocess.TimeoutExpired:
            process.kill()
            self._log(logs, "ERROR: Docker container timed out, killed")

        stdout_thread.join(timeout=5)
        stderr_thread.join(timeout=5)
        if flusher_thread is not None:
            stop_flusher.set()
            flusher_thread.join(timeout=5)
            flush_tracker()  # report the final state (e.g. 100 %)

        return {
            "returncode": process.returncode,
            "stdout": "".join(stdout_lines),
            "stderr": "\n".join(stderr_lines),
        }

    def _get_own_container_id(self) -> str:
        """
        Get the Docker container ID of the current (worker) container.

        This is needed for --volumes-from so the spawned wf-vera container
        can access files the worker wrote to its filesystem.
        """
        # Method 1: hostname is often the container ID in Docker
        import socket
        hostname = socket.gethostname()

        # Verify it's a valid container ID
        result = subprocess.run(
            ["docker", "inspect", "--format", "{{.Id}}", hostname],
            capture_output=True, text=True,
        )
        if result.returncode == 0:
            return hostname

        # Method 2: read from cgroup (works in most Docker setups)
        try:
            with open("/proc/self/cgroup") as f:
                for line in f:
                    parts = line.strip().split("/")
                    if len(parts) > 2 and len(parts[-1]) >= 12:
                        cid = parts[-1][:12]
                        check = subprocess.run(
                            ["docker", "inspect", "--format", "{{.Id}}", cid],
                            capture_output=True, text=True,
                        )
                        if check.returncode == 0:
                            return cid
        except FileNotFoundError:
            pass

        # Method 3: try the well-known container name
        for name in ("pipeline_worker", "project_pipeline_worker"):
            result = subprocess.run(
                ["docker", "inspect", "--format", "{{.Id}}", name],
                capture_output=True, text=True,
            )
            if result.returncode == 0:
                return name

        # Fallback: use hostname and hope for the best
        logger.warning(f"Could not verify container ID, using hostname: {hostname}")
        return hostname

    def _detect_docker_network(self, configured_name: str) -> str:
        """
        Find the actual Docker network name.

        docker-compose prefixes network names with the project directory,
        e.g. 'pipeline_network' becomes 'myproject_pipeline_network'.
        This method tries the configured name first, then searches for
        a partial match.
        """
        try:
            # Check if the configured name exists exactly
            result = subprocess.run(
                ["docker", "network", "inspect", configured_name],
                capture_output=True, text=True,
            )
            if result.returncode == 0:
                return configured_name

            # Search for networks containing 'pipeline'
            result = subprocess.run(
                ["docker", "network", "ls", "--format", "{{.Name}}"],
                capture_output=True, text=True,
            )
            if result.returncode == 0:
                networks = result.stdout.strip().split("\n")
                for net in networks:
                    if "pipeline" in net.lower() and "network" in net.lower():
                        logger.info(f"Auto-detected network: {net} "
                                    f"(configured was: {configured_name})")
                        return net

            # Fallback to configured name
            logger.warning(f"Could not verify network '{configured_name}', using as-is")
            return configured_name

        except Exception as e:
            logger.warning(f"Network detection failed: {e}")
            return configured_name

    def _report_nf_progress(self, tracker: NextflowProgressTracker):
        """Push the tracker state to the callback, but only when something
        the user can see has changed (Nextflow re-prints the whole process
        table on every task event, which would otherwise mean a DB write
        per line)."""
        snap = tracker.snapshot()
        fingerprint = (
            snap.percent,
            snap.completed,
            snap.total,
            tuple(snap.running),
            tuple(snap.failed),
            tuple((p["name"], p["done"], p["total"]) for p in snap.processes),
        )
        if fingerprint == getattr(self, "_last_nf_fingerprint", None):
            return
        self._last_nf_fingerprint = fingerprint
        self._update_progress(snap.percent, snap.message, snap.to_detail())

    # ─────────────────────────────────────────────────────────────────────
    # Helper: archive output directory
    # ─────────────────────────────────────────────────────────────────────
    def _archive_output(self, output_dir: Path, job_id: str) -> Optional[str]:
        """Create a tar.gz of the output directory."""
        try:
            import tarfile
            archive_path = str(output_dir.parent / f"wf_vera_results_{job_id}.tar.gz")
            with tarfile.open(archive_path, "w:gz") as tar:
                tar.add(str(output_dir), arcname=f"wf_vera_results_{job_id}")
            return archive_path
        except Exception as e:
            logger.warning(f"Failed to create archive: {e}")
            return None

    # ─────────────────────────────────────────────────────────────────────
    # Helper: upload key result files individually to MinIO
    # ─────────────────────────────────────────────────────────────────────
    def _upload_key_files(self, output_dir: Path, job_id: str, logs: list):
        """Upload Kraken2 reports and LCA files to MinIO for the API."""
        try:
#            from app.utils import storage_client
            import glob as g

            key_patterns = [
                "**/*_report",
                "**/*_lca.tsv",
                "**/*.contigs.fa.gz",
                "**/results.json",
                "**/nextflow.log",
            ]
            for pat in key_patterns:
                for fpath in g.glob(str(output_dir / pat), recursive=True):
                    rel = os.path.relpath(fpath, str(output_dir))
                    obj_key = f"outputs/{job_id}/{rel}"
                    try:
                        get_storage_client().upload_file(fpath, obj_key)
                        self._log(logs, f"Uploaded {rel} → {obj_key}")
                    except Exception as e:
                        self._log(logs, f"Warning: upload of {rel} failed: {e}")
        except ImportError:
            self._log(logs, "storage_client not available, skipping uploads")

    # ─────────────────────────────────────────────────────────────────────
    # Logging & progress helpers
    # ─────────────────────────────────────────────────────────────────────
    def _log(self, logs: list, message: str):
        timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
        entry = f"[{timestamp}] {message}"
        logs.append(entry)
        logger.debug(message)

    def _update_progress(
        self,
        progress: int,
        message: str,
        detail: Optional[Dict[str, Any]] = None,
    ):
        progress = max(0, min(100, int(progress)))
        self._last_percent = progress
        if self.progress_callback:
            try:
                self.progress_callback(progress, message, detail)
            except TypeError:
                # Legacy two-argument callbacks
                self.progress_callback(progress, message)  # type: ignore[call-arg]

    @classmethod
    def cancel_job(cls, job_id: str) -> bool:
        """Cancel a running job by stopping its container."""
        # Try both naming conventions
        for prefix in ("pipeline-", "wf-vera-"):
            container_name = f"{prefix}{job_id}"
            try:
                result = subprocess.run(
                    ["docker", "stop", container_name],
                    capture_output=True, text=True, timeout=30,
                )
                if result.returncode == 0:
                    return True
            except Exception as e:
                logger.error(f"Failed to stop {container_name}: {e}")
        return False
