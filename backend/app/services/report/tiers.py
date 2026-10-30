"""
Per-contig consensus tiers.

DRAFT RULE — fuses the two contig-level signals present in results.json today:
MMseqs2 nucleotide LCA (refseq_viral) and MMseqs2 protein LCA (uniref90 / viral
protein DB). The Kraken2 contig signal is not yet exported per contig by
parse_vera_results.py; when it is, add it here — this module is the single place
where tiers are defined (the frontend only displays them).

  HIGH          nucleotide hit at genus level or better AND a protein hit
  MEDIUM        nucleotide hit at genus level or better, no protein hit
                — or — nucleotide hit above genus with a protein hit at genus/species
  NOVEL         protein hit at family level or better, NO nucleotide hit
                (conserved protein, divergent nucleotide sequence)
  LOW           any remaining hit only at order level or above / "no rank"
  UNCLASSIFIED  no hit from either signal
"""

from __future__ import annotations

from collections import Counter
from typing import Any, Dict, List, Optional

TIERS = ["HIGH", "MEDIUM", "NOVEL", "LOW", "UNCLASSIFIED"]

# Lower number = more specific.
_RANK_ORDER = {
    "strain": 0, "subspecies": 0, "isolate": 0, "serotype": 0, "genotype": 0,
    "species": 1, "species group": 1, "species subgroup": 1,
    "genus": 2, "subgenus": 2,
    "family": 3, "subfamily": 3,
    "order": 4, "suborder": 4,
    "class": 5, "phylum": 6, "kingdom": 7, "realm": 8, "superkingdom": 8, "domain": 8,
}
_UNSPECIFIC = 9  # "no rank", "clade", root, unknown strings


def _rank_level(rank: Optional[str]) -> int:
    if not rank:
        return _UNSPECIFIC
    return _RANK_ORDER.get(str(rank).strip().lower(), _UNSPECIFIC)


def _is_hit(entry: Dict[str, Any]) -> bool:
    try:
        return int(str(entry.get("taxid", "0")).strip() or 0) > 0
    except ValueError:
        return False


def _index_lca(entries: Optional[List[Dict[str, Any]]]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for e in entries or []:
        if not isinstance(e, dict) or e.get("parse_error"):
            continue
        q = str(e.get("query", "")).strip()
        if q and q not in out:
            out[q] = e
    return out


def tier_for(nuc: Optional[Dict[str, Any]], prot: Optional[Dict[str, Any]]) -> str:
    nuc_hit = bool(nuc and _is_hit(nuc))
    prot_hit = bool(prot and _is_hit(prot))
    nuc_lvl = _rank_level(nuc.get("rank")) if nuc_hit else _UNSPECIFIC
    prot_lvl = _rank_level(prot.get("rank")) if prot_hit else _UNSPECIFIC

    if not nuc_hit and not prot_hit:
        return "UNCLASSIFIED"
    if nuc_hit and nuc_lvl <= 2:
        return "HIGH" if prot_hit else "MEDIUM"
    if not nuc_hit and prot_hit and prot_lvl <= 3:
        return "NOVEL"
    if nuc_hit and prot_hit and prot_lvl <= 2:
        return "MEDIUM"
    return "LOW"


def compute_tiers(results_json: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Returns
      {
        "rule_version": "...",
        "per_sample": {
          <sample>: {
            "counts": {HIGH: n, MEDIUM: n, NOVEL: n, LOW: n, UNCLASSIFIED: n},
            "contigs": [ {contig, tier, nuc_taxid, nuc_rank, nuc_name,
                          prot_taxid, prot_rank, prot_name}, ... ]
          }
        }
      }
    Samples are the keys of mmseqs2_nucleotide.lca / mmseqs2_protein.lca.
    """
    rj = results_json or {}
    nuc_by_sample = (rj.get("mmseqs2_nucleotide") or {}).get("lca") or {}
    prot_by_sample = (rj.get("mmseqs2_protein") or {}).get("lca") or {}

    per_sample: Dict[str, Any] = {}
    for sample in sorted(set(nuc_by_sample) | set(prot_by_sample)):
        nuc = _index_lca(nuc_by_sample.get(sample))
        prot = _index_lca(prot_by_sample.get(sample))
        counts: Counter = Counter()
        contigs = []
        for contig in sorted(set(nuc) | set(prot)):
            n, p = nuc.get(contig), prot.get(contig)
            tier = tier_for(n, p)
            counts[tier] += 1
            contigs.append({
                "contig": contig,
                "tier": tier,
                "nuc_taxid": (n or {}).get("taxid"),
                "nuc_rank": (n or {}).get("rank"),
                "nuc_name": (n or {}).get("name"),
                "prot_taxid": (p or {}).get("taxid"),
                "prot_rank": (p or {}).get("rank"),
                "prot_name": (p or {}).get("name"),
            })
        per_sample[sample] = {
            "counts": {t: counts.get(t, 0) for t in TIERS},
            "contigs": contigs,
        }

    return {"rule_version": "draft-2026-10-30", "per_sample": per_sample}
