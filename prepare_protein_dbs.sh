#!/usr/bin/env bash
# One-off preparation of the MMseqs2 protein databases for wf-vera:
#   1) viral-only subset of the protein DB (for the pre-screen) + its index
#   2) precomputed k-mer index of the full protein DB (so jobs stop rebuilding it)
#
# Run it INSIDE the wf-vera image, with the DB folder mounted read-write at the SAME
# path the pipeline sees (/db). filtertaxseqdb writes absolute symlinks, and the index
# must be written by the same mmseqs binary that will read it.
#
#   cd <VirusPipeline checkout>
#   docker run --rm -v "$(pwd)/db:/db" -v "$(pwd)/prepare_protein_dbs.sh:/prep.sh:ro" \
#       -e SPLIT_MEM=40G -e THREADS=16 wf-vera:latest bash /prep.sh
#
# Environment:
#   SPLIT_MEM   (required) memory per index split, e.g. 40G. MUST be <= PIPELINE_MEMORY_GB:
#               the pipeline searches with --split-memory-limit <PIPELINE_MEMORY_GB>G and
#               mmseqs aborts with "Cannot fit databases" if a split is larger than that.
#               Use the largest value you can: fewer splits = faster search.
#   THREADS     default: all cores
#   KMER        default 6 (what the pipeline uses today). The k of the index wins at
#               search time, whatever -k the pipeline passes.
#   FULL_SENS   default 2  = sensitivity easy-taxonomy really searches with. Keeping the
#               index at the same value makes results identical to a run without index.
#   PRESCREEN_SENS default 4 = params.mmseqs_prescreen_sens
#   STEPS       default "viral full"; set STEPS=viral to build only the small viral DB
#   FORCE=1     skip the free-disk check for the full index
set -euo pipefail

DB_DIR="${DB_DIR:-/db/mmseqs/uniref90}"
VIRAL_DIR="${VIRAL_DIR:-/db/mmseqs/uniref90_viral}"
TMP_DIR="${TMP_DIR:-$(dirname "${DB_DIR}")/tmp_createindex}"
THREADS="${THREADS:-$(nproc)}"
SPLIT_MEM="${SPLIT_MEM:?set SPLIT_MEM, e.g. SPLIT_MEM=40G (must be <= PIPELINE_MEMORY_GB)}"
KMER="${KMER:-6}"
FULL_SENS="${FULL_SENS:-2}"
PRESCREEN_SENS="${PRESCREEN_SENS:-4}"
STEPS="${STEPS:-viral full}"
VIRUSES_TAXID=10239

log() { echo "[prepare_protein_dbs][$(date '+%F %T')] $*"; }

# Same prefix detection as the Nextflow modules (index files excluded).
db_prefix() {
    find -L "$1/" -maxdepth 1 -name "*.dbtype" ! -name "*.idx*" \
        | sed 's/\.[^.]*$//' | sed -e 'N;s/^\(.*\).*\n\1.*$/\1\n\1/;D'
}

FULL_DB="$(db_prefix "${DB_DIR}")"
[[ -n "${FULL_DB}" && -f "${FULL_DB}.dbtype" ]] || { log "ERROR: no MMseqs2 DB found in ${DB_DIR}"; exit 1; }
log "full protein DB : ${FULL_DB}"
log "mmseqs          : $(mmseqs version)"
mkdir -p "${TMP_DIR}"

if [[ " ${STEPS} " == *" viral "* ]]; then
    VIRAL_DB="${VIRAL_DIR}/$(basename "${FULL_DB}")_viral"
    if [[ -f "${VIRAL_DB}.dbtype" ]]; then
        log "viral subset already exists: ${VIRAL_DB} (delete ${VIRAL_DIR} to rebuild)"
    else
        mkdir -p "${VIRAL_DIR}"
        log "extracting viral subset (taxid ${VIRUSES_TAXID}) -> ${VIRAL_DB}"
        mmseqs filtertaxseqdb "${FULL_DB}" "${VIRAL_DB}" --taxon-list "${VIRUSES_TAXID}" --threads "${THREADS}" -v 2
    fi
    log "viral subset: $(wc -l < "${VIRAL_DB}.index") of $(wc -l < "${FULL_DB}.index") sequences"
    log "indexing viral subset (k=${KMER}, s=${PRESCREEN_SENS})"
    mmseqs createindex "${VIRAL_DB}" "${TMP_DIR}/viral" -k "${KMER}" -s "${PRESCREEN_SENS}" \
        --split-memory-limit "${SPLIT_MEM}" --threads "${THREADS}" -v 2
fi

if [[ " ${STEPS} " == *" full "* ]]; then
    # Rough size of the index: ~10 bytes per residue (measured) + 0.7 GB per split.
    residues=$(stat -L -c %s "${FULL_DB}")
    need_gb=$(( residues * 11 / 1024 / 1024 / 1024 + 5 ))
    free_gb=$(( $(df -Pk "${DB_DIR}" | awk 'NR==2 {print $4}') / 1024 / 1024 ))
    log "full index needs roughly ${need_gb} GB, free on $(df -P "${DB_DIR}" | awk 'NR==2 {print $6}'): ${free_gb} GB"
    if (( free_gb < need_gb )) && [[ "${FORCE:-0}" != "1" ]]; then
        log "ERROR: not enough free space for the full index (set FORCE=1 to try anyway)"
        exit 1
    fi
    log "indexing full DB (k=${KMER}, s=${FULL_SENS}, split-memory-limit=${SPLIT_MEM}) - this takes hours on UniRef90"
    mmseqs createindex "${FULL_DB}" "${TMP_DIR}/full" -k "${KMER}" -s "${FULL_SENS}" \
        --split-memory-limit "${SPLIT_MEM}" --threads "${THREADS}" -v 2
    log "full index: $(ls "${FULL_DB}".idx* | grep -vcE '\.(index|dbtype)$') file(s), $(du -shcL "${FULL_DB}".idx* | tail -1 | cut -f1) total"
fi

rm -rf "${TMP_DIR}"
log "done"
