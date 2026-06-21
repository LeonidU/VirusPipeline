#!/usr/bin/env python3
"""
parse_vera_results.py

Parse wf-vera (Betty Core) Nextflow pipeline outputs into a structured
JSON document consumable by VirusPipeline.

Reads:
  - Kraken2 reports       (*.report / *_report)
  - Kraken2 LCA outputs   (*_lca.tsv)
  - MMseqs2 taxonomy TSVs (easytaxonomy results)
  - MultiQC data          (multiqc_data/)
  - SPAdes contigs        (*.fasta)
  - Pipeline info          (execution_report, trace)

Writes:
  - Structured JSON to --output path
"""

import argparse
import csv
import glob
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional


def find_files(base: str, patterns: List[str]) -> List[str]:
    """Recursively find files matching any of the glob patterns."""
    found = []
    for pat in patterns:
        found.extend(glob.glob(os.path.join(base, "**", pat), recursive=True))
    return sorted(set(found))

# ─────────────────────────────────────────────────────────────────────────────
# Samtools coverage parser (per-contig coverage of assembled contigs by reads)
# ─────────────────────────────────────────────────────────────────────────────
def parse_samtools_coverage(path: str) -> List[Dict[str, Any]]:
    """
    Parse a `samtools coverage` output file (published under align/).
    Header: #rname startpos endpos numreads covbases coverage meandepth meanbaseq meanmapq
    Returns one dict per contig.
    """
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
                rec = dict(zip(header, row))
                name = rec.get("rname", "")
                # SPAdes contig names encode length: NODE_1_length_6331_cov_8.47
                m = re.search(r"length_(\d+)", name)
                try:
                    fallback_len = int(rec.get("endpos", 0)) - int(rec.get("startpos", 1)) + 1
                except (TypeError, ValueError):
                    fallback_len = 0
                contigs.append({
                    "contig": name,
                    "length": int(m.group(1)) if m else fallback_len,
                    "numreads": int(float(rec.get("numreads", 0) or 0)),
                    "covbases": int(float(rec.get("covbases", 0) or 0)),
                    "coverage": float(rec.get("coverage", 0) or 0),    # breadth %
                    "meandepth": float(rec.get("meandepth", 0) or 0),  # depth ×
                    "meanbaseq": float(rec.get("meanbaseq", 0) or 0),
                    "meanmapq": float(rec.get("meanmapq", 0) or 0),
                })
    except Exception as e:
        return [{"parse_error": str(e), "file": path}]
    return contigs


# ─────────────────────────────────────────────────────────────────────────────
# Bowtie2 host-removal log parser
# ─────────────────────────────────────────────────────────────────────────────
def parse_bowtie2_log(path: str) -> Dict[str, Any]:
    """
    Parse a bowtie2 alignment-summary log from the host-removal step.
    Reads aligning to the host index ARE the host contamination that is
    discarded; the overall alignment rate is the host fraction.
    """
    try:
        with open(path) as fh:
            text = fh.read()
    except Exception as e:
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

    m = re.search(r"(\d+)\s+\([\d.]+%\)\s+aligned concordantly 0 times", text)
    if m:
        info["concordant_none"] = int(m.group(1))
    m = re.search(r"(\d+)\s+\([\d.]+%\)\s+aligned concordantly exactly 1 time", text)
    if m:
        info["concordant_unique"] = int(m.group(1))
    m = re.search(r"(\d+)\s+\([\d.]+%\)\s+aligned concordantly >1 times", text)
    if m:
        info["concordant_multi"] = int(m.group(1))

    return info



# ─────────────────────────────────────────────────────────────────────────────
# Kraken2 report parser
# ─────────────────────────────────────────────────────────────────────────────
def parse_kraken2_report(path: str) -> List[Dict[str, Any]]:
    """
    Parse a Kraken2 report file.
    Columns: pct_reads, num_clade, num_taxon, rank, taxid, name
    """
    entries = []
    try:
        with open(path) as fh:
            for line in fh:
                parts = line.rstrip("\n").split("\t")
                if len(parts) < 6:
                    continue
                pct = parts[0].strip()
                num_clade = parts[1].strip()
                num_taxon = parts[2].strip()
                rank = parts[3].strip()
                taxid = parts[4].strip()
                name = parts[5].strip()

                # Skip unclassified/root unless significant
                if rank in ("U", "R") and float(pct) < 1.0:
                    continue

                entries.append({
                    "percentage": float(pct),
                    "reads_clade": int(num_clade),
                    "reads_taxon": int(num_taxon),
                    "rank": rank,
                    "taxid": int(taxid) if taxid.isdigit() else taxid,
                    "name": name,
                })
    except Exception as e:
        entries.append({"parse_error": str(e), "file": path})
    return entries


def parse_kraken2_lca(path: str) -> Dict[str, Any]:
    """Parse Kraken2 LCA (per-read classification) for summary stats."""
    classified = 0
    unclassified = 0
    taxid_counts: Dict[str, int] = defaultdict(int)

    try:
        with open(path) as fh:
            for line in fh:
                parts = line.rstrip("\n").split("\t")
                if len(parts) < 3:
                    continue
                status = parts[0]  # C or U
                taxid = parts[2]
                if status == "C":
                    classified += 1
                    taxid_counts[taxid] += 1
                else:
                    unclassified += 1
    except Exception as e:
        return {"parse_error": str(e), "file": path}

    total = classified + unclassified
    return {
        "total_reads": total,
        "classified": classified,
        "unclassified": unclassified,
        "classification_rate": round(classified / total * 100, 2) if total else 0.0,
        "unique_taxids": len(taxid_counts),
        "top_taxids": dict(
            sorted(taxid_counts.items(), key=lambda x: -x[1])[:20]
        ),
    }


# ─────────────────────────────────────────────────────────────────────────────
# MMseqs2 easytaxonomy parser
# ─────────────────────────────────────────────────────────────────────────────
def parse_mmseqs_report(path: str) -> List[Dict[str, Any]]:
    """
    Parse MMseqs2 easytaxonomy _report file.
    Kraken-style format: pct, num_clade, num_taxon, rank, taxid, name
    """
    return parse_kraken2_report(path)  # same format


def parse_mmseqs_lca(path: str) -> List[Dict[str, Any]]:
    """
    Parse MMseqs2 LCA TSV (contig → taxid assignments).
    Columns vary; typically: query, taxid, rank, name
    """
    entries = []
    try:
        with open(path) as fh:
            reader = csv.reader(fh, delimiter="\t")
            for row in reader:
                if len(row) < 2:
                    continue
                entry = {"query": row[0], "taxid": row[1]}
                if len(row) > 2:
                    entry["rank"] = row[2]
                if len(row) > 3:
                    entry["name"] = row[3]
                entries.append(entry)
    except Exception as e:
        entries.append({"parse_error": str(e), "file": path})
    return entries


# ─────────────────────────────────────────────────────────────────────────────
# MultiQC summary parser
# ─────────────────────────────────────────────────────────────────────────────
def parse_multiqc_general_stats(path: str) -> List[Dict[str, Any]]:
    """Parse multiqc_general_stats.txt TSV."""
    entries = []
    try:
        with open(path) as fh:
            reader = csv.DictReader(fh, delimiter="\t")
            for row in reader:
                entries.append(dict(row))
    except Exception as e:
        entries.append({"parse_error": str(e), "file": path})
    return entries


# ─────────────────────────────────────────────────────────────────────────────
# Contig stats
# ─────────────────────────────────────────────────────────────────────────────
def contig_stats(fasta_path: str) -> Dict[str, Any]:
    """Basic assembly statistics from a FASTA file."""
    lengths = []
    try:
        with open(fasta_path) as fh:
            current_len = 0
            for line in fh:
                if line.startswith(">"):
                    if current_len > 0:
                        lengths.append(current_len)
                    current_len = 0
                else:
                    current_len += len(line.strip())
            if current_len > 0:
                lengths.append(current_len)
    except Exception:
        return {}

    if not lengths:
        return {}

    lengths.sort(reverse=True)
    total = sum(lengths)
    cumsum = 0
    n50 = 0
    for l in lengths:
        cumsum += l
        if cumsum >= total / 2:
            n50 = l
            break

    return {
        "num_contigs": len(lengths),
        "total_bases": total,
        "n50": n50,
        "longest": lengths[0],
        "shortest": lengths[-1],
        "mean_length": round(total / len(lengths), 1),
    }


# ─────────────────────────────────────────────────────────────────────────────
# Execution trace parser
# ─────────────────────────────────────────────────────────────────────────────
def parse_execution_trace(path: str) -> List[Dict[str, str]]:
    """Parse Nextflow execution_trace*.txt for per-process stats."""
    entries = []
    try:
        with open(path) as fh:
            reader = csv.DictReader(fh, delimiter="\t")
            for row in reader:
                entries.append(dict(row))
    except Exception:
        pass
    return entries


# ─────────────────────────────────────────────────────────────────────────────
# Virus consolidation: merge Kraken2 + MMseqs2 into a unified virus list
# ─────────────────────────────────────────────────────────────────────────────
def consolidate_viruses(
    kraken_reports: Dict[str, List[Dict]],
    mmseqs_nuc_reports: Dict[str, List[Dict]],
    mmseqs_prot_reports: Dict[str, List[Dict]],
) -> List[Dict[str, Any]]:
    """
    Merge virus detections from multiple tools into a single ranked list
    per sample.  Returns list of per-sample dicts.
    """
    per_sample: Dict[str, Dict[str, Dict]] = defaultdict(dict)

    def _add(sample: str, source: str, items: List[Dict]):
        for item in items:
            name = item.get("name", "").strip()
            if not name or item.get("rank") not in ("S", "S1", "S2", "G"):
                continue
            key = name.lower()
            if key not in per_sample[sample]:
                per_sample[sample][key] = {
                    "virus_name": name,
                    "taxid": item.get("taxid"),
                    "rank": item.get("rank"),
                    "sources": [],
                }
            per_sample[sample][key]["sources"].append({
                "tool": source,
                "percentage": item.get("percentage", 0),
                "reads_clade": item.get("reads_clade", 0),
            })

    for sample, items in kraken_reports.items():
        _add(sample, "kraken2", items)
    for sample, items in mmseqs_nuc_reports.items():
        _add(sample, "mmseqs2_nucleotide", items)
    for sample, items in mmseqs_prot_reports.items():
        _add(sample, "mmseqs2_protein", items)

    results = []
    for sample, viruses in per_sample.items():
        sample_viruses = []
        for v in viruses.values():
            # Compute a confidence score: max percentage across tools
            max_pct = max(
                (s["percentage"] for s in v["sources"]), default=0
            )
            v["confidence"] = round(max_pct, 2)
            v["num_tools_detected"] = len(set(s["tool"] for s in v["sources"]))
            sample_viruses.append(v)

        sample_viruses.sort(key=lambda x: -x["confidence"])
        results.append({"sample": sample, "viruses": sample_viruses})

    return results


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser(description="Parse wf-vera results")
    parser.add_argument("--nf-outdir", required=True, help="Nextflow output directory")
    parser.add_argument("--job-id", default="unknown")
    parser.add_argument("--nf-exit-code", type=int, default=0)
    parser.add_argument("--output", required=True, help="Output JSON path")
    args = parser.parse_args()

    nf_out = args.nf_outdir
    result: Dict[str, Any] = {
        "success": args.nf_exit_code == 0,
        "job_id": args.job_id,
        "pipeline": "wf-vera",
        "nextflow_exit_code": args.nf_exit_code,
    }

    if not os.path.isdir(nf_out):
        result["success"] = False
        result["error"] = f"Nextflow output directory not found: {nf_out}"
        with open(args.output, "w") as f:
            json.dump(result, f, indent=2)
        return

    # ── Kraken2 ──────────────────────────────────────────────────────────
    kraken_reports_raw: Dict[str, List] = {}
    kraken_lca_summaries: Dict[str, Dict] = {}

    for rpt in find_files(nf_out, ["*_report", "*_kraken2_report*", "*.kreport"]):
        sample = _extract_sample_name(rpt)
        kraken_reports_raw[sample] = parse_kraken2_report(rpt)

    for lca in find_files(nf_out, ["*_lca.tsv", "*_kraken2.tsv"]):
        sample = _extract_sample_name(lca)
        kraken_lca_summaries[sample] = parse_kraken2_lca(lca)

    result["kraken2"] = {
        "reports": kraken_reports_raw,
        "lca_summaries": kraken_lca_summaries,
    }

    # ── MMseqs2 nucleotide ───────────────────────────────────────────────
    mmseqs_nuc_reports: Dict[str, List] = {}
    for rpt in find_files(nf_out, ["*mmseqs*nucleotide*report*", "*refseq*report*"]):
        sample = _extract_sample_name(rpt)
        mmseqs_nuc_reports[sample] = parse_mmseqs_report(rpt)

    mmseqs_nuc_lca: Dict[str, List] = {}
    for lca in find_files(nf_out, ["*mmseqs*nucleotide*lca*", "*refseq*lca*"]):
        sample = _extract_sample_name(lca)
        mmseqs_nuc_lca[sample] = parse_mmseqs_lca(lca)

    result["mmseqs2_nucleotide"] = {
        "reports": mmseqs_nuc_reports,
        "lca": mmseqs_nuc_lca,
    }

    # ── MMseqs2 protein ──────────────────────────────────────────────────
    mmseqs_prot_reports: Dict[str, List] = {}
    for rpt in find_files(nf_out, ["*mmseqs*protein*report*"]):
        sample = _extract_sample_name(rpt)
        mmseqs_prot_reports[sample] = parse_mmseqs_report(rpt)

    mmseqs_prot_lca: Dict[str, List] = {}
    for lca in find_files(nf_out, ["*mmseqs*protein*lca*"]):
        sample = _extract_sample_name(lca)
        mmseqs_prot_lca[sample] = parse_mmseqs_lca(lca)

    result["mmseqs2_protein"] = {
        "reports": mmseqs_prot_reports,
        "lca": mmseqs_prot_lca,
    }

    # ── Consolidated virus list ──────────────────────────────────────────
    result["viruses"] = consolidate_viruses(
        kraken_reports_raw, mmseqs_nuc_reports, mmseqs_prot_reports
    )

    # ── Assembly stats ───────────────────────────────────────────────────
    assembly_stats: Dict[str, Dict] = {}
    for fa in find_files(nf_out, ["*contigs*.fasta", "*scaffolds*.fasta"]):
        sample = _extract_sample_name(fa)
        assembly_stats[sample] = contig_stats(fa)
    result["assembly"] = assembly_stats
    # ── Contig coverage (samtools coverage under align/) ─────────────────
    coverage: Dict[str, List[Dict]] = {}
    for cov in find_files(nf_out, ["*.txt"]):
        # align/ only holds samtools-coverage txt; ignore txt elsewhere
        if os.path.basename(os.path.dirname(cov)).lower() != "align":
            continue
        coverage[Path(cov).stem] = parse_samtools_coverage(cov)
    result["coverage"] = coverage

    # ── Host-genome removal (bowtie2 logs) ───────────────────────────────
    host_removal: Dict[str, Dict] = {}
    for log in find_files(nf_out, ["*removal_host*.log"]):
        base = os.path.basename(log)
        sample = re.sub(r"_run\d+_removal_host\.bowtie2\.log$", "", base)
        sample = re.sub(r"_removal_host.*$", "", sample)
        host_removal[sample] = parse_bowtie2_log(log)
    result["host_removal"] = host_removal
    # ── MultiQC ──────────────────────────────────────────────────────────
    mqc_files = find_files(nf_out, ["multiqc_general_stats.txt"])
    if mqc_files:
        result["multiqc"] = parse_multiqc_general_stats(mqc_files[0])

    # ── Execution trace ──────────────────────────────────────────────────
    trace_files = find_files(nf_out, ["execution_trace*.txt"])
    if trace_files:
        result["execution_trace"] = parse_execution_trace(trace_files[0])

    # ── Pipeline info files list ─────────────────────────────────────────
    info_dir = os.path.join(nf_out, "pipeline_info")
    if os.path.isdir(info_dir):
        result["pipeline_info_files"] = os.listdir(info_dir)

    # ── Summary ──────────────────────────────────────────────────────────
    all_samples = sorted(
        set(
            list(kraken_reports_raw.keys())
            + list(mmseqs_nuc_reports.keys())
            + list(mmseqs_prot_reports.keys())
        )
    )
    result["summary"] = {
        "samples_processed": len(all_samples),
        "sample_names": all_samples,
        "tools_run": [],
    }
    if kraken_reports_raw:
        result["summary"]["tools_run"].append("kraken2")
    if mmseqs_nuc_reports:
        result["summary"]["tools_run"].append("mmseqs2_nucleotide")
    if mmseqs_prot_reports:
        result["summary"]["tools_run"].append("mmseqs2_protein")
    if assembly_stats:
        result["summary"]["tools_run"].append("spades_assembly")

    # Write output
    with open(args.output, "w") as f:
        json.dump(result, f, indent=2, default=str)

    print(f"[parse_vera_results] Wrote {args.output}  "
          f"({len(all_samples)} samples, success={result['success']})")


def _extract_sample_name(filepath: str) -> str:
    """
    Best-effort extraction of sample name from a result file path.
    e.g. .../kraken2/demo_sample_1/demo_sample_1_report → demo_sample_1
    """
    parts = Path(filepath).parts
    basename = Path(filepath).stem

    # Try parent directory name if it looks like a sample
    for part in reversed(parts[:-1]):
        if re.match(r"^(?:demo_)?sample", part, re.IGNORECASE):
            return part
        if part in ("kraken2", "mmseqs", "multiqc", "pipeline_info",
                     "fastp", "fastqc", "spades", "assembly"):
            continue
        # If the directory name is not a known tool, it might be the sample
        if not part.startswith(".") and part != "nf_results":
            return part

    # Fallback: strip known suffixes from basename
    name = basename
    for suffix in ("_report", "_lca", "_kraken2", "_mmseqs",
                   "_contigs", "_scaffolds", ".tsv", ".txt"):
        name = name.replace(suffix, "")
    return name


if __name__ == "__main__":
    main()
