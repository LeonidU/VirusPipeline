#!/usr/bin/env python3
"""
parse_vera_results.py — consolidate wf-vera outputs into results.json.

Called by wf_vera_entrypoint.sh at the end of a run:
    python3 parse_vera_results.py --nf-outdir <nextflow results> --job-id <id>
                                  --nf-exit-code <code> --output results.json

All file discovery and parsing lives in vera_parse.py (same directory in the
image; a verbatim copy is used by the platform backend to re-read archives of
finished jobs). This script only adds the run header and writes the file.
"""

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vera_parse import parse_results_tree  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Parse wf-vera results")
    parser.add_argument("--nf-outdir", required=True, help="Nextflow output directory")
    parser.add_argument("--job-id", default="unknown")
    parser.add_argument("--nf-exit-code", type=int, default=0)
    parser.add_argument("--output", required=True, help="Output JSON path")
    args = parser.parse_args()

    result = {
        "success": args.nf_exit_code == 0,
        "job_id": args.job_id,
        "pipeline": "wf-vera",
        "nextflow_exit_code": args.nf_exit_code,
    }

    if not os.path.isdir(args.nf_outdir):
        result["success"] = False
        result["error"] = f"Nextflow output directory not found: {args.nf_outdir}"
    else:
        result.update(parse_results_tree(args.nf_outdir))

    with open(args.output, "w") as f:
        json.dump(result, f, indent=2, default=str)

    summary = result.get("summary", {})
    print(f"[parse_vera_results] Wrote {args.output}  "
          f"({summary.get('samples_processed', 0)} samples, tools={summary.get('tools_run', [])}, "
          f"success={result['success']})")


if __name__ == "__main__":
    main()
