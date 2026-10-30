"""
Load the variant-calling outputs of a job from object storage.

wf-vera (bin/summarize_variants.py) writes, per sample, under variants/:
  <sample>_variants.json          per-reference summary + strongest PASS variants
  <sample>_variants.tsv           every call with its filter status
  <sample>_variant_summary.tsv    one row per reference (same fields as the JSON)

The report uses the JSON for thresholds/definitions and the per-reference summary,
and the TSV for the complete variant table (PASS and filtered calls alike).
"""

from __future__ import annotations

import csv
import io
import json
import logging
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

_NUMERIC_COLUMNS = {
    "pos": int, "af": float, "depth": int, "alt_depth": int,
    "ref_fwd": int, "ref_rev": int, "alt_fwd": int, "alt_rev": int,
    "homopolymer": int, "caller_qual": float,
}


def _read_object(client, bucket: str, path: str) -> Optional[str]:
    try:
        resp = client.get_object(bucket, path)
        try:
            return resp.read().decode("utf-8")
        finally:
            resp.close()
            resp.release_conn()
    except Exception as e:  # noqa: BLE001 — a missing/corrupt file must not kill the report
        logger.warning("report: cannot read %s/%s: %s", bucket, path, e)
        return None


def _coerce(row: Dict[str, str]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in row.items():
        if v is None or v == "" or v == "nan":
            out[k] = None
            continue
        conv = _NUMERIC_COLUMNS.get(k)
        if conv is None:
            out[k] = v
            continue
        try:
            out[k] = conv(float(v)) if conv is int else conv(v)
        except ValueError:
            out[k] = v
    return out


def _parse_tsv(text: str) -> List[Dict[str, Any]]:
    reader = csv.DictReader(io.StringIO(text), delimiter="\t")
    return [_coerce(r) for r in reader]


def _sample_from(path: str, suffix: str) -> str:
    base = path.rsplit("/", 1)[-1]
    return base[: -len(suffix)] if base.endswith(suffix) else base


def load_variants(client, bucket: str, objects: List[str]) -> Dict[str, Any]:
    """
    `objects` — every object name of the job (already listed by the caller).
    Returns
      {
        "available": bool,
        "caller": "lofreq"|"ivar"|None, "platform": str|None,
        "thresholds": {...}, "definitions": {...},
        "samples": [
          { "sample", "n_variants_total", "n_variants_pass",
            "references": [ {...summary row..., "variants": [...], "variants_not_shown": n} ],
            "calls": [ {...every row of <sample>_variants.tsv...} ] }
        ],
        "files": [object names used]
      }
    """
    var_objects = [o for o in objects if "/variants/" in f"/{o}"]
    json_paths = sorted(o for o in var_objects if o.endswith("_variants.json"))
    tsv_paths = {_sample_from(o, "_variants.tsv"): o
                 for o in var_objects if o.endswith("_variants.tsv")}

    result: Dict[str, Any] = {
        "available": False, "caller": None, "platform": None,
        "thresholds": {}, "definitions": {}, "samples": [], "files": [],
    }
    if not json_paths:
        return result

    for jp in json_paths:
        raw = _read_object(client, bucket, jp)
        if raw is None:
            continue
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError as e:
            logger.warning("report: %s is not valid JSON: %s", jp, e)
            continue
        sample = payload.get("sample") or _sample_from(jp, "_variants.json")
        result["files"].append(jp)
        result["caller"] = result["caller"] or payload.get("caller")
        result["platform"] = result["platform"] or payload.get("platform")
        result["thresholds"] = result["thresholds"] or payload.get("thresholds") or {}
        result["definitions"] = result["definitions"] or payload.get("definitions") or {}

        calls: List[Dict[str, Any]] = []
        tsv_path = tsv_paths.get(sample)
        if tsv_path:
            text = _read_object(client, bucket, tsv_path)
            if text:
                calls = _parse_tsv(text)
                result["files"].append(tsv_path)

        result["samples"].append({
            "sample": sample,
            "n_variants_total": payload.get("n_variants_total"),
            "n_variants_pass": payload.get("n_variants_pass"),
            "references": payload.get("references") or [],
            "calls": calls,
        })

    result["available"] = bool(result["samples"])
    return result
