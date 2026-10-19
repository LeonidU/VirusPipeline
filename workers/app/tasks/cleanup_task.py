# workers/app/tasks/cleanup_task.py
"""Retention: delete old job runs and reclaim SeaweedFS disk space.

Scheduled daily by celery beat (see CeleryConfig.beat_schedule). For every
finished job (COMPLETED / FAILED / CANCELLED) that ended more than
CLEANUP_RETENTION_DAYS ago it removes

  * the uploaded input files        (<input bucket>/uploads/<upload_id>/..., listed in
                                     job.input_data.files[]; legacy jobs: <input bucket>/<job_id>/...)
  * the results JSON                (<output bucket>/<job_id>/...)
  * the pipeline output archive etc (<data bucket>/outputs/<job_id>/...)
  * execution logs                  (<logs bucket>/<job_id>/...)
  * the job record in PostgreSQL

Deleting an object in SeaweedFS only marks it; the space is returned when a
volume is vacuumed, so the task ends with GET <master>/vol/vacuum, which
compacts every volume whose garbage ratio exceeds VACUUM_GARBAGE_THRESHOLD.
"""

import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.celery_app import celery_app
from app.config.settings import settings
from app.utils.db_client import DBClient
from app.utils.logger import get_logger
from app.utils.storage_client import get_storage_client

logger = get_logger(__name__)

# Vacuum runs synchronously inside the HTTP request and can take a while on big
# volumes; the master keeps going if the client gives up, so a timeout here is
# reported but not treated as a failure.
VACUUM_HTTP_TIMEOUT_SECONDS = 1800


def job_object_prefixes(job_id: str) -> List[tuple]:
    """(bucket, prefix) pairs that hold everything stored for one job."""
    return [
        (settings.input_bucket, f"{job_id}/"),
        (settings.output_bucket, f"{job_id}/"),
        (settings.minio_bucket, f"outputs/{job_id}/"),
        (settings.logs_bucket, f"{job_id}/"),
    ]


def job_input_object_prefixes(input_data: Optional[Dict[str, Any]]) -> List[str]:
    """
    Prefixes in the input bucket holding the job's uploaded files.

    Files that came in through the chunked upload API live under
    uploads/<upload_id>/<filename> (recorded in input_data.files[].path), not
    under the job id, so they have to be deleted by path. Only that prefix is
    accepted: a malformed path must never turn into a wide delete.
    """
    prefixes: List[str] = []
    for f in (input_data or {}).get("files", []) or []:
        path = (f or {}).get("path") or ""
        parts = path.split("/")
        if len(parts) == 3 and parts[0] == "uploads" and parts[1]:
            prefix = f"{parts[0]}/{parts[1]}/"
            if prefix not in prefixes:
                prefixes.append(prefix)
    return prefixes


def delete_job_objects(job_id: str, input_data: Optional[Dict[str, Any]] = None) -> int:
    """Remove every stored object of a job. Returns the number of objects deleted."""
    storage = get_storage_client()
    removed = 0
    for bucket, prefix in job_object_prefixes(job_id):
        removed += storage.delete_prefix(prefix, bucket=bucket)
    for prefix in job_input_object_prefixes(input_data):
        removed += storage.delete_prefix(prefix, bucket=settings.input_bucket)
    return removed


def trigger_vacuum(
    master_url: Optional[str] = None, garbage_threshold: Optional[float] = None
) -> Dict[str, Any]:
    """Ask the SeaweedFS master to compact volumes with enough garbage."""
    master_url = (master_url or settings.seaweedfs_master_url).rstrip("/")
    threshold = settings.vacuum_garbage_threshold if garbage_threshold is None else garbage_threshold
    url = f"{master_url}/vol/vacuum?{urllib.parse.urlencode({'garbageThreshold': threshold})}"
    try:
        with urllib.request.urlopen(url, timeout=VACUUM_HTTP_TIMEOUT_SECONDS) as resp:
            status = resp.status
        logger.info(f"SeaweedFS vacuum triggered ({url}) -> HTTP {status}")
        return {"url": url, "http_status": status, "ok": status == 200}
    except urllib.error.URLError as e:
        # includes socket timeouts: the vacuum itself continues on the master
        logger.warning(f"SeaweedFS vacuum request failed or timed out ({url}): {e}")
        return {"url": url, "ok": False, "error": str(e)}


@celery_app.task(name='app.tasks.cleanup_task.cleanup_old_jobs')
def cleanup_old_jobs(days: Optional[int] = None, vacuum: bool = True) -> Dict[str, Any]:
    """Delete finished jobs older than ``days`` (default CLEANUP_RETENTION_DAYS) and vacuum."""
    days = settings.cleanup_retention_days if days is None else int(days)
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    logger.info(f"cleanup_old_jobs: removing finished jobs that ended before {cutoff.isoformat()}")

    db_client = DBClient()
    summary: Dict[str, Any] = {
        "cutoff": cutoff.isoformat(),
        "jobs_found": 0,
        "jobs_deleted": 0,
        "objects_deleted": 0,
        "errors": [],
    }

    try:
        old_jobs = db_client.get_jobs_before_date(cutoff)
    except Exception as e:
        logger.error(f"cleanup_old_jobs: cannot list old jobs: {e}")
        summary["errors"].append(f"list jobs: {e}")
        return summary
    summary["jobs_found"] = len(old_jobs)

    for job in old_jobs:
        job_id = job["job_id"]
        try:
            summary["objects_deleted"] += delete_job_objects(job_id, job.get("input_data"))
            # the record goes last: if deleting objects failed we retry next day
            db_client.delete_job(job_id)
            summary["jobs_deleted"] += 1
            logger.info(f"cleanup_old_jobs: deleted job {job_id} ({job['status']}, ended {job['completed_at']})")
        except Exception as e:
            logger.error(f"cleanup_old_jobs: failed to delete job {job_id}: {e}")
            summary["errors"].append(f"{job_id}: {e}")

    if vacuum:
        summary["vacuum"] = trigger_vacuum()

    logger.info(
        f"cleanup_old_jobs: {summary['jobs_deleted']}/{summary['jobs_found']} job(s) deleted, "
        f"{summary['objects_deleted']} object(s) removed, {len(summary['errors'])} error(s)"
    )
    return summary
