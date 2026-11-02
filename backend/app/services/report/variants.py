"""
Variant-calling outputs of a job, for the report.

wf-vera (bin/summarize_variants.py) writes, per sample, under variants/<sample>/:
  <sample>_variants.json          per-reference summary + strongest PASS variants
  <sample>_variants.tsv           every call with its filter status
  <sample>_variant_summary.tsv    one row per reference (same fields as the JSON)

Only the archive (wf_vera_results.tar.gz) holds these files — the worker uploads
just *_report / *_lca.tsv / contigs / results.json as separate objects — so the
report reads them from the extracted archive (`load_variants_from_tree`). The
compact JSON payloads are also embedded in results.json by vera_parse
(`results["variants"]`), which is the fallback when the archive is unavailable.
"""

from __future__ import annotations

import csv
import glob
import io
import json
import logging
import os
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

_NUMERIC_COLUMNS = {
    "pos": int, "af": float, "depth": int, "alt_depth": int,
    "ref_fwd": int, "ref_rev": int, "alt_fwd": int, "alt_rev": int,
    "homopolymer": int, "caller_qual": float,
}


def _coerce(row: Dict[str, str]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in row.items():
        if k is None:
            continue
        if v is None or v == "" or v == "nan":
            out[k] = None
            continue
        conv = _NUMERIC_COLUMNS.get(k)
        if conv is None:
            out[k] = v
            continue
        try:
            out[k] = int(float(v)) if conv is int else float(v)
        except ValueError:
            out[k] = v
    return out


def parse_calls_tsv(text: str) -> List[Dict[str, Any]]:
    return [_coerce(r) for r in csv.DictReader(io.StringIO(text), delimiter="\t")]


def _empty() -> Dict[str, Any]:
    return {"available": False, "caller": None, "platform": None,
            "thresholds": {}, "definitions": {}, "samples": [], "files": []}


def _add_sample(result: Dict[str, Any], payload: Dict[str, Any], sample: str,
                calls: List[Dict[str, Any]], files: List[str]) -> None:
    result["files"].extend(files)
    result["caller"] = result["caller"] or payload.get("caller")
    result["platform"] = result["platform"] or payload.get("platform")
    result["thresholds"] = result["thresholds"] or payload.get("thresholds") or {}
    result["definitions"] = result["definitions"] or payload.get("definitions") or {}
    result["samples"].append({
        "sample": sample,
        "n_variants_total": payload.get("n_variants_total"),
        "n_variants_pass": payload.get("n_variants_pass"),
        "references": payload.get("references") or [],
        "calls": calls,
    })


def load_variants_from_tree(root: str) -> Dict[str, Any]:
    """Read variants/<sample>/* from an extracted results archive."""
    result = _empty()
    for jp in sorted(glob.glob(os.path.join(root, "**", "*_variants.json"), recursive=True)):
        if "/variants/" not in f"/{os.path.relpath(jp, root).replace(os.sep, '/')}":
            continue
        try:
            with open(jp) as fh:
                payload = json.load(fh)
        except Exception as e:  # noqa: BLE001
            logger.warning("report: %s is not valid JSON: %s", jp, e)
            continue
        sample = payload.get("sample") or os.path.basename(jp)[: -len("_variants.json")]
        files = [os.path.relpath(jp, root)]
        calls: List[Dict[str, Any]] = []
        tsv = os.path.join(os.path.dirname(jp), f"{sample}_variants.tsv")
        if os.path.isfile(tsv):
            try:
                with open(tsv) as fh:
                    calls = parse_calls_tsv(fh.read())
                files.append(os.path.relpath(tsv, root))
            except Exception as e:  # noqa: BLE001
                logger.warning("report: cannot read %s: %s", tsv, e)
        _add_sample(result, payload, sample, calls, files)
    result["available"] = bool(result["samples"])
    return result


def load_variants_from_results_json(results_json: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Fallback: the compact payloads vera_parse embeds in results.json (no full call table)."""
    result = _empty()
    for sample, payload in ((results_json or {}).get("variants") or {}).items():
        if not isinstance(payload, dict) or payload.get("parse_error"):
            continue
        # Reconstruct a call list from the strongest variants kept per reference.
        calls = []
        for ref in payload.get("references") or []:
            for v in ref.get("variants") or []:
                calls.append({"sample": sample, "reference": ref.get("reference"),
                              "taxon_name": ref.get("taxon_name"), "filter": "PASS", **v})
        _add_sample(result, payload, sample, calls, [f"results.json:variants.{sample}"])
    result["available"] = bool(result["samples"])
    return result
