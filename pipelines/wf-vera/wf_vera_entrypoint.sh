#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# wf_vera_entrypoint.sh
# Entrypoint for the wf-vera Docker container, called by the Pandora worker.
#
# Contract:
#   The executor passes paths via environment variables:
#     INPUT_DIR       – directory with FASTQ(.gz) files: paired R1/R2 or single-end,
#                       also unpacked archives (files may sit in sub-directories)
#     OUTPUT_DIR      – directory for results
#     PARAMETERS_FILE – JSON file with pipeline params (optional)
#
#   Other environment variables (set by Pandora):
#     JOB_ID          – unique job identifier
#     THREADS         – CPU threads to use (PIPELINE_CPUS in docker-compose.wf-vera.yml)
#     MAX_MEMORY_GB   – memory cap (PIPELINE_MEMORY_GB in docker-compose.wf-vera.yml)
#
#   Overridable for testing: WORK_DIR, NF_DIR, DBS_DIR_PATH, RESULT_PARSER.
#
#   Parameters JSON keys (all optional):
#     spades_mode, contig_len_filter, do_kraken2, keep_intermediates,
#     host_index, host_fasta
#     run_variant_calling   true|false     SNP/indel calling against reference genomes
#     variant_caller        lofreq|ivar
#     variant_ref_source    mmseqs|fasta|fasta_all
#     variant_ref_fasta     path under /db (needed for fasta / fasta_all)
#     variant_min_af, variant_min_depth, variant_consensus_af
#                                          thresholds; wf-vera defaults if absent
#
#   Exit:
#     0  + $OUTPUT_DIR/results.json             → success
#     >0 + $OUTPUT_DIR/error.json (best effort) → failure
# =============================================================================

JOB_ID="${JOB_ID:-unknown}"
THREADS="${THREADS:?THREADS not set (PIPELINE_CPUS in docker-compose.wf-vera.yml)}"
MAX_MEMORY_GB="${MAX_MEMORY_GB:?MAX_MEMORY_GB not set (PIPELINE_MEMORY_GB in docker-compose.wf-vera.yml)}"
SKIP_DB_BUILD="true"
WORK_DIR="${WORK_DIR:-/root/work_${JOB_ID}}"
NF_DIR="${NF_DIR:-/root/wf-vera}"
RESULT_PARSER="${RESULT_PARSER:-/root/parse_vera_results.py}"

# Paths can be passed via env vars (for --volumes-from mode)
# or default to the standard mount points (for -v bind-mount mode)
INPUT_DIR="${INPUT_DIR:-/input}"
RESULTS_DIR="${OUTPUT_DIR:-/output}"
DBS_DIR_PATH="${DBS_DIR_PATH:-/db}"

# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────
log() { echo "[wf-vera][$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

write_error() {
    # json.dumps: the message may contain quotes or backslashes
    python3 -c 'import json, sys; print(json.dumps({"success": False, "job_id": sys.argv[1], "error": sys.argv[2]}))' \
        "${JOB_ID}" "$1" > "${RESULTS_DIR}/error.json" 2>/dev/null || true
}

fail() {
    log "ERROR: $*"
    write_error "$*"
    exit 1
}

trap 'write_error "entrypoint crashed (line $LINENO)"' ERR

# param KEY DEFAULT – value of KEY from PARAMS_JSON; DEFAULT if absent, null or "".
# Booleans come out as true/false, everything else as its string form.
param() {
    python3 - "$1" "$2" <<'PY' 2>/dev/null || printf '%s\n' "$2"
import json, os, sys
key, default = sys.argv[1], sys.argv[2]
try:
    p = json.loads(os.environ.get("PARAMS_JSON") or "{}")
except ValueError:
    p = {}
v = p.get(key) if isinstance(p, dict) else None
if v is None or v == "":
    print(default)
elif isinstance(v, bool):
    print("true" if v else "false")
else:
    print(v)
PY
}

# param_bool KEY DEFAULT – true/false; accepts true/false, 1/0, yes/no, on/off
# (the JSON string "false" must not turn into true)
param_bool() {
    local v
    v=$(param "$1" "$2")
    case "${v,,}" in
        true|1|yes|on)   echo "true" ;;
        false|0|no|off)  echo "false" ;;
        *) log "WARNING: '$1'='${v}' is not a boolean, using $2" >&2; echo "$2" ;;
    esac
}

# param_choice KEY DEFAULT ALLOWED... – lower-cased value, DEFAULT if not allowed
param_choice() {
    local key="$1" def="$2" v a
    shift 2
    v=$(param "${key}" "${def}")
    v="${v,,}"
    for a in "$@"; do
        [[ "${v}" == "${a}" ]] && { echo "${v}"; return; }
    done
    log "WARNING: '${key}'='${v}' is not one of: $*; using ${def}" >&2
    echo "${def}"
}

# param_num KEY MIN MAX – number in [MIN, MAX], or empty (= keep the wf-vera default)
param_num() {
    local key="$1" lo="$2" hi="$3" v
    v=$(param "${key}" "")
    [[ -z "${v}" ]] && return 0
    if python3 -c 'import sys; x = float(sys.argv[1]); sys.exit(0 if float(sys.argv[2]) <= x <= float(sys.argv[3]) else 1)' \
            "${v}" "${lo}" "${hi}" 2>/dev/null; then
        echo "${v}"
    else
        log "WARNING: '${key}'='${v}' is not a number in [${lo}, ${hi}]; using the wf-vera default" >&2
    fi
}

# ─────────────────────────────────────────────────────────────────────────────
# 0. Parameters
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
export PARAMS_JSON

SPADES_MODE=$(param spades_mode rnaviral)
CONTIG_LEN_FILTER=$(param contig_len_filter 200)
DO_KRAKEN2=$(param_bool do_kraken2 true)
# keep_intermediates=true keeps the whole Nextflow output tree (BAMs, QC reports, MultiQC,
# pipeline_info ...) for debugging. By default only the final results listed in
# FINAL_RESULT_PATTERNS below leave the container, everything else is discarded with the work dir.
KEEP_INTERMEDIATES=$(param_bool keep_intermediates false)

# ── Host removal ──────────────────────────────────────────────────────────────
# Needs BOTH a prebuilt bowtie2 index directory and a host fasta, mirroring wf-vera's
# `if ( params.host_index && params.host_fasta )` gate. host_index is the directory
# holding the *.bt2 files (the align module globs it for *.rev.1.bt2); host_fasta is
# any fasta living in that directory.
HOST_INDEX=$(param host_index "")
HOST_FASTA=$(param host_fasta "")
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

# ── Variant calling (SNP / indel) ─────────────────────────────────────────────
# Reads are mapped to reference genomes chosen per sample (best nucleotide hits of
# the viral contigs, or a FASTA panel) and called with LoFreq or iVar; the results
# (per-reference summary, all calls, compact JSON for the LLM report) go to
# variants/<sample>/.
RUN_VARIANT_CALLING=$(param_bool run_variant_calling true)
VARIANT_CALLER=$(param_choice variant_caller lofreq lofreq ivar)
VARIANT_REF_SOURCE=$(param_choice variant_ref_source mmseqs mmseqs fasta fasta_all)
VARIANT_REF_FASTA=$(param variant_ref_fasta "")
VARIANT_MIN_AF=$(param_num variant_min_af 0.001 0.5)
VARIANT_MIN_DEPTH=$(param_num variant_min_depth 1 100000)
VARIANT_CONSENSUS_AF=$(param_num variant_consensus_af 0.5 1)

# A reference FASTA is only accepted from the read-only database mount
if [[ "${VARIANT_REF_SOURCE}" != "mmseqs" ]]; then
    if [[ -z "${VARIANT_REF_FASTA}" ]]; then
        log "WARNING: variant_ref_source=${VARIANT_REF_SOURCE} needs variant_ref_fasta; using mmseqs"
        VARIANT_REF_SOURCE="mmseqs"
    elif [[ "${VARIANT_REF_FASTA}" != "${DBS_DIR_PATH}"/* || "${VARIANT_REF_FASTA}" == *..* ]]; then
        log "WARNING: variant_ref_fasta must live under ${DBS_DIR_PATH}; using mmseqs"
        VARIANT_REF_SOURCE="mmseqs"
    elif [[ ! -s "${VARIANT_REF_FASTA}" ]]; then
        log "WARNING: variant_ref_fasta '${VARIANT_REF_FASTA}' not found or empty; using mmseqs"
        VARIANT_REF_SOURCE="mmseqs"
    fi
fi
[[ "${VARIANT_REF_SOURCE}" == "mmseqs" ]] && VARIANT_REF_FASTA=""

# The tools must exist in this image: fall back to the other caller rather than let
# Nextflow fail at the very end of a long run.
check_variant_tools() {
    local t other
    for t in samtools bowtie2 bowtie2-build; do
        if ! command -v "${t}" > /dev/null; then
            log "WARNING: '${t}' not found in the image; variant calling disabled"
            RUN_VARIANT_CALLING="false"
            return 0
        fi
    done
    command -v "${VARIANT_CALLER}" > /dev/null && return 0
    other=$([[ "${VARIANT_CALLER}" == "lofreq" ]] && echo ivar || echo lofreq)
    if command -v "${other}" > /dev/null; then
        log "WARNING: ${VARIANT_CALLER} not found in the image; using ${other}"
        VARIANT_CALLER="${other}"
    else
        log "WARNING: neither lofreq nor ivar found in the image; variant calling disabled"
        RUN_VARIANT_CALLING="false"
    fi
}
if [[ "${RUN_VARIANT_CALLING}" == "true" ]]; then
    check_variant_tools
fi

mkdir -p "${WORK_DIR}" "${RESULTS_DIR}"

# ─────────────────────────────────────────────────────────────────────────────
# 1. Input FASTQ → samplesheet
# ─────────────────────────────────────────────────────────────────────────────
# Paired mates: <name>{_,.}[R]1[_001].{fastq,fq}[.gz] + the same name with 2, in the same
# directory. Every FASTQ without a mate is single-end. Archives unpacked by the worker may
# keep their own folder, so sub-directories are searched too.
#
# Each file is linked into ${READS_DIR} under a sanitised, unique sample name: the
# samplesheet is CSV, so commas, spaces and other odd characters in uploaded names
# must not reach it.
READS_DIR="${WORK_DIR}/reads"
SAMPLESHEET="${WORK_DIR}/samplesheet.csv"
R1_RE='^(.+)([._][Rr]?)1(([._][0-9]+)?\.(fastq|fq)(\.gz)?)$'
FQ_RE='^(.+)\.(fastq|fq)(\.gz)?$'
READ_LAYOUT=""
SAMPLE_COUNT=0
declare -A SAMPLE_SEEN=()

# sample_name RAW – unique sample id safe for CSV and Nextflow, sets SAMPLE
sample_name() {
    local s="$1" cand n=2
    s="${s//[^A-Za-z0-9._-]/_}"
    while [[ "${s}" == [._-]* ]]; do s="${s:1}"; done
    [[ -n "${s}" ]] || s="sample"
    cand="${s}"
    while [[ -n "${SAMPLE_SEEN[${cand}]:-}" ]]; do
        cand="${s}_${n}"; n=$((n + 1))
    done
    SAMPLE_SEEN["${cand}"]=1
    SAMPLE="${cand}"
}

# stage_read FILE LINK_STEM – symlink FILE as LINK_STEM.fastq[.gz], prints the link path
# (the .gz suffix is kept: FASTP / Kraken2 detect compression by extension)
stage_read() {
    local ext=".fastq"
    [[ "$1" == *.gz || "$1" == *.GZ ]] && ext=".fastq.gz"
    ln -s "$(readlink -f "$1")" "${READS_DIR}/$2${ext}"
    echo "${READS_DIR}/$2${ext}"
}

discover_fastq() {
    find -L "${INPUT_DIR}" -maxdepth 4 -type f \
        \( -iname '*.fastq' -o -iname '*.fastq.gz' -o -iname '*.fq' -o -iname '*.fq.gz' \) \
        ! -path '*/__MACOSX/*' ! -name '.*' -size +0 -print0 | sort -z
}

build_samplesheet() {
    local f b d mate r1 r2 i
    local -a all=() pe_r1=() pe_r2=() se=()
    local -A used=()

    log "Scanning ${INPUT_DIR} for FASTQ files …"
    mapfile -d '' all < <(discover_fastq)
    if [[ ${#all[@]} -eq 0 ]]; then
        log "Directory contents: $(find "${INPUT_DIR}" -maxdepth 3 2>&1 | head -50 | tr '\n' ' ')"
        fail "No FASTQ files found in ${INPUT_DIR}"
    fi
    log "Found ${#all[@]} FASTQ file(s)"

    for f in "${all[@]}"; do
        b=$(basename "${f}"); d=$(dirname "${f}")
        [[ "${b}" =~ ${R1_RE} ]] || continue
        mate="${d}/${BASH_REMATCH[1]}${BASH_REMATCH[2]}2${BASH_REMATCH[3]}"
        if [[ -f "${mate}" && -z "${used[${mate}]:-}" ]]; then
            pe_r1+=("${f}"); pe_r2+=("${mate}")
            used["${f}"]=1; used["${mate}"]=1
        fi
    done
    for f in "${all[@]}"; do
        [[ -n "${used[${f}]:-}" ]] || se+=("${f}")
    done

    rm -rf "${READS_DIR}"
    mkdir -p "${READS_DIR}"

    # wf-vera's INPUT_CHECK takes either a paired (4 columns) or a single-end
    # (3 columns) samplesheet, not a mix of both
    if [[ ${#pe_r1[@]} -gt 0 ]]; then
        READ_LAYOUT="paired"
        echo "sample,run,short_reads_1,short_reads_2" > "${SAMPLESHEET}"
        for i in "${!pe_r1[@]}"; do
            [[ "$(basename "${pe_r1[$i]}")" =~ ${R1_RE} ]]
            sample_name "${BASH_REMATCH[1]}"
            r1=$(stage_read "${pe_r1[$i]}" "${SAMPLE}_R1")
            r2=$(stage_read "${pe_r2[$i]}" "${SAMPLE}_R2")
            echo "${SAMPLE},run1,${r1},${r2}" >> "${SAMPLESHEET}"
            log "  sample=${SAMPLE} (paired)  R1=$(basename "${pe_r1[$i]}")  R2=$(basename "${pe_r2[$i]}")"
        done
        for f in "${se[@]}"; do
            log "WARNING: $(basename "${f}") has no mate and the job is paired-end; skipping it"
        done
    else
        READ_LAYOUT="single"
        echo "sample,run,short_reads_1" > "${SAMPLESHEET}"
        for f in "${se[@]}"; do
            b=$(basename "${f}")
            # a lone *_R1 file is still single-end; drop the read suffix from its name
            if [[ "${b}" =~ ${R1_RE} ]]; then
                sample_name "${BASH_REMATCH[1]}"
            elif [[ "${b}" =~ ${FQ_RE} ]]; then
                sample_name "${BASH_REMATCH[1]}"
            else
                sample_name "${b}"
            fi
            r1=$(stage_read "${f}" "${SAMPLE}")
            echo "${SAMPLE},run1,${r1}" >> "${SAMPLESHEET}"
            log "  sample=${SAMPLE} (single-end)  ${b}"
        done
    fi

    SAMPLE_COUNT=$(tail -n +2 "${SAMPLESHEET}" | wc -l)
    [[ "${SAMPLE_COUNT}" -gt 0 ]] || fail "No usable FASTQ samples found in ${INPUT_DIR}"
    log "Samplesheet ${SAMPLESHEET}: ${SAMPLE_COUNT} ${READ_LAYOUT} sample(s)"
}

build_samplesheet

# ─────────────────────────────────────────────────────────────────────────────
# 2. Databases
# ─────────────────────────────────────────────────────────────────────────────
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

# With references taken from the MMseqs2 nucleotide DB the sequences are extracted via
# its .lookup and header DB; without them the variant step would fail late in the run.
if [[ "${RUN_VARIANT_CALLING}" == "true" && "${VARIANT_REF_SOURCE}" == "mmseqs" ]]; then
    if ! compgen -G "${MMSEQS_NUC_DB}/*.lookup" > /dev/null || ! compgen -G "${MMSEQS_NUC_DB}/*_h.dbtype" > /dev/null; then
        log "WARNING: ${MMSEQS_NUC_DB} has no .lookup / header DB; reference genomes cannot be" \
            "extracted from it, variant calling disabled"
        RUN_VARIANT_CALLING="false"
    fi
fi

if [[ "${RUN_VARIANT_CALLING}" == "true" ]]; then
    log "Variant calling: caller=${VARIANT_CALLER}" \
        "references=${VARIANT_REF_SOURCE}${VARIANT_REF_FASTA:+ (${VARIANT_REF_FASTA})}" \
        "min_af=${VARIANT_MIN_AF:-default} min_depth=${VARIANT_MIN_DEPTH:-default}" \
        "consensus_af=${VARIANT_CONSENSUS_AF:-default}"
else
    log "Variant calling disabled"
fi

# ─────────────────────────────────────────────────────────────────────────────
# 3. Nextflow params file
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

# variant calling (thresholds not listed here keep the wf-vera defaults)
run_variant_calling: ${RUN_VARIANT_CALLING}
variant_caller: "${VARIANT_CALLER}"
variant_ref_source: "${VARIANT_REF_SOURCE}"
variant_ref_fasta: "${VARIANT_REF_FASTA}"

# heavy intermediates (contig BAM, assembly graph, pre-screen hit table, variant BAMs)
save_contig_alignments: ${KEEP_INTERMEDIATES}
save_assembly_extras: ${KEEP_INTERMEDIATES}
save_mmseqs_prescreen_results: ${KEEP_INTERMEDIATES}
save_variant_bams: ${KEEP_INTERMEDIATES}
YAML

if [[ -n "${VARIANT_MIN_AF}" ]]; then
    echo "variant_min_af: ${VARIANT_MIN_AF}" >> "${PARAMS_FILE}"
fi
if [[ -n "${VARIANT_MIN_DEPTH}" ]]; then
    echo "variant_min_depth: ${VARIANT_MIN_DEPTH%.*}" >> "${PARAMS_FILE}"
fi
if [[ -n "${VARIANT_CONSENSUS_AF}" ]]; then
    echo "variant_consensus_af: ${VARIANT_CONSENSUS_AF}" >> "${PARAMS_FILE}"
fi

log "Nextflow params:"
sed 's/^/    /' "${PARAMS_FILE}"

# ─────────────────────────────────────────────────────────────────────────────
# 4. Run Nextflow
# ─────────────────────────────────────────────────────────────────────────────
log "Launching Nextflow pipeline …"

# sdkman sets up JAVA_HOME — its init script uses unbound vars,
# so temporarily disable the 'u' (nounset) flag
if [[ -f /root/.sdkman/bin/sdkman-init.sh ]]; then
    set +u
    # shellcheck disable=SC1091
    source /root/.sdkman/bin/sdkman-init.sh
    set -u
fi

# All tools are installed in this image, so the "local" profile of nextflow.config is used:
# no Singularity/Docker/Conda, resource limits from --max_cpus / --max_memory.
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
# exit code of nextflow, not of tee
NF_EXIT=${PIPESTATUS[0]}
set -e

# ─────────────────────────────────────────────────────────────────────────────
# 5. Collect & parse results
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
    # variants vs reference genomes: per-reference summary, all calls with filter status,
    # the compact JSON for the LLM report, the chosen references and the raw caller output
    "./variants/*_variant_summary.tsv"
    "./variants/*_variants.tsv"
    "./variants/*_variants.json"
    "./variants/*_references.tsv"
    "./variants/*.lofreq.vcf"
    "./variants/*.ivar.tsv"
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
    if [[ "${RUN_VARIANT_CALLING}" == "true" ]]; then
        log "Variant summaries: $(find "${NF_OUTDIR}/variants" -name '*_variant_summary.tsv' 2>/dev/null | wc -l)" \
            "of ${SAMPLE_COUNT} sample(s) (samples without matching references are skipped)"
    fi
fi

cp "${WORK_DIR}/nextflow.log" "${RESULTS_DIR}/nextflow.log" 2>/dev/null || true

# Structured JSON for the backend
python3 "${RESULT_PARSER}" \
    --nf-outdir "${NF_OUTDIR}" \
    --job-id "${JOB_ID}" \
    --nf-exit-code "${NF_EXIT}" \
    --output "${RESULTS_DIR}/results.json"

log "Results written to ${RESULTS_DIR}/results.json"

# ─────────────────────────────────────────────────────────────────────────────
# 6. Cleanup working directory (keep results small)
# ─────────────────────────────────────────────────────────────────────────────
rm -rf "${WORK_DIR}/nf_work" 2>/dev/null || true

if [[ "${NF_EXIT}" -ne 0 ]]; then
    log "Pipeline finished with errors (exit ${NF_EXIT}), check nextflow.log"
    exit 1
fi

log "Done."
exit 0
