# backend/app/api/v1/endpoints/storage.py
"""
Storage browsing endpoints for MinIO integration.
Lists folders and fetches pipeline results.
Filters out non-completed jobs by cross-referencing with the DB.
"""

import json
import logging
from typing import Any, Dict, List, Optional, Set

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from minio import Minio
from minio.error import S3Error
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db
from app.models.job import Job, JobStatus

from app.core.auth import get_current_user
from app.models.user import User
from sqlalchemy.orm import Session, load_only

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storage", tags=["storage"])

VERA_ARCHIVE_NAME = "wf_vera_results.tar.gz"

# ============================================================
# Response Models
# ============================================================

class FolderInfo(BaseModel):
    name: str
    path: str
    has_report: bool = False
    has_lca: bool = False
    has_results_json: bool = False
    file_count: int = 0
    size: Optional[int] = None
    last_modified: Optional[str] = None
    job_status: Optional[str] = None
    pipeline_type: Optional[str] = None


class FolderListResponse(BaseModel):
    bucket: str
    folders: List[FolderInfo]
    total: int


class VeraResultsResponse(BaseModel):
    folder: str
    format: str = "legacy"
    report_content: Optional[str] = None
    lca_content: Optional[str] = None
    report_path: Optional[str] = None
    lca_path: Optional[str] = None
    results_json: Optional[Dict[str, Any]] = None
    error: Optional[str] = None


class CleanupResponse(BaseModel):
    deleted_jobs: int
    deleted_minio_folders: int
    deleted_minio_objects: int
    details: List[str]


# ============================================================
# MinIO client
# ============================================================

def get_minio_client() -> Minio:
    return Minio(
        endpoint=settings.MINIO_ENDPOINT,
        access_key=settings.MINIO_ACCESS_KEY,
        secret_key=settings.MINIO_SECRET_KEY,
        secure=settings.MINIO_SECURE,
    )


# ============================================================
# Bucket listing
# ============================================================

@router.get("/buckets")
async def list_buckets():
    try:
        client = get_minio_client()
        buckets = client.list_buckets()
        return {
            "buckets": [
                {"name": b.name, "creation_date": str(b.creation_date)}
                for b in buckets
            ]
        }
    except S3Error as e:
        raise HTTPException(status_code=500, detail=f"Failed to list buckets: {e}")


# ============================================================
# Folder listing — filters to COMPLETED jobs by default
# ============================================================

@router.get("/folders/{bucket}", response_model=FolderListResponse)
async def list_folders(
    bucket: str,
    prefix: str = Query("", description="Prefix to filter folders"),
    show_all: bool = Query(
        False,
        description="If true, show all folders. If false (default), only show folders for COMPLETED jobs.",
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List folders in a bucket that contain pipeline results.

    By default, only returns folders corresponding to jobs with status=COMPLETED.
    This hides test/failed runs that left partial data in MinIO.
    Pass ?show_all=true to see everything.
    """
    try:
        client = get_minio_client()

        if not client.bucket_exists(bucket):
            raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")

        # Build DB job lookup
        jobs_by_id: Dict[str, Job] = {}
        try:
#            for j in db.query(Job).all():
#                jobs_by_id[j.job_id] = j
            needed = load_only(Job.job_id, Job.status, Job.submitted_by, Job.pipeline_type)
            for j in db.query(Job).options(needed).all():
                jobs_by_id[j.job_id] = j
        except Exception as e:
            logger.warning(f"Could not query jobs table: {e}")

        def is_completed(job: Job) -> bool:
            status = job.status
            if status == JobStatus.COMPLETED:
                return True
            if hasattr(status, "value") and str(status.value).upper() == "COMPLETED":
                return True
            return str(status).upper().endswith("COMPLETED")

        completed_ids: Set[str] = {
            jid for jid, j in jobs_by_id.items() if is_completed(j)
        }

        # Scan MinIO
        # Folders can be at the top level (JOB-xxx/...) OR nested
        # (outputs/JOB-xxx/...). We group by JOB-* segment anywhere
        # in the path so both layouts work.
        objects = client.list_objects(bucket, prefix=prefix, recursive=True)
        folder_contents: Dict[str, Dict] = {}

        for obj in objects:
            parts = obj.object_name.split("/")

            # Find the JOB-xxx segment in the path
            job_segment_idx = None
            for i, p in enumerate(parts):
                if p.startswith("JOB-"):
                    job_segment_idx = i
                    break

            if job_segment_idx is None:
                continue

            folder_name = parts[job_segment_idx]
            # File path relative to the JOB folder
            file_name = "/".join(parts[job_segment_idx + 1:])
            if not file_name:
                continue

            info = folder_contents.setdefault(folder_name, {
                "files": [],
                "has_report": False,
                "has_lca": False,
                "has_results_json": False,
                "last_modified": None,
                "size": 0,
                "prefix": "/".join(parts[:job_segment_idx + 1]),
            })

            info["files"].append(file_name)
            info["size"] += obj.size or 0

            base = file_name.split("/")[-1]

            # Match wf-vera nested results: any *_report or *_lca.tsv
            # (typically inside nf_results/taxonomy/...)
            if base.endswith("_report"):
                info["has_report"] = True
            if base.endswith("_lca.tsv") or base == "sample1_lca.tsv":
                info["has_lca"] = True
            if base == "results.json":
                info["has_results_json"] = True

            if obj.last_modified:
                ts = str(obj.last_modified)
                if not info["last_modified"] or ts > info["last_modified"]:
                    info["last_modified"] = ts

        # Build response
        folders = []
        for folder_name, info in folder_contents.items():
            has_any = info["has_report"] or info["has_lca"] or info["has_results_json"]
            if not has_any:
                continue

            job = jobs_by_id.get(folder_name)
            # Ownership: non-admins only see their own jobs
            if not current_user.is_admin:
                if job is None or job.submitted_by != current_user.username:
                    continue
            job_status = None
            pipeline_type = None
            if job:
                job_status = (
                    job.status.value if hasattr(job.status, "value")
                    else str(job.status)
                )
                pipeline_type = job.pipeline_type

            # Filter logic:
            # - Always show folders that have a results.json (proven success)
            # - Otherwise, only show folders for COMPLETED jobs (unless show_all)
            if not show_all:
                has_proof_of_success = info["has_results_json"]
                if not has_proof_of_success and folder_name not in completed_ids:
                    continue

            folders.append(FolderInfo(
                name=folder_name,
                path=f"{bucket}/{folder_name}",
                has_report=info["has_report"],
                has_lca=info["has_lca"],
                has_results_json=info["has_results_json"],
                file_count=len(info["files"]),
                size=info["size"],
                last_modified=info["last_modified"],
                job_status=job_status,
                pipeline_type=pipeline_type,
            ))

        folders.sort(key=lambda f: f.last_modified or "", reverse=True)
        return FolderListResponse(bucket=bucket, folders=folders, total=len(folders))

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error listing folders: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


# ============================================================
# Result fetching
# ============================================================

@router.get("/vera-results/{bucket}/{folder}", response_model=VeraResultsResponse)
async def get_vera_results(
    bucket: str,
    folder: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Fetch pipeline results for a JOB folder.

    ALWAYS looks for both:
      - Raw *_report and *_lca.tsv files (most reliable — actual tool output)
      - results.json (wf-vera consolidated format — may have parse errors)

    Returns all found data. Frontend prefers raw files when available.
    """
    job = db.query(Job).filter(Job.job_id == folder).first()
    if not current_user.is_admin and (job is None or job.submitted_by != current_user.username):
        raise HTTPException(status_code=403, detail="You do not have access to this result")
    try:
        client = get_minio_client()
        if not client.bucket_exists(bucket):
            raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")

        # ── Find all objects belonging to this JOB ──────────────────
        all_objects = []
        for obj in client.list_objects(bucket, recursive=True):
            parts = obj.object_name.split("/")
            if folder in parts:
                all_objects.append(obj.object_name)

        if not all_objects:
            raise HTTPException(
                status_code=404,
                detail=f"No files found for job '{folder}' in bucket '{bucket}'",
            )

        logger.info(f"Found {len(all_objects)} objects for {folder}")

        # ── Always locate raw report and lca files ──────────────────
        report_path = None
        lca_path = None

        # Priority 1: mmseqs_protein folder (most informative)
        for path in all_objects:
            if "/mmseqs_protein/" in path:
                base = path.split("/")[-1]
                # Skip tophit_report — it's a different format
                if base.endswith("_report") and "tophit" not in base and not report_path:
                    report_path = path
                if base.endswith("_lca.tsv") and not lca_path:
                    lca_path = path

        # Priority 2: kraken2 folder
        if not report_path:
            for path in all_objects:
                if "/kraken2/" in path:
                    base = path.split("/")[-1]
                    if base.endswith("_report") and "tophit" not in base:
                        report_path = path
                        break
        if not lca_path:
            for path in all_objects:
                if "/kraken2/" in path:
                    base = path.split("/")[-1]
                    if base.endswith("_lca.tsv"):
                        lca_path = path
                        break

        # Priority 3: any location (excluding tophit files)
        if not report_path:
            for path in all_objects:
                base = path.split("/")[-1]
                if base.endswith("_report") and "tophit" not in base:
                    report_path = path
                    break
        if not lca_path:
            for path in all_objects:
                base = path.split("/")[-1]
                if base.endswith("_lca.tsv"):
                    lca_path = path
                    break

        report_content = None
        lca_content = None

        if report_path:
            try:
                response = client.get_object(bucket, report_path)
                report_content = response.read().decode("utf-8")
                response.close()
                response.release_conn()
                logger.info(f"Loaded report from {report_path}")
            except Exception as e:
                logger.warning(f"Failed to read report {report_path}: {e}")

        if lca_path:
            try:
                response = client.get_object(bucket, lca_path)
                lca_content = response.read().decode("utf-8")
                response.close()
                response.release_conn()
                logger.info(f"Loaded lca from {lca_path}")
            except Exception as e:
                logger.warning(f"Failed to read lca {lca_path}: {e}")

        # ── Also load results.json if present ───────────────────────
        results_json_data = None
        results_json_path = next(
            (p for p in all_objects if p.split("/")[-1] == "results.json"),
            None,
        )

        if results_json_path:
            try:
                response = client.get_object(bucket, results_json_path)
                raw = response.read().decode("utf-8")
                response.close()
                response.release_conn()
                results_json_data = json.loads(raw)
                logger.info(f"Loaded results.json from {results_json_path}")
            except Exception as e:
                logger.warning(f"results.json failed to load: {e}")

        # ── Determine format ────────────────────────────────────────
        if not report_content and not lca_content and not results_json_data:
            raise HTTPException(
                status_code=404,
                detail=f"No result files found for job '{folder}'.",
            )

        # If we have raw files, prefer "legacy" format (proven reliable).
        # Include results_json as supplementary data for execution trace etc.
        if report_content or lca_content:
            return VeraResultsResponse(
                folder=folder,
                format="legacy",
                report_content=report_content,
                lca_content=lca_content,
                report_path=report_path,
                lca_path=lca_path,
                results_json=results_json_data,
            )

        # No raw files — use results.json only
        return VeraResultsResponse(
            folder=folder,
            format="wf-vera",
            results_json=results_json_data,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching results: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/vera-archive/{bucket}/{folder}")
async def download_vera_archive(
    bucket: str,
    folder: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Stream the full wf-vera results archive of a JOB folder."""
    # Ownership: non-admins only get their own jobs (404, not 403, to not leak job ids)
    if not current_user.is_admin:
        job = db.query(Job).filter(Job.job_id == folder).first()
        if job is None or job.submitted_by != current_user.username:
            raise HTTPException(status_code=404, detail=f"No results archive for job '{folder}'.")

    client = get_minio_client()
    if not client.bucket_exists(bucket):
        raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")

    # The worker uploads to outputs/<job>/; the bare <job>/ layout is kept as a fallback
    key, size = None, None
    for candidate in (f"outputs/{folder}/{VERA_ARCHIVE_NAME}", f"{folder}/{VERA_ARCHIVE_NAME}"):
        try:
            st = client.stat_object(bucket, candidate)
            key, size = candidate, st.size
            break
        except S3Error:
            continue

    if key is None:
        raise HTTPException(status_code=404, detail=f"No results archive for job '{folder}'.")

    response = client.get_object(bucket, key)

    def iter_archive():
        try:
            for chunk in response.stream(1024 * 1024):
                yield chunk
        finally:
            response.close()
            response.release_conn()

    headers = {"Content-Disposition": f'attachment; filename="wf_vera_results_{folder}.tar.gz"'}
    if size is not None:
        headers["Content-Length"] = str(size)
    return StreamingResponse(iter_archive(), media_type="application/gzip", headers=headers)

@router.get("/file/{bucket}/{path:path}")
async def get_file_content(bucket: str, path: str):
    try:
        client = get_minio_client()
        if not client.bucket_exists(bucket):
            raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")

        response = client.get_object(bucket, path)
        content = response.read().decode("utf-8")
        response.close()
        response.release_conn()
        return {"path": path, "content": content, "size": len(content)}

    except S3Error as e:
        if e.code == "NoSuchKey":
            raise HTTPException(status_code=404, detail=f"File not found: {path}")
        raise HTTPException(status_code=500, detail=f"Failed to fetch file: {e}")


# ============================================================
# Cleanup endpoints
# ============================================================

@router.delete("/cleanup/failed", response_model=CleanupResponse)
async def cleanup_failed_jobs(
    dry_run: bool = Query(
        False,
        description="If true, report what would be deleted without actually deleting.",
    ),
    db: Session = Depends(get_db),
):
    """
    Delete all non-COMPLETED jobs from the DB AND remove their MinIO folders.
    Jobs with status=COMPLETED are never touched.
    """
    from minio.deleteobjects import DeleteObject

    client = get_minio_client()
    details: List[str] = []
    deleted_objects = 0
    deleted_folders = 0

    try:
        bad_statuses = [
            JobStatus.FAILED,
            JobStatus.CANCELLED,
            JobStatus.PENDING,
        ]
        jobs_to_delete = db.query(Job).filter(Job.status.in_(bad_statuses)).all()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"DB query failed: {e}")

    job_ids = [j.job_id for j in jobs_to_delete]
    details.append(f"Found {len(job_ids)} non-completed jobs")

    # (bucket, prefix) pairs per job. Besides the legacy <job_id>/ folders, files
    # that came in through the chunked upload API live under
    # uploads/<upload_id>/ in the input bucket (see input_data.files[].path).
    targets: List[tuple] = []
    for j in jobs_to_delete:
        for bucket in (settings.MINIO_INPUT_BUCKET, settings.MINIO_OUTPUT_BUCKET):
            targets.append((bucket, f"{j.job_id}/"))
        for f in ((j.input_data or {}).get("files") or []):
            parts = ((f or {}).get("path") or "").split("/")
            if len(parts) == 3 and parts[0] == "uploads" and parts[1]:
                targets.append((settings.MINIO_INPUT_BUCKET, f"{parts[0]}/{parts[1]}/"))

    for bucket, prefix in targets:
        try:
            if not client.bucket_exists(bucket):
                continue
        except Exception:
            continue

        label = f"{bucket}/{prefix}"
        try:
            objects = list(client.list_objects(bucket, prefix=prefix, recursive=True))
            if not objects:
                continue

            if not dry_run:
                errors = list(client.remove_objects(
                    bucket,
                    [DeleteObject(obj.object_name) for obj in objects],
                ))
                if errors:
                    details.append(f"Errors in {label}: {errors}")

            deleted_objects += len(objects)
            deleted_folders += 1
            details.append(
                f"{'Would delete' if dry_run else 'Deleted'} "
                f"{len(objects)} objects in {label}"
            )
        except Exception as e:
            details.append(f"Error on {label}: {e}")

    deleted_jobs_count = len(jobs_to_delete)
    if not dry_run:
        for job in jobs_to_delete:
            db.delete(job)
        try:
            db.commit()
        except Exception as e:
            db.rollback()
            raise HTTPException(status_code=500, detail=f"DB commit failed: {e}")

    details.append(
        f"{'Would delete' if dry_run else 'Deleted'} {deleted_jobs_count} DB records"
    )

    return CleanupResponse(
        deleted_jobs=deleted_jobs_count,
        deleted_minio_folders=deleted_folders,
        deleted_minio_objects=deleted_objects,
        details=details,
    )


@router.delete("/cleanup/orphaned", response_model=CleanupResponse)
async def cleanup_orphaned_folders(
    bucket: str = Query("pipeline-outputs"),
    dry_run: bool = Query(False),
    db: Session = Depends(get_db),
):
    """
    Remove MinIO folders that have no corresponding DB job record.
    Useful for cleaning up leftover data from deleted jobs.
    """
    from minio.deleteobjects import DeleteObject

    client = get_minio_client()
    details: List[str] = []
    deleted_folders = 0
    deleted_objects = 0

    if not client.bucket_exists(bucket):
        raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")

    try:
        all_job_ids = {j[0] for j in db.query(Job.job_id).all()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"DB query failed: {e}")

    folders_in_bucket: Set[str] = set()
    for obj in client.list_objects(bucket, recursive=True):
        parts = obj.object_name.split("/")
        if len(parts) >= 2:
            folders_in_bucket.add(parts[0])

    orphaned = folders_in_bucket - all_job_ids
    details.append(f"Found {len(orphaned)} orphaned folder(s) in {bucket}")

    for folder_name in orphaned:
        try:
            objects = list(client.list_objects(bucket, prefix=f"{folder_name}/", recursive=True))
            if not objects:
                continue

            if not dry_run:
                errors = list(client.remove_objects(
                    bucket,
                    [DeleteObject(obj.object_name) for obj in objects],
                ))
                if errors:
                    details.append(f"Errors: {errors}")

            deleted_objects += len(objects)
            deleted_folders += 1
            details.append(
                f"{'Would delete' if dry_run else 'Deleted'} "
                f"{bucket}/{folder_name}/ ({len(objects)} objects)"
            )
        except Exception as e:
            details.append(f"Error on {folder_name}: {e}")

    return CleanupResponse(
        deleted_jobs=0,
        deleted_minio_folders=deleted_folders,
        deleted_minio_objects=deleted_objects,
        details=details,
    )
