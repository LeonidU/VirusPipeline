"""
Per-contig consensus tiers.

DRAFT RULE — fuses the two contig-level signals wf-vera writes per sample:

  protein     taxonomy/mmseqs_protein/<sample>/<sample>_selected.tsv — the per-contig
              consensus of the ORF-level MMseqs2 protein LCA (contig_name, taxid, rank,
              name, lineage, conclusion). Falls back to collapsing <sample>_lca.tsv
              (one row per ORF, "NODE_x_..._frame=..") to the most specific hit per contig.
  nucleotide  taxonomy/mmseqs_nucleotide/<sample>/<sample>_lca.tsv — per contig
              (query, taxid, rank, name, lineage, full_lineage), run on the contigs the
              protein step selected as viral.

Scope: the viral-candidate contigs (every contig in either table). Contigs whose
protein hits are non-viral never reach the nucleotide step and are not tiered.
The Kraken2 contig signal is not exported per contig yet; add it here when it is —
this module is the single place where tiers are defined (the frontend only displays them).

Specificity comes from `vera_parse.specificity`: MMseqs2 labels strain-level names
"no rank" (e.g. "Cucumber green mottle mosaic virus"), so the lineage decides when
the rank does not.

  HIGH          nucleotide hit at genus level or better AND a protein hit
  MEDIUM        nucleotide hit at genus level or better without a protein hit,
                or a coarser nucleotide hit with a protein hit at genus/species
  NOVEL         protein hit at family level or better, NO nucleotide hit
                (conserved protein, divergent nucleotide sequence)
  LOW           any remaining hit only at order level or above / "no rank"
  UNCLASSIFIED  no hit from either signal
"""

from __future__ import annotations

from collections import Counter
from typing import Any, Dict, List, Optional

from app.services.report.vera_parse import LEVEL_UNSPECIFIC, contig_of_orf, specificity

TIERS = ["HIGH", "MEDIUM", "NOVEL", "LOW", "UNCLASSIFIED"]
RULE_VERSION = "draft-2026-11-02"


def _taxid(v: Any) -> int:
    try:
        return int(float(str(v).strip() or 0))
    except (TypeError, ValueError):
        return 0


def _hit(e: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Normalised signal: {taxid, rank, name, lineage, level} or None when unclassified."""
    if not e or e.get("parse_error"):
        return None
    taxid = _taxid(e.get("taxid"))
    if taxid <= 0:
        return None
    return {
        "taxid": taxid,
        "rank": e.get("rank"),
        "name": e.get("name"),
        "lineage": e.get("lineage"),
        "level": specificity(e.get("rank"), e.get("full_lineage"), e.get("lineage")),
    }


def _protein_by_contig(selected: Optional[List[Dict[str, Any]]], lca: Optional[List[Dict[str, Any]]]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for row in selected or []:
        if row.get("parse_error"):
            continue
        contig = str(row.get("contig_name") or "").strip()
        if not contig:
            continue
        h = _hit(row)
        if h:
            h["conclusion"] = row.get("conclusion")
        out[contig] = h or {}
    if out:
        return out
    # Fallback: most specific ORF hit per contig
    for e in lca or []:
        if not isinstance(e, dict) or e.get("parse_error"):
            continue
        contig = contig_of_orf(str(e.get("query", "")))
        h = _hit(e)
        cur = out.get(contig)
        if contig not in out:
            out[contig] = h or {}
        elif h and (not cur or h["level"] < cur.get("level", LEVEL_UNSPECIFIC)):
            out[contig] = h
    return out


def _nucleotide_by_contig(lca: Optional[List[Dict[str, Any]]]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for e in lca or []:
        if not isinstance(e, dict) or e.get("parse_error"):
            continue
        q = str(e.get("query", "")).strip()
        if q and q not in out:
            out[q] = _hit(e) or {}
    return out


def tier_for(nuc: Optional[Dict[str, Any]], prot: Optional[Dict[str, Any]]) -> str:
    nuc_hit = bool(nuc)
    prot_hit = bool(prot)
    nuc_lvl = nuc["level"] if nuc_hit else LEVEL_UNSPECIFIC
    prot_lvl = prot["level"] if prot_hit else LEVEL_UNSPECIFIC

    if not nuc_hit and not prot_hit:
        return "UNCLASSIFIED"
    if nuc_hit and nuc_lvl <= 2:
        return "HIGH" if prot_hit else "MEDIUM"
    if not nuc_hit and prot_hit and prot_lvl <= 3:
        return "NOVEL"
    if nuc_hit and prot_hit and prot_lvl <= 2:
        return "MEDIUM"
    return "LOW"


def _n_assembled(sample: str, assembly: Dict[str, Any], coverage: Dict[str, Any]) -> Optional[int]:
    """Number of assembled contigs of a sample (assembly stats, else the coverage table)."""
    a = assembly.get(sample)
    if isinstance(a, dict) and isinstance(a.get("num_contigs"), int):
        return a["num_contigs"]
    if len(assembly) == 1:
        a = next(iter(assembly.values()))
        if isinstance(a, dict) and isinstance(a.get("num_contigs"), int):
            return a["num_contigs"]
    for key, rows in coverage.items():
        if isinstance(rows, list) and (key == sample or key.startswith(sample) or len(coverage) == 1):
            return len(rows)
    return None


def compute_tiers(results_json: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Returns
      {
        "rule_version": "...",
        "per_sample": {
          <sample>: {
            "counts": {HIGH: n, MEDIUM: n, NOVEL: n, LOW: n, UNCLASSIFIED: n},
            "n_scope": contigs tiered (viral candidates),
            "contigs": [ {contig, tier, nuc_taxid, nuc_rank, nuc_name, prot_taxid, prot_rank, prot_name, prot_conclusion}, ... ]
          }
        }
      }
    """
    rj = results_json or {}
    assembly = rj.get("assembly") or {}
    coverage = rj.get("coverage") or {}
    nuc_block = rj.get("mmseqs2_nucleotide") or {}
    prot_block = rj.get("mmseqs2_protein") or {}
    nuc_by_sample = nuc_block.get("lca") or {}
    prot_lca_by_sample = prot_block.get("lca") or {}
    prot_sel_by_sample = prot_block.get("selected") or {}

    per_sample: Dict[str, Any] = {}
    for sample in sorted(set(nuc_by_sample) | set(prot_lca_by_sample) | set(prot_sel_by_sample)):
        nuc = _nucleotide_by_contig(nuc_by_sample.get(sample))
        prot = _protein_by_contig(prot_sel_by_sample.get(sample), prot_lca_by_sample.get(sample))
        # Scope: viral candidates. With a `selected` table, that is selected ∪ nucleotide;
        # with only the ORF LCA (legacy), the nucleotide set decides to keep non-viral
        # protein hits out.
        if prot_sel_by_sample.get(sample):
            scope = set(nuc) | set(prot)
        else:
            scope = set(nuc) or set(prot)
        counts: Counter = Counter()
        contigs = []
        for contig in sorted(scope):
            n, p = nuc.get(contig) or None, prot.get(contig) or None
            tier = tier_for(n, p)
            counts[tier] += 1
            contigs.append({
                "contig": contig,
                "tier": tier,
                "nuc_taxid": n and n["taxid"],
                "nuc_rank": n and n["rank"],
                "nuc_name": n and n["name"],
                "prot_taxid": p and p["taxid"],
                "prot_rank": p and p["rank"],
                "prot_name": p and p["name"],
                "prot_conclusion": p and p.get("conclusion"),
            })
        # Universe: every assembled contig. Contigs outside the viral-candidate scope
        # have no viral assignment from either signal → UNCLASSIFIED (they may well
        # carry bacterial / host protein hits; the tiers only speak about viruses).
        n_assembled = _n_assembled(sample, assembly, coverage)
        if n_assembled and n_assembled > len(scope):
            counts["UNCLASSIFIED"] += n_assembled - len(scope)
        per_sample[sample] = {
            "counts": {t: counts.get(t, 0) for t in TIERS},
            "n_scope": len(scope),
            "n_assembled": n_assembled,
            "contigs": contigs,
        }

    return {"rule_version": RULE_VERSION, "per_sample": per_sample}
