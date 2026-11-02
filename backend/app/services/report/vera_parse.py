#!/usr/bin/env python3
"""
vera_parse — read a wf-vera output tree into the results.json structure.

Single source of truth for *where* wf-vera puts things and *how* each file is
parsed. Used by
  * parse_vera_results.py (inside the pipeline image, at the end of a run), and
  * the platform backend (app/services/report/vera_parse.py is a verbatim copy —
    keep them identical; scripts/check_parser_sync.sh verifies it).

Output layout of wf-vera (final results, intermediates removed):

  nf_results/
    assembly/<assembler>/<sample>.contigs.fa.gz
    taxonomy/kraken2/<sample>/<sample>_clean.kraken2.report.txt   (+ *_raw.kraken2.report.txt)
    taxonomy/mmseqs_nucleotide/<sample>/<sample>_report            Kraken-style report
                                        <sample>_lca.tsv            per contig: query taxid rank name lineage full_lineage
                                        <sample>_filtered_taxa.tsv  per contig + believe / record_len / len_coverage
                                        <sample>_tophit_report, _tophit_aln
    taxonomy/mmseqs_protein/<sample>/<sample>_report
                                     <sample>_lca.tsv               per ORF (NODE_x_..._frame=..)
                                     <sample>_selected.tsv          per contig consensus + conclusion
    pivot/<sample>/<sample>_extended_table.tsv                      per contig: protein + nucleotide + samtools coverage
    variants/<sample>/<sample>_variants.json | _variants.tsv | _variant_summary.tsv | _references.tsv | .lofreq.vcf
    align/<sample>/*.txt            samtools coverage (only with keep_intermediates)
    **/*removal_host*.log           bowtie2 host removal
    multiqc/.../multiqc_general_stats.txt, pipeline_info/execution_trace*.txt

Sample names are taken from the directory layout (<tool>/<sample>/file) and
only as a last resort guessed from the file name.
"""

from __future__ import annotations

import csv
import glob
import gzip
import json
import os
import re
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

# ─────────────────────────────────────────────────────────────────────────────
# File discovery
# ─────────────────────────────────────────────────────────────────────────────

TOOL_DIRS = {
    "kraken2", "mmseqs_nucleotide", "mmseqs_protein", "taxonomy", "pivot", "variants",
    "assembly", "align", "spades_rnaviral", "spades", "megahit", "multiqc", "pipeline_info",
    "fastp", "fastqc", "nf_results", "results", "host_removal", "qc",
}


def find_files(base: str, patterns: Iterable[str]) -> List[str]:
    """Recursively find files whose *relative path* matches any glob pattern."""
    found = []
    for pat in patterns:
        found.extend(glob.glob(os.path.join(base, "**", pat), recursive=True))
    return sorted(set(p for p in found if os.path.isfile(p)))


def open_text(path: str):
    """Open plain or gzip-compressed text."""
    if path.endswith(".gz"):
        return gzip.open(path, "rt")
    return open(path)


def sample_of(path: str, suffixes: Tuple[str, ...] = ()) -> str:
    """
    Sample name of a result file: the parent directory when the layout is
    <tool>/<sample>/<file>, else the file name with a known suffix stripped.
    """
    p = Path(path)
    parent = p.parent.name
    if parent and parent not in TOOL_DIRS and not parent.startswith("."):
        return parent
    name = p.name
    for suf in suffixes:
        if name.endswith(suf):
            return name[: -len(suf)]
    # generic strip
    for suf in (".contigs.fa.gz", ".contigs.fa", "_clean.kraken2.report.txt", "_report", "_lca.tsv",
                "_selected.tsv", "_filtered_taxa.tsv", "_extended_table.tsv", "_variants.json"):
        if name.endswith(suf):
            return name[: -len(suf)]
    return p.stem


# ─────────────────────────────────────────────────────────────────────────────
# Taxonomy helpers
# ─────────────────────────────────────────────────────────────────────────────

# Kraken2 letter codes → words (frontend understands both)
RANK_CODES = {
    "U": "unclassified", "R": "root", "D": "domain", "K": "kingdom", "P": "phylum", "C": "class",
    "O": "order", "F": "family", "G": "genus", "S": "species",
}
SPECIES_LIKE = {"species", "subspecies", "strain", "serotype", "genotype", "isolate", "biotype",
                "forma specialis", "varietas", "S", "S1", "S2", "S3"}
GENUS_LIKE = {"genus", "subgenus", "G", "G1"}
VIRUS_NAMES = {"Viruses"}
VIRUSES_TAXID = 10239


def rank_word(rank: str) -> str:
    r = (rank or "").strip()
    if r in RANK_CODES:
        return RANK_CODES[r]
    m = re.match(r"^([URDKPCOFGS])\d+$", r)  # S1, G2 … → sub-rank
    if m:
        return {"S": "subspecies", "G": "subgenus", "R": "no rank"}.get(m.group(1), "no rank")
    return r.lower() if r else "no rank"


# Specificity levels: lower = more specific. Shared with the backend tier rule.
LEVEL = {"strain": 0, "subspecies": 0, "isolate": 0, "serotype": 0, "genotype": 0, "biotype": 0,
         "species": 1, "species group": 1, "species subgroup": 1,
         "genus": 2, "subgenus": 2,
         "family": 3, "subfamily": 3,
         "order": 4, "suborder": 4,
         "class": 5, "phylum": 6, "kingdom": 7, "realm": 8, "superkingdom": 8, "domain": 8,
         "acellular root": 8, "cellular root": 8}
LEVEL_UNSPECIFIC = 9
_LINEAGE_PREFIX_LEVEL = {"s": 1, "g": 2, "f": 3, "o": 4, "c": 5, "p": 6, "k": 7}


def specificity(rank: Optional[str], full_lineage: Optional[str] = None, lineage: Optional[str] = None) -> int:
    """
    How specific an assignment is, from its rank, else from the lineage.
    MMseqs2 reports strain-level names as "no rank" (e.g. "Cucumber green mottle
    mosaic virus", taxid 12235) — their full_lineage still carries "s_…", so the
    lineage decides when the rank does not.
    """
    lvl = LEVEL.get(rank_word(rank or ""), LEVEL_UNSPECIFIC)
    if lvl < LEVEL_UNSPECIFIC:
        return lvl
    best = LEVEL_UNSPECIFIC
    if full_lineage:
        for item in full_lineage.split(";"):
            item = item.strip()
            if len(item) > 2 and item[1] == "_" and item[0] in _LINEAGE_PREFIX_LEVEL:
                best = min(best, _LINEAGE_PREFIX_LEVEL[item[0]])
        if best < LEVEL_UNSPECIFIC and rank_word(rank or "") == "no rank" and best == 1:
            return 0  # a named node below species = strain level
        if best < LEVEL_UNSPECIFIC:
            return best
    if lineage:
        # 4-level "domain;order;family;genus" style with "unknown" placeholders
        parts = [x.strip() for x in lineage.split(";")]
        known = [i for i, x in enumerate(parts) if x and x.lower() not in ("unknown", "", "-")]
        if known:
            deepest = max(known)
            return {0: 8, 1: 4, 2: 3, 3: 2}.get(deepest, LEVEL_UNSPECIFIC) if len(parts) <= 4 else LEVEL_UNSPECIFIC
    return LEVEL_UNSPECIFIC


def is_viral(lineage: Optional[str] = None, full_lineage: Optional[str] = None, name: Optional[str] = None,
             taxid: Any = None) -> bool:
    try:
        if int(str(taxid or 0)) == VIRUSES_TAXID:
            return True
    except ValueError:
        pass
    for lin in (full_lineage, lineage):
        if not lin:
            continue
        for item in lin.split(";"):
            i = item.find("_")
            if (item[i + 1:] if 0 <= i <= 2 else item).strip() in VIRUS_NAMES:
                return True
    return bool(name and name.strip() in VIRUS_NAMES)


# ─────────────────────────────────────────────────────────────────────────────
# Kraken-style report (Kraken2 and MMseqs2 easy-taxonomy)
# ─────────────────────────────────────────────────────────────────────────────

def parse_kraken_report(path: str) -> List[Dict[str, Any]]:
    """
    Columns: pct, reads_clade, reads_taxon, rank, taxid, name (indented by depth).
    Adds `depth` (indentation level) and `is_virus` (inside the Viruses clade).
    Kraken2 has an extra two columns in newer versions (minimizers) — handled.
    """
    entries: List[Dict[str, Any]] = []
    stack: List[Tuple[int, bool]] = []  # (depth, is_virus)
    try:
        with open(path) as fh:
            for line in fh:
                parts = line.rstrip("\n").split("\t")
                if len(parts) < 6:
                    continue
                if len(parts) >= 8 and parts[3].strip().isdigit():  # kraken2 --report-minimizer-data
                    parts = parts[:3] + parts[5:]
                pct, n_clade, n_taxon, rank, taxid, raw_name = parts[:6]
                stripped = raw_name.lstrip(" ")
                depth = (len(raw_name) - len(stripped)) // 2
                name = stripped.strip()
                while stack and stack[-1][0] >= depth:
                    stack.pop()
                viral = (name in VIRUS_NAMES) or (taxid.strip() == str(VIRUSES_TAXID)) or (bool(stack) and stack[-1][1])
                stack.append((depth, viral))
                try:
                    entries.append({
                        "percentage": float(pct),
                        "reads_clade": int(float(n_clade)),
                        "reads_taxon": int(float(n_taxon)),
                        "rank": rank.strip(),
                        "taxid": int(taxid) if taxid.strip().isdigit() else taxid.strip(),
                        "name": name,
                        "depth": depth,
                        "is_virus": viral,
                    })
                except ValueError:
                    continue
    except Exception as e:  # noqa: BLE001
        entries.append({"parse_error": str(e), "file": path})
    return entries


def parse_lca_tsv(path: str) -> List[Dict[str, Any]]:
    """MMseqs2 LCA: query, taxid, rank, name[, lineage[, full_lineage]] (no header)."""
    out: List[Dict[str, Any]] = []
    try:
        with open(path) as fh:
            for row in csv.reader(fh, delimiter="\t"):
                if len(row) < 2 or row[0].startswith("#") or row[0] == "query":
                    continue
                e: Dict[str, Any] = {"query": row[0], "taxid": row[1].strip()}
                if len(row) > 2:
                    e["rank"] = row[2].strip()
                if len(row) > 3:
                    e["name"] = row[3].strip()
                if len(row) > 4:
                    e["lineage"] = row[4].strip()
                if len(row) > 5:
                    e["full_lineage"] = row[5].strip()
                out.append(e)
    except Exception as e:  # noqa: BLE001
        out.append({"parse_error": str(e), "file": path})
    return out


def parse_tsv_dicts(path: str) -> List[Dict[str, Any]]:
    """Header-ed TSV → list of dicts; numeric-looking cells converted."""
    out: List[Dict[str, Any]] = []
    try:
        with open_text(path) as fh:
            for row in csv.DictReader(fh, delimiter="\t"):
                out.append({k: _num(v) for k, v in row.items() if k is not None})
    except Exception as e:  # noqa: BLE001
        out.append({"parse_error": str(e), "file": path})
    return out


def _num(v: Any) -> Any:
    if v is None:
        return None
    s = str(v).strip()
    if s == "" or s.lower() in ("nan", "none", "na"):
        return None
    try:
        if re.fullmatch(r"[-+]?\d+", s):
            return int(s)
        if re.fullmatch(r"[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?", s):
            f = float(s)
            return int(f) if f.is_integer() and "." in s and abs(f) < 1e15 and s.endswith(".0") else f
    except ValueError:
        pass
    return s


def contig_of_orf(query: str) -> str:
    """NODE_3_length_5771_cov_3.98_frame=1_begin=3211_end=3408 → NODE_3_length_5771_cov_3.98"""
    i = query.find("_frame=")
    return query[:i] if i > 0 else query


# ─────────────────────────────────────────────────────────────────────────────
# Coverage / host removal / assembly / misc (unchanged behaviour)
# ─────────────────────────────────────────────────────────────────────────────

def parse_samtools_coverage(path: str) -> List[Dict[str, Any]]:
    contigs: List[Dict[str, Any]] = []
    try:
        with open(path) as fh:
            header: Optional[List[str]] = None
            for row in csv.reader(fh, delimiter="\t"):
                if not row:
                    continue
                if row[0].startswith("#"):
                    header = [h.lstrip("#").strip() for h in row]
                    continue
                if header is None or len(row) < 9:
                    continue
                contigs.append(coverage_record(dict(zip(header, row))))
    except Exception as e:  # noqa: BLE001
        return [{"parse_error": str(e), "file": path}]
    return contigs


def coverage_record(rec: Dict[str, Any]) -> Dict[str, Any]:
    """samtools-coverage columns (rname startpos endpos numreads covbases coverage meandepth meanbaseq meanmapq) → contig record."""
    name = str(rec.get("rname") or rec.get("#rname") or rec.get("contig_name") or "")
    m = re.search(r"length_(\d+)", name)
    try:
        fallback_len = int(float(rec.get("endpos", 0) or 0)) - int(float(rec.get("startpos", 1) or 1)) + 1
    except (TypeError, ValueError):
        fallback_len = 0
    f = lambda k, cast=float: cast(float(rec.get(k, 0) or 0))  # noqa: E731
    return {
        "contig": name,
        "length": int(m.group(1)) if m else fallback_len,
        "numreads": f("numreads", int),
        "covbases": f("covbases", int),
        "coverage": f("coverage"),
        "meandepth": f("meandepth"),
        "meanbaseq": f("meanbaseq"),
        "meanmapq": f("meanmapq"),
    }


def parse_bowtie2_log(path: str) -> Dict[str, Any]:
    try:
        with open(path) as fh:
            text = fh.read()
    except Exception as e:  # noqa: BLE001
        return {"parse_error": str(e), "file": path}
    info: Dict[str, Any] = {}
    m = re.search(r"(\d+)\s+reads;\s+of these", text)
    if m:
        info["total_read_pairs"] = int(m.group(1))
    m = re.search(r"([\d.]+)%\s+overall alignment rate", text)
    if m:
        rate = float(m.group(1))
        info["host_alignment_rate"] = rate
        info["retained_rate"] = round(100.0 - rate, 4)
    for key, pat in (("concordant_none", r"aligned concordantly 0 times"),
                     ("concordant_unique", r"aligned concordantly exactly 1 time"),
                     ("concordant_multi", r"aligned concordantly >1 times")):
        m = re.search(r"(\d+)\s+\([\d.]+%\)\s+" + pat, text)
        if m:
            info[key] = int(m.group(1))
    return info


def contig_stats(fasta_path: str) -> Dict[str, Any]:
    lengths: List[int] = []
    try:
        with open_text(fasta_path) as fh:
            cur = 0
            for line in fh:
                if line.startswith(">"):
                    if cur > 0:
                        lengths.append(cur)
                    cur = 0
                else:
                    cur += len(line.strip())
            if cur > 0:
                lengths.append(cur)
    except Exception:  # noqa: BLE001
        return {}
    if not lengths:
        return {}
    lengths.sort(reverse=True)
    total = sum(lengths)
    cum, n50 = 0, 0
    for length in lengths:
        cum += length
        if cum >= total / 2:
            n50 = length
            break
    return {"num_contigs": len(lengths), "total_bases": total, "n50": n50,
            "longest": lengths[0], "shortest": lengths[-1], "mean_length": round(total / len(lengths), 1)}


def parse_multiqc_general_stats(path: str) -> List[Dict[str, Any]]:
    return parse_tsv_dicts(path)


def parse_execution_trace(path: str) -> List[Dict[str, str]]:
    try:
        with open(path) as fh:
            return [dict(r) for r in csv.DictReader(fh, delimiter="\t")]
    except Exception:  # noqa: BLE001
        return []


# ─────────────────────────────────────────────────────────────────────────────
# Virus consolidation
# ─────────────────────────────────────────────────────────────────────────────

def consolidate_viruses(reports_by_tool: Dict[str, Dict[str, List[Dict[str, Any]]]]) -> List[Dict[str, Any]]:
    """
    One ranked list of viral taxa per sample, merged across tools.
    Keeps species/genus-level nodes inside the Viruses clade, plus named
    "no rank" nodes below species (strains) that have reads assigned directly.
    reports_by_tool: {tool: {sample: [report entries]}}
    """
    per_sample: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)

    def keep(e: Dict[str, Any], below_species: bool) -> bool:
        if not e.get("is_virus"):
            return False
        rw = rank_word(str(e.get("rank", "")))
        if rw in SPECIES_LIKE or rw in GENUS_LIKE or e.get("rank") in SPECIES_LIKE or e.get("rank") in GENUS_LIKE:
            return True
        return rw == "no rank" and below_species and (e.get("reads_taxon") or 0) > 0

    for tool, by_sample in reports_by_tool.items():
        for sample, entries in by_sample.items():
            species_depth: Optional[int] = None
            for e in entries:
                if e.get("parse_error"):
                    continue
                depth = e.get("depth", 0)
                rw = rank_word(str(e.get("rank", "")))
                if species_depth is not None and depth <= species_depth:
                    species_depth = None
                below = species_depth is not None and depth > species_depth
                if keep(e, below):
                    name = str(e.get("name", "")).strip()
                    key = name.lower()
                    rec = per_sample[sample].setdefault(key, {
                        "virus_name": name, "taxid": e.get("taxid"), "rank": rw, "sources": [],
                    })
                    rec["sources"].append({"tool": tool, "percentage": e.get("percentage", 0),
                                           "reads_clade": e.get("reads_clade", 0)})
                if rw in SPECIES_LIKE and species_depth is None:
                    species_depth = depth

    results = []
    for sample, viruses in per_sample.items():
        lst = []
        for v in viruses.values():
            v["confidence"] = round(max((s["percentage"] for s in v["sources"]), default=0), 2)
            v["num_tools_detected"] = len({s["tool"] for s in v["sources"]})
            lst.append(v)
        lst.sort(key=lambda x: (-x["num_tools_detected"], -x["confidence"]))
        results.append({"sample": sample, "viruses": lst})
    return results


# ─────────────────────────────────────────────────────────────────────────────
# The tree → results dict
# ─────────────────────────────────────────────────────────────────────────────

def _in_dir(path: str, dirname: str) -> bool:
    return f"/{dirname}/" in path.replace(os.sep, "/")


def parse_results_tree(nf_out: str) -> Dict[str, Any]:
    """
    Parse everything under `nf_out` (the published Nextflow results directory, or
    any directory containing the same relative layout). Returns the results.json
    body minus the job/exit-code header.
    """
    result: Dict[str, Any] = {}
    all_files = find_files(nf_out, ["*"])

    # ── Kraken2 (per-read classification of the cleaned reads) ───────────
    k2_reports: Dict[str, List] = {}
    k2_raw: Dict[str, List] = {}
    for f in all_files:
        base = os.path.basename(f)
        if not (_in_dir(f, "kraken2") and (base.endswith(".kraken2.report.txt") or base.endswith(".kreport")
                                           or "kraken2_report" in base)):
            continue
        sample = sample_of(f, ("_clean.kraken2.report.txt", ".kraken2.report.txt", ".kreport"))
        if "_raw" in base:
            k2_raw[sample] = parse_kraken_report(f)
        else:
            k2_reports[sample] = parse_kraken_report(f)
    for s, r in k2_raw.items():
        k2_reports.setdefault(s, r)  # raw only when no cleaned report
    # Legacy layouts: kraken2/<sample>/<sample>_report
    for f in all_files:
        if _in_dir(f, "kraken2") and f.endswith("_report") and "tophit" not in f:
            k2_reports.setdefault(sample_of(f, ("_report",)), parse_kraken_report(f))
    k2_lca: Dict[str, Dict] = {}
    for f in all_files:
        if _in_dir(f, "kraken2") and (f.endswith("_kraken2.tsv") or f.endswith(".kraken2.txt")):
            k2_lca[sample_of(f, ("_kraken2.tsv", ".kraken2.txt"))] = parse_kraken2_lca(f)
    result["kraken2"] = {"reports": k2_reports, "lca_summaries": k2_lca, "raw_reports": k2_raw}

    # ── MMseqs2 nucleotide ───────────────────────────────────────────────
    nuc_reports, nuc_lca, nuc_filtered = {}, {}, {}
    for f in all_files:
        if not _in_dir(f, "mmseqs_nucleotide"):
            continue
        base = os.path.basename(f)
        if base.endswith("_report") and "tophit" not in base:
            nuc_reports[sample_of(f, ("_report",))] = parse_kraken_report(f)
        elif base.endswith("_lca.tsv"):
            nuc_lca[sample_of(f, ("_lca.tsv",))] = parse_lca_tsv(f)
        elif base.endswith("_filtered_taxa.tsv"):
            nuc_filtered[sample_of(f, ("_filtered_taxa.tsv",))] = parse_tsv_dicts(f)
    result["mmseqs2_nucleotide"] = {"reports": nuc_reports, "lca": nuc_lca, "filtered_taxa": nuc_filtered}

    # ── MMseqs2 protein ──────────────────────────────────────────────────
    prot_reports, prot_lca, prot_selected = {}, {}, {}
    for f in all_files:
        if not _in_dir(f, "mmseqs_protein"):
            continue
        base = os.path.basename(f)
        if base.endswith("_report") and "tophit" not in base:
            prot_reports[sample_of(f, ("_report",))] = parse_kraken_report(f)
        elif base.endswith("_lca.tsv"):
            prot_lca[sample_of(f, ("_lca.tsv",))] = parse_lca_tsv(f)
        elif base.endswith("_selected.tsv"):
            prot_selected[sample_of(f, ("_selected.tsv",))] = parse_tsv_dicts(f)
    result["mmseqs2_protein"] = {"reports": prot_reports, "lca": prot_lca, "selected": prot_selected}

    # ── Pivot: per-contig join of both searches + coverage ───────────────
    pivot: Dict[str, List] = {}
    for f in all_files:
        if _in_dir(f, "pivot") and f.endswith("_extended_table.tsv"):
            pivot[sample_of(f, ("_extended_table.tsv",))] = parse_tsv_dicts(f)
    result["pivot"] = pivot

    # ── Consolidated virus list ──────────────────────────────────────────
    result["viruses"] = consolidate_viruses({
        "kraken2": k2_reports, "mmseqs2_nucleotide": nuc_reports, "mmseqs2_protein": prot_reports,
    })

    # ── Assembly ─────────────────────────────────────────────────────────
    assembly: Dict[str, Dict] = {}
    for f in all_files:
        base = os.path.basename(f)
        if _in_dir(f, "assembly") and re.search(r"\.(contigs|scaffolds)\.(fa|fasta|fna)(\.gz)?$", base):
            assembly[sample_of(f, (".contigs.fa.gz", ".contigs.fa", ".contigs.fasta", ".scaffolds.fa.gz", ".scaffolds.fa"))] = contig_stats(f)
        elif not _in_dir(f, "assembly") and re.search(r"(contigs|scaffolds).*\.fasta$", base):
            assembly.setdefault(sample_of(f), contig_stats(f))
    result["assembly"] = assembly

    # ── Coverage: samtools coverage under align/, else from the pivot table ──
    coverage: Dict[str, List] = {}
    for f in all_files:
        if _in_dir(f, "align") and f.endswith(".txt"):
            coverage[Path(f).stem] = parse_samtools_coverage(f)
    if not coverage:
        for sample, rows in pivot.items():
            recs = [coverage_record(r) for r in rows if not r.get("parse_error") and (r.get("#rname") or r.get("rname"))]
            if recs:
                coverage[sample] = recs
        if coverage:
            result["coverage_source"] = "pivot"  # selected contigs only, not the whole assembly
    result["coverage"] = coverage

    # ── Host removal ─────────────────────────────────────────────────────
    host_removal: Dict[str, Dict] = {}
    for f in find_files(nf_out, ["*removal_host*.log"]):
        base = os.path.basename(f)
        sample = re.sub(r"_run\d+_removal_host\.bowtie2\.log$", "", base)
        sample = re.sub(r"_removal_host.*$", "", sample)
        host_removal[sample] = parse_bowtie2_log(f)
    result["host_removal"] = host_removal

    # ── Variants (compact payloads written by summarize_variants.py) ─────
    variants: Dict[str, Dict] = {}
    for f in all_files:
        if _in_dir(f, "variants") and f.endswith("_variants.json"):
            try:
                with open(f) as fh:
                    payload = json.load(fh)
                variants[payload.get("sample") or sample_of(f, ("_variants.json",))] = payload
            except Exception as e:  # noqa: BLE001
                variants[sample_of(f, ("_variants.json",))] = {"parse_error": str(e), "file": f}
    result["variants"] = variants

    # ── MultiQC / trace / info ───────────────────────────────────────────
    mqc = find_files(nf_out, ["multiqc_general_stats.txt"])
    if mqc:
        result["multiqc"] = parse_multiqc_general_stats(mqc[0])
    trace = find_files(nf_out, ["execution_trace*.txt"])
    if trace:
        result["execution_trace"] = parse_execution_trace(trace[0])
    info_dir = os.path.join(nf_out, "pipeline_info")
    if os.path.isdir(info_dir):
        result["pipeline_info_files"] = os.listdir(info_dir)

    # ── Summary ──────────────────────────────────────────────────────────
    samples = sorted(set(k2_reports) | set(nuc_reports) | set(prot_reports) | set(assembly) | set(variants))
    tools = []
    if k2_reports:
        tools.append("kraken2")
    if nuc_reports:
        tools.append("mmseqs2_nucleotide")
    if prot_reports:
        tools.append("mmseqs2_protein")
    if assembly:
        tools.append("spades_assembly")
    if variants:
        tools.append(f"variants_{next(iter(variants.values())).get('caller', 'calling')}" if variants else "variants")
    result["summary"] = {"samples_processed": len(samples), "sample_names": samples, "tools_run": tools}
    return result


def parse_kraken2_lca(path: str) -> Dict[str, Any]:
    """Kraken2 per-read output (C/U, read, taxid, …) → summary stats."""
    classified = unclassified = 0
    counts: Dict[str, int] = defaultdict(int)
    try:
        with open(path) as fh:
            for line in fh:
                parts = line.rstrip("\n").split("\t")
                if len(parts) < 3:
                    continue
                if parts[0] == "C":
                    classified += 1
                    counts[parts[2]] += 1
                else:
                    unclassified += 1
    except Exception as e:  # noqa: BLE001
        return {"parse_error": str(e), "file": path}
    total = classified + unclassified
    return {"total_reads": total, "classified": classified, "unclassified": unclassified,
            "classification_rate": round(classified / total * 100, 2) if total else 0.0,
            "unique_taxids": len(counts),
            "top_taxids": dict(sorted(counts.items(), key=lambda x: -x[1])[:20])}
