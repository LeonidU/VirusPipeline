"""
Assemble the server-side part of the report payload for one job.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import settings
from app.services.report import llm
from app.services.report.findings import compute_findings
from app.services.report.tiers import compute_tiers
from app.services.report.variants import load_variants

logger = logging.getLogger(__name__)

# Parameters that are secrets or noise for a reader; everything else is shown verbatim.
_HIDDEN_PARAMS = {"password", "token", "secret", "key"}


def _iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() if dt else None


def _public_parameters(params: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in (params or {}).items():
        if any(h in k.lower() for h in _HIDDEN_PARAMS):
            continue
        out[k] = v
    return out


def _input_files(input_data: Optional[Dict[str, Any]]) -> List[str]:
    d = input_data or {}
    files: List[str] = []
    if isinstance(d.get("files"), list):
        for f in d["files"]:
            if isinstance(f, dict):
                name = f.get("filename") or f.get("name")
            else:
                name = str(f)
            if name:
                files.append(str(name))
    for k in ("filename", "filename_r1", "filename_r2"):
        if d.get(k) and str(d[k]) not in files:
            files.append(str(d[k]))
    return files


def job_block(job) -> Dict[str, Any]:
    if job is None:
        return {}
    return {
        "job_id": job.job_id,
        "pipeline_type": job.pipeline_type,
        "pipeline_name": job.pipeline_name,
        "pipeline_version": job.pipeline_version,
        "status": job.status.value if hasattr(job.status, "value") else str(job.status),
        "submitted_by": job.submitted_by,
        "created_at": _iso(job.created_at),
        "started_at": _iso(job.started_at),
        "completed_at": _iso(job.completed_at),
        "execution_time_seconds": job.execution_time_seconds,
        "parameters": _public_parameters(job.parameters),
        "input_files": _input_files(job.input_data),
    }


def read_results_json(client, bucket: str, objects: List[str]) -> Optional[Dict[str, Any]]:
    path = next((p for p in objects if p.split("/")[-1] == "results.json"), None)
    if not path:
        return None
    try:
        resp = client.get_object(bucket, path)
        try:
            return json.loads(resp.read().decode("utf-8"))
        finally:
            resp.close()
            resp.release_conn()
    except Exception as e:  # noqa: BLE001
        logger.warning("report: cannot read %s: %s", path, e)
        return None


def build_report_payload(client, bucket: str, objects: List[str], job, language: str,
                         with_llm: bool = True) -> Dict[str, Any]:
    results_json = read_results_json(client, bucket, objects) or {}
    tiers = compute_tiers(results_json)
    variants = load_variants(client, bucket, objects)
    findings = compute_findings(results_json, variants, tiers)

    jb = job_block(job)
    jb["samples"] = (results_json.get("summary") or {}).get("sample_names") or []

    llm_result: Dict[str, Any]
    if with_llm:
        llm_input = llm.build_llm_input(jb, findings, tiers, variants)
        llm_result = llm.analyze(llm_input, language, findings)
    else:
        llm_result = {"analysis": None, "error": "LLM step skipped", "model": None,
                      "input_sha256": None, "prompt_version": llm.PROMPT_VERSION}

    return {
        "job": jb,
        "platform": {"name": "Pandora", "api_name": settings.APP_NAME, "api_version": settings.APP_VERSION},
        "tools_run": (results_json.get("summary") or {}).get("tools_run") or [],
        "assembly": results_json.get("assembly") or {},
        "execution_trace": results_json.get("execution_trace") or [],
        "tiers": tiers,
        "variants": variants,
        "findings": findings,
        "analysis": llm_result["analysis"],
        "analysis_error": llm_result["error"],
        "generation": {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "language": language,
            "model": llm_result["model"],
            "llm_endpoint_host": llm.entrypoint_host(),
            "prompt_version": llm_result["prompt_version"],
            "input_sha256": llm_result["input_sha256"],
            "tier_rule_version": tiers["rule_version"],
        },
    }
