#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# wf_vera_entrypoint.sh
# Entrypoint for wf-vera Docker container, called by Pandora worker.
#
# Contract:
#   The executor passes paths via environment variables:
#     INPUT_DIR       – directory with paired FASTQ(.gz) files
#     OUTPUT_DIR      – directory for results
#     DBS_DIR         – pre-built databases directory (optional)
#     PARAMETERS_FILE – JSON file with pipeline params (optional)
#
#   Other environment variables (set by Pandora):
#     JOB_ID          – unique job identifier
#     THREADS         – CPU threads to use (default: 4)
#     SKIP_DB_BUILD   – if "true", expect databases already in DBS_DIR
#
#   Falls back to /input/, /output/, /dbs/ if env vars are not set.
#
#   Exit:
#     0  + $OUTPUT_DIR/results.json             → success
#     >0 + $OUTPUT_DIR/error.json (best effort) → failure
# =============================================================================

JOB_ID="${JOB_ID:-unknown}"
#THREADS="${THREADS:-16}"
THREADS="${THREADS:?THREADS not set (PIPELINE_CPUS in docker-compose.wf-vera.yml)}"
MAX_MEMORY_GB="${MAX_MEMORY_GB:?MAX_MEMORY_GB not set (PIPELINE_MEMORY_GB in docker-compose.wf-vera.yml)}"
SKIP_DB_BUILD="true"
#"${SKIP_DB_BUILD:-false}"
WORK_DIR="/root/work_${JOB_ID}"
NF_DIR="/root/wf-vera"

# Paths can be passed via env vars (for --volumes-from mode)
# or default to the standard mount points (for -v bind-mount mode)
INPUT_DIR="${INPUT_DIR:-/input}"
RESULTS_DIR="${OUTPUT_DIR:-/output}"
DBS_DIR_PATH="/db"
#"${DBS_DIR:-/db/}"

log() { echo "[wf-vera][$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

write_error() {
    local msg="$1"
    cat > "${RESULTS_DIR}/error.json" <<EJSON
{"success": false, "job_id": "${JOB_ID}", "error": "${msg}"}
EJSON
}

trap 'write_error "entrypoint crashed (line $LINENO)"' ERR

# ─────────────────────────────────────────────────────────────────────────────
# 0. Parse PARAMETERS JSON (if provided via file or env var)
# ─────────────────────────────────────────────────────────────────────────────
PARAMETERS_FILE="${PARAMETERS_FILE:-/root/parameters.json}"
if [[ -f "${PARAMETERS_FILE}" ]]; then
    PARAMS_JSON=$(cat "${PARAMETERS_FILE}")
    log "Read parameters from ${PARAMETERS_FILE}"
elif [[ -n "${PARAMETERS:-}" ]]; then
    PARAMS_JSON="${PARAMETERS}"
    log "Read parameters from PARAMETERS env var"
else
    PARAMS_JSON="{}"
    log "No parameters provided, using defaults"
fi
SPADES_MODE=$(echo "${PARAMS_JSON}" | python3 -c "import sys,json; p=json.load(sys.stdin); print(p.get('spades_mode','rnaviral'))" 2>/dev/null || echo "rnaviral")
CONTIG_LEN_FILTER=$(echo "${PARAMS_JSON}" | python3 -c "import sys,json; p=json.load(sys.stdin); print(p.get('contig_len_filter',200))" 2>/dev/null || echo "200")
DO_KRAKEN2=$(echo "${PARAMS_JSON}" | python3 -c "import sys,json; p=json.load(sys.stdin); print(str(p.get('do_kraken2',True)).lower())" 2>/dev/null || echo "true")
# keep_intermediates=true keeps the whole Nextflow output tree (BAMs, QC reports, MultiQC,
# pipeline_info ...) for debugging. By default only the final results listed in
# FINAL_RESULT_PATTERNS below leave the container, everything else is discarded with the work dir.
KEEP_INTERMEDIATES=$(echo "${PARAMS_JSON}" | python3 -c "import sys,json; p=json.load(sys.stdin); print(str(bool(p.get('keep_intermediates',False))).lower())" 2>/dev/null || echo "false")

HOST_INDEX=$(echo "${PARAMS_JSON}" | python3 -c "import sys,json; p=json.load(sys.stdin); print(p.get('host_index','') or '')" 2>/dev/null || echo "")
HOST_FASTA=$(echo "${PARAMS_JSON}" | python3 -c "import sys,json; p=json.load(sys.stdin); print(p.get('host_fasta','') or '')" 2>/dev/null || echo "")

# Host removal needs BOTH a prebuilt bowtie2 index directory and a host fasta,
# mirroring wf-vera's `if ( params.host_index && params.host_fasta )` gate.
# host_index is the directory holding the *.bt2 files (the align module globs
# it for *.rev.1.bt2); host_fasta is any fasta living in that directory.
if [[ -n "${HOST_INDEX}" || -n "${HOST_FASTA}" ]]; then
    if [[ "${HOST_INDEX}" != /host/* || "${HOST_FASTA}" != /host/* ]]; then
        log "WARNING: host_index/host_fasta must live under /host; skipping host removal"
        HOST_INDEX=""; HOST_FASTA=""
    elif ! compgen -G "${HOST_INDEX}/*.1.bt2" > /dev/null && ! compgen -G "${HOST_INDEX}/*.1.bt2l" > /dev/null; then
        log "WARNING: no bowtie2 index (*.1.bt2) in '${HOST_INDEX}'; skipping host removal"
        HOST_INDEX=""; HOST_FASTA=""
    elif [[ ! -f "${HOST_FASTA}" ]]; then
        log "WARNING: host fasta '${HOST_FASTA}' not found; skipping host removal"
        HOST_INDEX=""; HOST_FASTA=""
    else
        log "Host removal enabled: index dir ${HOST_INDEX}, fasta ${HOST_FASTA}"
    fi
fi

mkdir -p "${WORK_DIR}" "${RESULTS_DIR}"

# ─────────────────────────────────────────────────────────────────────────────
# 1. Discover input FASTQ files
# ─────────────────────────────────────────────────────────────────────────────
log "Scanning ${INPUT_DIR} for FASTQ files …"
shopt -s nullglob
FASTQ_R1=("${INPUT_DIR}"/*_R1*.fastq* "${INPUT_DIR}"/*_1.fastq* "${INPUT_DIR}"/*_R1*.fq*)
shopt -u nullglob

if [[ ${#FASTQ_R1[@]} -eq 0 ]]; then
    log "ERROR: No R1 FASTQ files found in ${INPUT_DIR}"
    log "Directory contents: $(ls -la "${INPUT_DIR}" 2>&1 || echo 'cannot list')"
    write_error "No R1 FASTQ files found in ${INPUT_DIR}"
    exit 1
fi

log "Found ${#FASTQ_R1[@]} R1 file(s)"

# ─────────────────────────────────────────────────────────────────────────────
# 2. Database setup
# ─────────────────────────────────────────────────────────────────────────────
log "${DBS_DIR_PATH}/kraken2/viral"
log "${DBS_DIR_PATH}/mmseqs/uniref90"
log "${DBS_DIR_PATH}/mmseqs/refseq_viral"

if [[ "${SKIP_DB_BUILD}" == "true" ]] && [[ -d "${DBS_DIR_PATH}/kraken2/viral" ]] && [[ -d "${DBS_DIR_PATH}/mmseqs/uniref90" ]] && [[ -d "${DBS_DIR_PATH}/mmseqs/refseq_viral" ]]; then
    log "Using pre-built databases from ${DBS_DIR_PATH}"
    KRAKEN2_DB="${DBS_DIR_PATH}/kraken2/viral"
    MMSEQS_PROT_DB="${DBS_DIR_PATH}/mmseqs/uniref90"
    MMSEQS_NUC_DB="${DBS_DIR_PATH}/mmseqs/refseq_viral"
else
    log "Building toy databases via create_toy_demo.sh …"
    DEMO_DIR="${WORK_DIR}/vera_demo"
    export THREADS
    bash /root/create_toy_demo.sh "${DEMO_DIR}"
    KRAKEN2_DB="${DEMO_DIR}/databases/kraken2_toydb"
    MMSEQS_PROT_DB="${DEMO_DIR}/databases/mmseqs_protein_toydb"
    MMSEQS_NUC_DB="${DEMO_DIR}/databases/mmseqs_nucleotide_toydb"
fi
MMSEQS_VIRAL_DB=""
if [[ -d "${DBS_DIR_PATH}/mmseqs/uniref90_viral" ]]; then
    MMSEQS_VIRAL_DB="${DBS_DIR_PATH}/mmseqs/uniref90_viral"
fi

# ─────────────────────────────────────────────────────────────────────────────
# 3. Build samplesheet from input files
# ─────────────────────────────────────────────────────────────────────────────
SAMPLESHEET="${WORK_DIR}/samplesheet.csv"
log "Generating samplesheet → ${SAMPLESHEET}"
echo "sample,run,short_reads_1,short_reads_2" > "${SAMPLESHEET}"

for r1 in "${FASTQ_R1[@]}"; do
    # Derive R2 path: _R1 → _R2,  _1. → _2.
    r2="${r1/_R1/_R2}"
    r2="${r2/_1.fastq/_2.fastq}"
    r2="${r2/_1.fq/_2.fq}"

    if [[ ! -f "${r2}" ]]; then
        log "WARNING: no R2 mate found for $(basename "${r1}"), skipping"
        continue
    fi

    # Sample name from filename (strip path + _R1* suffix)
    sname=$(basename "${r1}")
    sname="${sname%%_R1*}"
    sname="${sname%%_1.*}"

    echo "${sname},run1,${r1},${r2}" >> "${SAMPLESHEET}"
    log "  sample=${sname}  R1=$(basename "${r1}")  R2=$(basename "${r2}")"
done

SAMPLE_COUNT=$(tail -n +2 "${SAMPLESHEET}" | wc -l)
if [[ "${SAMPLE_COUNT}" -eq 0 ]]; then
    log "ERROR: No valid paired-end samples found"
    write_error "No valid paired-end samples found in ${INPUT_DIR}"
    exit 1
fi
log "Samplesheet contains ${SAMPLE_COUNT} sample(s)"

# ─────────────────────────────────────────────────────────────────────────────
# 4. Write Nextflow params file
# ─────────────────────────────────────────────────────────────────────────────
NF_OUTDIR="${WORK_DIR}/nf_results"
PARAMS_FILE="${WORK_DIR}/params.yml"

cat > "${PARAMS_FILE}" <<YAML
input: "${SAMPLESHEET}"
outdir: "${NF_OUTDIR}"

do_kraken2: ${DO_KRAKEN2}
kraken2_db: "${KRAKEN2_DB}"

mmseqs_easy_taxonomy_protein_db: "${MMSEQS_PROT_DB}"
mmseqs_easy_taxonomy_refseq_viral_db: "${MMSEQS_NUC_DB}"
mmseqs_viral_prescreen_db: "${MMSEQS_VIRAL_DB}"

host_index: "${HOST_INDEX}"
host_fasta: "${HOST_FASTA}"
contam_fasta: ""
max_cpus: ${THREADS}
max_memory_gb: ${MAX_MEMORY_GB}
max_memory: "${MAX_MEMORY_GB}.GB"
spades_mode: "${SPADES_MODE}"
contig_len_filter: ${CONTIG_LEN_FILTER}
min_orf_len: 30

save_mmseqs_results: true
save_mmseqs_protein_results: true
safe_sent_for_extension: true

# heavy intermediates (contig BAM, assembly graph, pre-screen hit table)
save_contig_alignments: ${KEEP_INTERMEDIATES}
save_assembly_extras: ${KEEP_INTERMEDIATES}
save_mmseqs_prescreen_results: ${KEEP_INTERMEDIATES}
YAML

# ─────────────────────────────────────────────────────────────────────────────
# 5. Source Java / Nextflow environment & run pipeline
# ─────────────────────────────────────────────────────────────────────────────
log "Launching Nextflow pipeline …"

# sdkman sets up JAVA_HOME — its init script uses unbound vars,
# so temporarily disable the 'u' (nounset) flag
set +u
source /root/.sdkman/bin/sdkman-init.sh
set -u

# All tools (kraken2, mmseqs2, fastp, spades, etc.) are already installed
# in this Docker container, so we use the "local" profile from nextflow.config.
# That profile disables Singularity/Docker/Conda and sets resource limits
# appropriate for running directly inside the container.

cd "${NF_DIR}"
set +e
nextflow run main.nf \
    -params-file "${PARAMS_FILE}" \
    -profile local \
    -work-dir "${WORK_DIR}/nf_work" \
    --max_cpus "${THREADS}" \
    --max_memory "${MAX_MEMORY_GB}.GB" \
    --split-memory-limit \
    2>&1 | tee "${WORK_DIR}/nextflow.log"
NF_EXIT=$?
set -e

# ─────────────────────────────────────────────────────────────────────────────
# 6. Collect & parse results
# ─────────────────────────────────────────────────────────────────────────────
log "Nextflow exited with code ${NF_EXIT}"

# Final results that leave the container (the worker archives and uploads ${RESULTS_DIR}
# as a whole). Paths are relative to ${NF_OUTDIR}; `*` also matches directory separators.
# Everything else Nextflow published (BAM, QC/MultiQC reports, pipeline_info, logs) is only
# read by parse_vera_results.py into results.json and then deleted together with the work dir.
FINAL_RESULT_PATTERNS=(
    # contigs: full assembly + the contigs classified as viral
    "./assembly/*.contigs.fa.gz"
    "./pivot/*_selected_for_extension.fa.gz"
    # taxonomy tree: Kraken-style reports of MMseqs2 (protein, nucleotide) and Kraken2
    "./taxonomy/*_report"
    "./taxonomy/kraken2/*.report.txt"
    # species / contig tables
    "./pivot/*_extended_table.tsv"
    "./taxonomy/*_lca.tsv"
    "./taxonomy/*_selected.tsv"
    "./taxonomy/*_filtered_taxa.tsv"
    "./taxonomy/mmseqs_nucleotide/*_tophit_aln"
)

collect_final_results() {
    local src="$1" dst="$2" pat
    local find_args=()
    for pat in "${FINAL_RESULT_PATTERNS[@]}"; do
        find_args+=( -o -path "${pat}" )
    done
    mkdir -p "${dst}"
    ( cd "${src}" && find . -type f \( "${find_args[@]:1}" \) -print0 \
        | xargs -0 -r cp --parents -t "${dst}" )
}

if [[ -d "${NF_OUTDIR}" ]]; then
    if [[ "${KEEP_INTERMEDIATES}" == "true" ]]; then
        log "keep_intermediates=true: copying the whole Nextflow output tree"
        cp -r "${NF_OUTDIR}" "${RESULTS_DIR}/nf_results" || true
    else
        collect_final_results "${NF_OUTDIR}" "${RESULTS_DIR}/nf_results" || true
    fi
    log "Results kept: $(find "${RESULTS_DIR}/nf_results" -type f 2>/dev/null | wc -l) file(s)," \
        "$(du -sh "${RESULTS_DIR}/nf_results" 2>/dev/null | cut -f1) (Nextflow published $(du -sh "${NF_OUTDIR}" | cut -f1))"
fi

# Copy Nextflow log
cp "${WORK_DIR}/nextflow.log" "${RESULTS_DIR}/nextflow.log" 2>/dev/null || true

# Run the Python result parser to produce structured JSON
python3 /root/parse_vera_results.py \
    --nf-outdir "${NF_OUTDIR}" \
    --job-id "${JOB_ID}" \
    --nf-exit-code "${NF_EXIT}" \
    --output "${RESULTS_DIR}/results.json"

log "Results written to ${RESULTS_DIR}/results.json"

# ─────────────────────────────────────────────────────────────────────────────
# 7. Cleanup working directory (keep results small)
# ─────────────────────────────────────────────────────────────────────────────
rm -rf "${WORK_DIR}/nf_work" 2>/dev/null || true

if [[ "${NF_EXIT}" -ne 0 ]]; then
    log "Pipeline finished with errors (exit ${NF_EXIT}), check nextflow.log"
    exit 1
fi

log "Done."
exit 0
