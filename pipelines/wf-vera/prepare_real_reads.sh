#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# prepare_real_reads.sh
# Generate a samplesheet CSV from real FASTQ files in a given directory.
# Optionally subsample reads with seqkit to keep the demo fast.
#
# Usage:
#   bash prepare_real_reads.sh [INPUT_DIR] [DEMO_DIR] [SUBSAMPLE_COUNT]
#
#   INPUT_DIR       — folder with .fastq.gz files (default: /input_reads)
#   DEMO_DIR        — vera_demo directory (default: ./vera_demo)
#   SUBSAMPLE_COUNT — number of read pairs to keep; 0 = no subsampling
#                     (default: 50000, enough for SPAdes + fast runtime)
# =============================================================================

INPUT_DIR="${1:-/input_reads}"
DEMO_DIR="${2:-./vera_demo}"
SUBSAMPLE="${3:-50000}"

READS_DIR="${DEMO_DIR}/reads"
SHEET_DIR="${DEMO_DIR}/samplesheet"
mkdir -p "${READS_DIR}" "${SHEET_DIR}"

SAMPLESHEET="${SHEET_DIR}/input.csv"
echo "sample,run,short_reads_1,short_reads_2" > "${SAMPLESHEET}"

echo "==> Scanning ${INPUT_DIR} for FASTQ files …"

# ── Strategy: auto-detect paired files ──────────────────────────────────────
# Looks for common paired-end naming: _1/_2, _R1/_R2, .1/.2
# Groups by sample prefix.

declare -A R1_FILES
declare -A R2_FILES

for fq in "${INPUT_DIR}"/*.fastq.gz "${INPUT_DIR}"/*.fq.gz; do
    [[ -f "$fq" ]] || continue
    base=$(basename "$fq")

    # Try to identify R1/R2
    if [[ "$base" =~ ^(.+)[_.]R?1([_.].*)?\.f(ast)?q\.gz$ ]] || \
       [[ "$base" =~ ^(.+)_1\.f(ast)?q\.gz$ ]]; then
        # Extract sample name (strip _R1, _1, .R1, .1 suffix)
        sample=$(echo "$base" | sed -E 's/[_.]R?1([_.].*)?\.f(ast)?q\.gz$//')
        R1_FILES["$sample"]="$fq"
    elif [[ "$base" =~ ^(.+)[_.]R?2([_.].*)?\.f(ast)?q\.gz$ ]] || \
         [[ "$base" =~ ^(.+)_2\.f(ast)?q\.gz$ ]]; then
        sample=$(echo "$base" | sed -E 's/[_.]R?2([_.].*)?\.f(ast)?q\.gz$//')
        R2_FILES["$sample"]="$fq"
    else
        echo "  WARN: could not classify ${base} as R1 or R2, skipping."
    fi
done

# ── Process each sample ─────────────────────────────────────────────────────

SAMPLE_COUNT=0

for sample in $(echo "${!R1_FILES[@]}" | tr ' ' '\n' | sort); do
    r1="${R1_FILES[$sample]}"
    r2="${R2_FILES[$sample]:-}"

    if [[ -z "$r2" ]]; then
        echo "  WARN: no R2 found for sample '${sample}', skipping (PE required)."
        continue
    fi

    echo "  Found pair: ${sample}"
    echo "    R1: $(basename ${r1})"
    echo "    R2: $(basename ${r2})"

    if [[ "$SUBSAMPLE" -gt 0 ]]; then
        echo "    Subsampling to ${SUBSAMPLE} read pairs …"
        OUT_R1="${READS_DIR}/${sample}_R1.fastq.gz"
        OUT_R2="${READS_DIR}/${sample}_R2.fastq.gz"

        seqkit head -n "${SUBSAMPLE}" "$r1" -o "${OUT_R1}"
        seqkit head -n "${SUBSAMPLE}" "$r2" -o "${OUT_R2}"

        r1="${OUT_R1}"
        r2="${OUT_R2}"
    fi

    # Use absolute paths in samplesheet
    r1_abs="$(cd "$(dirname "${r1}")" && pwd)/$(basename "${r1}")"
    r2_abs="$(cd "$(dirname "${r2}")" && pwd)/$(basename "${r2}")"

    echo "${sample},run1,${r1_abs},${r2_abs}" >> "${SAMPLESHEET}"
    SAMPLE_COUNT=$((SAMPLE_COUNT + 1))
done

echo ""
echo "==> Samplesheet written: ${SAMPLESHEET}"
echo "    ${SAMPLE_COUNT} sample(s) found."
cat "${SAMPLESHEET}"
echo ""
echo "==> Now run:"
echo "    nextflow run wf-vera/main.nf -profile local"
echo "    (make sure input param in nextflow.config points to: ${SAMPLESHEET})"
