"""
Assemble the server-side part of the report payload for one job.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.core.config import settings
from app.services.report import llm
from app.services.report.archive import ExtractedArchive, find_archive
from app.services.report.findings import compute_findings
from app.services.report.tiers import compute_tiers
from app.services.report.variants import load_variants_from_results_json, load_variants_from_tree
from app.services.report.vera_parse import parse_results_tree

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


def load_results(client, bucket: str, objects: List[str]) -> Tuple[Dict[str, Any], Dict[str, Any], str]:
    """
    Results of the job as (results_json, variants, source).

    Preferred: download the results archive and parse the tree with vera_parse —
    that is the complete output (taxonomy tables, pivot, variants/ with every
    call), read exactly as the pipeline image reads it. Fallback: the stored
    results.json (older runs without an archive, or a download failure).
    """
    stored = read_results_json(client, bucket, objects) or {}
    archive = find_archive(objects)
    if archive:
        try:
            with ExtractedArchive(client, bucket, archive) as tree:
                parsed = parse_results_tree(tree)
                variants = load_variants_from_tree(tree)
            # keep the run header (job_id, success, exit code...) of the stored file
            header = {k: v for k, v in stored.items()
                      if k in ("success", "job_id", "pipeline", "nextflow_exit_code", "error",
                               "execution_time_seconds", "output_archive_key")}
            return {**header, **parsed}, variants, "archive"
        except Exception as e:  # noqa: BLE001
            logger.warning("report: archive %s unusable (%s); using stored results.json", archive, e)
    return stored, load_variants_from_results_json(stored), "results.json"


# What of results.json the browser still needs: the page itself parses coverage /
# host removal from it when its own copy lacks them (buildReport.ts). Everything
# else (reports, LCA tables, pivot, the virus list) is already turned into
# tiers / findings here and would only bloat the HTML (≈1 MB for a typical run).
_RESULTS_JSON_KEEP = ("success", "job_id", "pipeline", "nextflow_exit_code", "summary",
                      "assembly", "coverage_source", "coverage", "host_removal", "multiqc")


def slim_results_json(rj: Dict[str, Any]) -> Dict[str, Any]:
    return {k: rj[k] for k in _RESULTS_JSON_KEEP if k in rj}


def build_report_payload(client, bucket: str, objects: List[str], job, language: str,
                         with_llm: bool = True) -> Dict[str, Any]:
    results_json, variants, results_source = load_results(client, bucket, objects)
    tiers = compute_tiers(results_json)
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
        "results_source": results_source,
        # Re-parsed results for the browser: the page may have loaded an older
        # results.json that misses mmseqs/coverage; the report prefers this one.
        "results_json": slim_results_json(results_json),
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
            "results_source": results_source,
        },
    }
