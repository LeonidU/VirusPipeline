"""
LLM interpretation of a job's findings through an OpenAI-compatible chat API.

Works with OpenAI, OpenRouter, Ollama (`/v1`), vLLM, llama.cpp server... — anything
that serves POST {LLM_ENTRYPOINT}/chat/completions. The model answers with ONE JSON
object following ANALYSIS_SCHEMA; the input is the deterministic `findings` block,
so every statement can be traced back to a table row. Nothing here is required for
the report to render: on any failure `analysis` is None and the error is recorded.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

PROMPT_VERSION = "2026-10-30.1"

LANGUAGE_NAMES = {"en": "English", "ru": "Russian", "zh": "Simplified Chinese"}

DIVERGENCE_CLASSES = (
    "same_strain", "variant", "divergent_lineage", "highly_divergent", "insufficient_data",
)
CONFIDENCE = ("high", "medium", "low")

# What the model must return. Kept in sync with frontend/src/report/types.ts (LlmAnalysis).
ANALYSIS_SCHEMA = {
    "summary": "string — 2-4 sentences: what was detected, how confidently, how divergent",
    "viruses": [
        {
            "name": "string — virus / taxon name as given in the data",
            "reference": "string|null — reference accession when variants were called",
            "divergence_class": "one of same_strain|variant|divergent_lineage|highly_divergent|insufficient_data — copy from findings, never change it",
            "assessment": "string — 1-3 sentences interpreting abundance, coverage and divergence",
            "evidence": ["string — the numbers this rests on, e.g. 'identity 0.9983, 12 consensus SNV over 7,412 callable bp'"],
        }
    ],
    "key_findings": [
        {"text": "string", "evidence": ["string"], "confidence": "high|medium|low"}
    ],
    "caveats": ["string — data-quality limits taken from the flags (low depth, mixed population...)"],
    "suggested_followup": ["string — concrete next analyses (e.g. consensus genome + phylogeny, confirm by PCR, check homopolymer indels)"],
}

SYSTEM_PROMPT = """You are a virology bioinformatics analyst writing the interpretation section of an automated
viral metagenomics report (Pandora / wf-vera: assembly, Kraken2 + MMseqs2 classification, reads mapped to
reference genomes, SNV/indel calling with LoFreq or iVar).

Rules:
- Use ONLY the numbers and categories provided in the JSON input. Do not add knowledge about specific
  mutations, drug resistance, antigenic sites, lineages or clinical significance: if a reader needs
  that, say it must be checked manually in the literature.
- `divergence_class` values are fixed by the pipeline's rules: copy them, never reclassify.
- Each statement must carry its evidence (the figures it rests on) in the `evidence` array.
- Flags in the input are QC facts: translate each present flag into a caveat; do not invent caveats.
- Be concise and factual. No greetings, no markdown, no text outside the JSON object.
- Write all natural-language fields in {language}. Keep accessions, taxon names and field names as given.
- Answer with exactly one JSON object with this shape (types in the description):
{schema}
"""


def _headers() -> Dict[str, str]:
    h = {"Content-Type": "application/json"}
    if settings.LLM_KEY:
        h["Authorization"] = f"Bearer {settings.LLM_KEY}"
    return h


def is_configured() -> bool:
    return bool(settings.REPORTS_ON and settings.LLM_ENTRYPOINT)


def entrypoint_host() -> Optional[str]:
    if not settings.LLM_ENTRYPOINT:
        return None
    m = re.match(r"^[a-z]+://([^/]+)", settings.LLM_ENTRYPOINT)
    return m.group(1) if m else settings.LLM_ENTRYPOINT


def resolve_model(client: httpx.Client) -> Optional[str]:
    """LLM_MODEL, or the first model the endpoint lists (single-model local servers)."""
    if settings.LLM_MODEL:
        return settings.LLM_MODEL
    try:
        r = client.get(f"{settings.LLM_ENTRYPOINT}/models", headers=_headers())
        r.raise_for_status()
        data = r.json().get("data") or []
        if data:
            return data[0].get("id")
    except Exception as e:  # noqa: BLE001
        logger.warning("report: cannot list models at %s: %s", settings.LLM_ENTRYPOINT, e)
    return None


def build_llm_input(job: Dict[str, Any], findings: Dict[str, Any], tiers: Dict[str, Any],
                    variants: Dict[str, Any]) -> Dict[str, Any]:
    """Compact, model-facing view of the data (no per-variant rows beyond the strongest ones)."""
    refs = []
    strongest: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    for s in variants.get("samples") or []:
        for r in s.get("references") or []:
            strongest[(s.get("sample"), r.get("reference"))] = (r.get("variants") or [])[:15]
    for r in findings.get("per_reference") or []:
        refs.append({
            **{k: r[k] for k in ("sample", "reference", "taxon_name", "divergence_class", "flags", "hotspots")},
            **r["metrics"],
            "strongest_variants": strongest.get((r["sample"], r["reference"]), []),
        })
    return {
        "job": {k: job.get(k) for k in ("job_id", "pipeline_name", "pipeline_version", "samples")},
        "variant_calling": {
            "available": variants.get("available"),
            "caller": variants.get("caller"),
            "platform": variants.get("platform"),
            "thresholds": variants.get("thresholds"),
            "definitions": variants.get("definitions"),
        },
        "divergence_thresholds": findings.get("thresholds"),
        "tiers": {s: v["counts"] for s, v in (tiers.get("per_sample") or {}).items()},
        "global_flags": findings.get("global_flags"),
        "top_viruses_units": "evidence[tool].count is what that tool classified to the taxon: kraken2 = reads, "
                             "mmseqs2_nucleotide = assembled contigs, mmseqs2_protein = predicted ORFs; "
                             "percentages have different denominators per tool and must not be compared across tools",
        "top_viruses": findings.get("top_viruses"),
        "references": refs,
    }


def _extract_json(text: str) -> Dict[str, Any]:
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            return json.loads(text[start:end + 1])
        raise


def _as_str_list(v: Any) -> List[str]:
    if v is None:
        return []
    if isinstance(v, str):
        return [v]
    return [str(x) for x in v if x is not None and str(x).strip()]


def normalize_analysis(raw: Dict[str, Any], findings: Dict[str, Any]) -> Dict[str, Any]:
    """Coerce the model output into the schema; enforce the pipeline's divergence classes."""
    classes = {(r.get("reference") or ""): r["divergence_class"] for r in findings.get("per_reference") or []}
    viruses = []
    for v in raw.get("viruses") or []:
        if not isinstance(v, dict):
            continue
        ref = v.get("reference")
        dc = v.get("divergence_class")
        if ref and ref in classes:
            dc = classes[ref]  # the rule wins over the model
        if dc not in DIVERGENCE_CLASSES:
            dc = None
        viruses.append({
            "name": str(v.get("name") or ""),
            "reference": str(ref) if ref else None,
            "divergence_class": dc,
            "assessment": str(v.get("assessment") or ""),
            "evidence": _as_str_list(v.get("evidence")),
        })
    key_findings = []
    for k in raw.get("key_findings") or []:
        if isinstance(k, str):
            key_findings.append({"text": k, "evidence": [], "confidence": None})
        elif isinstance(k, dict):
            conf = k.get("confidence")
            key_findings.append({
                "text": str(k.get("text") or ""),
                "evidence": _as_str_list(k.get("evidence")),
                "confidence": conf if conf in CONFIDENCE else None,
            })
    return {
        "summary": str(raw.get("summary") or ""),
        "viruses": viruses,
        "key_findings": key_findings,
        "caveats": _as_str_list(raw.get("caveats")),
        "suggested_followup": _as_str_list(raw.get("suggested_followup")),
    }


def analyze(llm_input: Dict[str, Any], language: str, findings: Dict[str, Any]) -> Dict[str, Any]:
    """
    Returns {"analysis": dict|None, "error": str|None, "model": str|None,
             "input_sha256": str, "prompt_version": str}
    """
    payload_text = json.dumps(llm_input, ensure_ascii=False, sort_keys=True, default=str)
    digest = hashlib.sha256(payload_text.encode("utf-8")).hexdigest()
    base = {"analysis": None, "error": None, "model": None,
            "input_sha256": digest, "prompt_version": PROMPT_VERSION}

    if not is_configured():
        return {**base, "error": "LLM not configured (REPORTS_ON / LLM_ENTRYPOINT)"}

    lang_name = LANGUAGE_NAMES.get(language, "English")
    system = SYSTEM_PROMPT.format(language=lang_name,
                                  schema=json.dumps(ANALYSIS_SCHEMA, ensure_ascii=False, indent=2))
    body: Dict[str, Any] = {
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": payload_text},
        ],
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
    }

    try:
        with httpx.Client(timeout=httpx.Timeout(settings.LLM_TIMEOUT, connect=15)) as client:
            model = resolve_model(client)
            if not model:
                return {**base, "error": "No model: set LLM_MODEL or make the endpoint list models"}
            body["model"] = model
            r = client.post(f"{settings.LLM_ENTRYPOINT}/chat/completions", headers=_headers(), json=body)
            if r.status_code == 400 and "response_format" in r.text:
                # Some servers reject response_format; ask again without it.
                body.pop("response_format", None)
                r = client.post(f"{settings.LLM_ENTRYPOINT}/chat/completions", headers=_headers(), json=body)
            r.raise_for_status()
            data = r.json()
            content = data["choices"][0]["message"]["content"]
            raw = _extract_json(content)
            return {**base, "model": model, "analysis": normalize_analysis(raw, findings)}
    except httpx.HTTPStatusError as e:
        msg = f"LLM API {e.response.status_code}: {e.response.text[:300]}"
        logger.warning("report: %s", msg)
        return {**base, "error": msg}
    except Exception as e:  # noqa: BLE001
        logger.warning("report: LLM call failed: %s", e)
        return {**base, "error": f"LLM call failed: {e}"}
