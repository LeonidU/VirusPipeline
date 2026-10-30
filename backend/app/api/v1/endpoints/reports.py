# backend/app/api/v1/endpoints/reports.py
"""
Per-job HTML report (server side).

  GET  /api/v1/reports/config                 is the module on, is an LLM reachable
  POST /api/v1/reports/{bucket}/{folder}      tiers + variants + findings + LLM analysis

The module is switched by REPORTS_ON in the project-root .env (read once at
startup). When it is off the POST answers 404 so the frontend hides/disables the
"Make Report" button via /config. The browser combines this payload with the
results it already shows and writes the self-contained report.html.
"""

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.endpoints.storage import get_minio_client
from app.core.auth import get_current_user
from app.core.config import settings
from app.db.session import get_db
from app.models.job import Job
from app.models.user import User
from app.services.report import llm
from app.services.report.builder import build_report_payload

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/reports", tags=["reports"])

SUPPORTED_LANGUAGES = ("en", "ru", "zh")


class ReportConfig(BaseModel):
    reports_on: bool
    llm_configured: bool
    llm_endpoint_host: Optional[str] = None
    llm_model: Optional[str] = None
    prompt_version: str


class ReportRequest(BaseModel):
    language: str = Field("en", description="en | ru | zh — language of the LLM text")
    with_llm: bool = Field(True, description="false = skip the LLM call (tables only)")


@router.get("/config", response_model=ReportConfig)
async def report_config(current_user: User = Depends(get_current_user)):
    return ReportConfig(
        reports_on=settings.REPORTS_ON,
        llm_configured=llm.is_configured(),
        llm_endpoint_host=llm.entrypoint_host() if settings.REPORTS_ON else None,
        llm_model=settings.LLM_MODEL or None,
        prompt_version=llm.PROMPT_VERSION,
    )


@router.post("/{bucket}/{folder}")
async def make_report(
    bucket: str,
    folder: str,
    body: ReportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    if not settings.REPORTS_ON:
        raise HTTPException(status_code=404, detail="Report generation is disabled (REPORTS_ON=0)")
    language = body.language if body.language in SUPPORTED_LANGUAGES else "en"

    job = db.query(Job).filter(Job.job_id == folder).first()
    if not current_user.is_admin and (job is None or job.submitted_by != current_user.username):
        raise HTTPException(status_code=403, detail="You do not have access to this result")

    client = get_minio_client()
    if not client.bucket_exists(bucket):
        raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")

    objects = [
        obj.object_name
        for obj in client.list_objects(bucket, recursive=True)
        if folder in obj.object_name.split("/")
    ]
    if not objects:
        raise HTTPException(status_code=404, detail=f"No files found for job '{folder}'")

    try:
        # The LLM call can take minutes; keep the event loop free.
        return await run_in_threadpool(
            build_report_payload, client, bucket, objects, job, language, body.with_llm
        )
    except Exception as e:  # noqa: BLE001
        logger.error("report: failed for %s/%s: %s", bucket, folder, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Report generation failed: {e}")
