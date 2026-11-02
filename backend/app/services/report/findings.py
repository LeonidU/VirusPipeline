"""
Rule-based findings — the deterministic layer under the LLM text.

Everything the report states about divergence or data quality is decided here from
numbers, with fixed thresholds that are printed in the report. The LLM only
phrases and prioritises these findings; it never invents a class or a flag.

Divergence classes (per reference, from the consensus identity estimate):
  same_strain         identity >= 0.995   near-identical to the reference
  variant             identity >= 0.97    same species, distinct strain / variant
  divergent_lineage   identity >= 0.90    clearly distinct lineage of the same species
  highly_divergent    identity <  0.90    reads still map, but the sequence is far away
  insufficient_data   no reads, or fewer than `min_callable_bases` callable positions

A reference with status low_coverage (callable < 50% of its length) but enough
callable bases still gets a class from its identity — the partial coverage is
reported as a flag, not hidden behind insufficient_data (a 28 kb coronavirus with
12 kb callable and 1,000 SNVs is clearly divergent, whatever the breadth).
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, List, Optional

THRESHOLDS: Dict[str, Any] = {
    "identity_same_strain": 0.995,
    "identity_variant": 0.97,
    "identity_divergent_lineage": 0.90,
    "low_mean_depth": 20.0,
    "low_breadth_pct": 80.0,
    "mixed_population_min_minor_snv": 5,
    "mixed_population_min_max_af": 0.20,
    "hotspot_window_bp": 500,
    "hotspot_min_variants": 5,
    # a window is a hotspot only when it is this many times denser than the
    # reference-wide average — otherwise a uniformly divergent genome (97%
    # identity ≈ 15 SNV / 500 bp) would be "hotspots" from end to end
    "hotspot_enrichment": 3.0,
    "high_unclassified_pct": 50.0,
    "min_callable_bases": 500,
}


def divergence_class(ref: Dict[str, Any]) -> str:
    status = ref.get("status")
    ident = ref.get("consensus_identity_est")
    callable_bases = ref.get("callable_bases") or 0
    if status == "no_reads" or ident is None or callable_bases < THRESHOLDS["min_callable_bases"]:
        return "insufficient_data"
    if ident >= THRESHOLDS["identity_same_strain"]:
        return "same_strain"
    if ident >= THRESHOLDS["identity_variant"]:
        return "variant"
    if ident >= THRESHOLDS["identity_divergent_lineage"]:
        return "divergent_lineage"
    return "highly_divergent"


def _hotspots(calls: List[Dict[str, Any]], reference: str, ref_length: Optional[int]) -> List[Dict[str, Any]]:
    win = THRESHOLDS["hotspot_window_bp"]
    positions = sorted(
        c["pos"] for c in calls
        if c.get("reference") == reference and c.get("filter") == "PASS"
        and isinstance(c.get("pos"), int)
    )
    if len(positions) < THRESHOLDS["hotspot_min_variants"]:
        return []
    expected = len(positions) * win / ref_length if ref_length else 0.0
    min_n = max(THRESHOLDS["hotspot_min_variants"], THRESHOLDS["hotspot_enrichment"] * expected)
    out: List[Dict[str, Any]] = []
    j = 0
    i = 0
    while i < len(positions):
        start = positions[i]
        while j < len(positions) and positions[j] < start + win:
            j += 1
        n = j - i
        if n >= min_n:
            end = min(start + win - 1, ref_length or start + win - 1)
            out.append({"start": start, "end": end, "n_variants": n})
            i = j  # skip past this window
        else:
            i += 1
    return out[:10]


def reference_findings(ref: Dict[str, Any], calls: List[Dict[str, Any]], platform: Optional[str]) -> Dict[str, Any]:
    flags: List[str] = []
    mapped = ref.get("mapped_reads") or 0
    if ref.get("status") == "no_reads" or mapped == 0:
        flags.append("no_reads")
    else:
        if ref.get("status") == "low_coverage":
            flags.append("low_callable_fraction")
        if (ref.get("mean_depth") or 0) < THRESHOLDS["low_mean_depth"]:
            flags.append("low_mean_depth")
        if (ref.get("breadth_pct") or 0) < THRESHOLDS["low_breadth_pct"]:
            flags.append("uneven_or_partial_coverage")
        if ((ref.get("n_minor_snv") or 0) >= THRESHOLDS["mixed_population_min_minor_snv"]
                and (ref.get("max_minor_af") or 0) >= THRESHOLDS["mixed_population_min_max_af"]):
            flags.append("possible_mixed_population")
        n_indel = (ref.get("n_consensus_indel") or 0) + (ref.get("n_minor_indel") or 0)
        n_snv = (ref.get("n_consensus_snv") or 0) + (ref.get("n_minor_snv") or 0)
        if n_indel > max(3, n_snv) and (platform or "").lower() == "iontorrent":
            flags.append("indel_excess_check_homopolymers")
        if ref.get("collapsed_refs"):
            flags.append("represents_collapsed_references")

    hotspots = _hotspots(calls, ref.get("reference", ""), ref.get("ref_length"))
    if hotspots:
        flags.append("variant_hotspots")

    return {
        "sample": ref.get("sample"),
        "reference": ref.get("reference"),
        "taxon_name": ref.get("taxon_name"),
        "divergence_class": divergence_class(ref),
        "flags": flags,
        "hotspots": hotspots,
        "metrics": {
            k: ref.get(k) for k in (
                "ref_length", "mapped_reads", "breadth_pct", "mean_depth", "callable_pct",
                "n_consensus_snv", "n_consensus_indel", "n_minor_snv", "n_minor_indel",
                "consensus_snv_per_kb", "consensus_identity_est", "max_minor_af", "status",
            )
        },
    }


def _global_flags(results_json: Dict[str, Any], tiers: Dict[str, Any]) -> List[str]:
    flags: List[str] = []
    # Share of unclassified sequences from the Kraken-style report ("unclassified" line).
    reports = (results_json.get("kraken2") or {}).get("reports") or {}
    if not reports:
        reports = (results_json.get("mmseqs2_nucleotide") or {}).get("reports") or {}
    for entries in reports.values():
        for e in entries or []:
            if isinstance(e, dict) and str(e.get("name", "")).strip().lower() == "unclassified":
                if (e.get("percentage") or 0) >= THRESHOLDS["high_unclassified_pct"]:
                    flags.append("high_unclassified_share")
                break
    novel = sum(s["counts"].get("NOVEL", 0) for s in (tiers.get("per_sample") or {}).values())
    if novel:
        flags.append("novel_tier_contigs_present")
    hr = results_json.get("host_removal") or {}
    for stats in hr.values():
        if isinstance(stats, dict) and (stats.get("host_alignment_rate") or 0) >= 90:
            flags.append("host_dominated_sample")
            break
    return sorted(set(flags))


# Per-tool evidence behind a detected taxon. The three tools count different
# things, so their percentages are NOT comparable: Kraken2 classifies reads,
# the MMseqs2 nucleotide search classifies assembled contigs, the MMseqs2
# protein search classifies predicted ORFs. The report shows the raw counts
# side by side instead of a single "confidence" percentage.
TOOL_UNITS = {"kraken2": "reads", "mmseqs2_nucleotide": "contigs", "mmseqs2_protein": "ORFs"}


def top_viruses(results_json: Dict[str, Any], limit: int = 30) -> List[Dict[str, Any]]:
    """
    Consolidated virus list from vera_parse.consolidate_viruses, flattened and capped.
    Taxa seen by several tools rank first, then by nucleotide contigs, then Kraken2 reads.
    """
    out: List[Dict[str, Any]] = []
    for block in results_json.get("viruses") or []:
        sample = block.get("sample")
        for v in block.get("viruses") or []:
            evidence: Dict[str, Dict[str, Any]] = {}
            for src in v.get("sources") or []:
                tool = src.get("tool")
                if not tool:
                    continue
                cur = evidence.setdefault(tool, {"count": 0, "percentage": 0.0, "unit": TOOL_UNITS.get(tool, "hits")})
                cur["count"] = max(cur["count"], int(src.get("reads_clade") or 0))
                cur["percentage"] = max(cur["percentage"], float(src.get("percentage") or 0))
            out.append({
                "sample": sample,
                "virus_name": v.get("virus_name"),
                "taxid": v.get("taxid"),
                "rank": v.get("rank"),
                "confidence": v.get("confidence"),
                "num_tools_detected": len(evidence),
                "tools": sorted(evidence),
                "evidence": evidence,
            })
    out.sort(key=lambda x: (
        -(x.get("num_tools_detected") or 0),
        -(x["evidence"].get("mmseqs2_nucleotide", {}).get("count", 0)),
        -(x["evidence"].get("kraken2", {}).get("count", 0)),
    ))
    return out[:limit]


def compute_findings(results_json: Dict[str, Any], variants: Dict[str, Any], tiers: Dict[str, Any]) -> Dict[str, Any]:
    per_reference: List[Dict[str, Any]] = []
    for sample in variants.get("samples") or []:
        calls = sample.get("calls") or []
        for ref in sample.get("references") or []:
            ref = {**ref, "sample": sample.get("sample")}
            per_reference.append(reference_findings(ref, calls, variants.get("platform")))

    class_counts: Dict[str, int] = defaultdict(int)
    for r in per_reference:
        class_counts[r["divergence_class"]] += 1

    return {
        "thresholds": THRESHOLDS,
        "per_reference": per_reference,
        "divergence_class_counts": dict(class_counts),
        "global_flags": _global_flags(results_json, tiers),
        "top_viruses": top_viruses(results_json),
    }
