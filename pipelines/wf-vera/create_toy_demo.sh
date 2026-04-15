#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# create_toy_demo.sh
# Build toy Kraken2 + MMseqs2 databases and simulated FASTQ reads
# for a demo run of the Betty Core (wf-vera) Nextflow pipeline.
#
# Prerequisites (must be on PATH):
#   - kraken2, kraken2-build
#   - mmseqs
#   - python3  (with no extra packages needed)
#   - samtools (optional, for faidx)
#
# Usage:
#   bash create_toy_demo.sh [OUTDIR]
#   Default OUTDIR = ./vera_demo
# =============================================================================

OUTDIR="${1:-./vera_demo}"
THREADS="${THREADS:-4}"
READ_LENGTH=150
FRAGMENT_SIZE=300
NUM_PAIRS_PER_GENOME=5000    # pairs per viral genome per "sample"
NUM_SAMPLES=2                # how many demo samples to create

mkdir -p "${OUTDIR}"/{databases,reads,taxonomy_src,samplesheet}

echo "==> Demo directory: ${OUTDIR}"

# ─────────────────────────────────────────────────────────────────────────────
# 1. Define toy viral genomes
#    We fetch a handful of RefSeq viral genomes from NCBI via Entrez.
#    If you are offline, place FASTA files manually into ${OUTDIR}/genomes/
#    with headers formatted as:  >accession description
# ─────────────────────────────────────────────────────────────────────────────

declare -A VIRUSES=(
    # accession        taxid    name (for bookkeeping)
    ["NC_045512.2"]="2697049;SARS-CoV-2"
    ["NC_007346.1"]="186538;Influenza_A_H3N2_seg4_HA"
    ["NC_001474.2"]="11062;Dengue_virus_2"
    ["NC_001802.1"]="11676;HIV-1"
    ["NC_006273.2"]="10359;Human_CMV"
)

GENOMES_DIR="${OUTDIR}/genomes"
mkdir -p "${GENOMES_DIR}"

echo "==> Downloading viral reference genomes …"
for ACC in "${!VIRUSES[@]}"; do
    IFS=';' read -r TAXID VNAME <<< "${VIRUSES[$ACC]}"
    FASTA="${GENOMES_DIR}/${ACC}.fasta"
    if [[ ! -f "${FASTA}" ]]; then
        echo "    Fetching ${ACC} (${VNAME}, taxid=${TAXID}) …"
        curl -sS \
          "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=nucleotide&id=${ACC}&rettype=fasta&retmode=text" \
          > "${FASTA}"
        sleep 1   # be polite to NCBI
    fi
done

# ─────────────────────────────────────────────────────────────────────────────
# 2. Download NCBI taxonomy dump (names.dmp + nodes.dmp)
#    Kraken2 and MMseqs2 both need it.
# ─────────────────────────────────────────────────────────────────────────────

TAXDUMP_DIR="${OUTDIR}/taxonomy_src"

if [[ ! -f "${TAXDUMP_DIR}/names.dmp" ]]; then
    echo "==> Downloading NCBI taxonomy dump …"
    curl -sS "https://ftp.ncbi.nlm.nih.gov/pub/taxonomy/taxdump.tar.gz" \
        -o "${TAXDUMP_DIR}/taxdump.tar.gz"
    tar -xzf "${TAXDUMP_DIR}/taxdump.tar.gz" -C "${TAXDUMP_DIR}" names.dmp nodes.dmp merged.dmp delnodes.dmp
    rm -f "${TAXDUMP_DIR}/taxdump.tar.gz"
fi

# ─────────────────────────────────────────────────────────────────────────────
# 3. Build Kraken2 toy database
# ─────────────────────────────────────────────────────────────────────────────

KRAKEN2_DB="${OUTDIR}/databases/kraken2_toydb"

if [[ ! -f "${KRAKEN2_DB}/taxo.k2d" ]]; then
    echo "==> Building Kraken2 toy database …"
    mkdir -p "${KRAKEN2_DB}/taxonomy"
    cp "${TAXDUMP_DIR}/names.dmp"    "${KRAKEN2_DB}/taxonomy/"
    cp "${TAXDUMP_DIR}/nodes.dmp"    "${KRAKEN2_DB}/taxonomy/"
    cp "${TAXDUMP_DIR}/merged.dmp"   "${KRAKEN2_DB}/taxonomy/" 2>/dev/null || true
    cp "${TAXDUMP_DIR}/delnodes.dmp" "${KRAKEN2_DB}/taxonomy/" 2>/dev/null || true

    # Build a preliminary accession-to-taxid map
    mkdir -p "${KRAKEN2_DB}/taxonomy"
    PRELIM_MAP="${KRAKEN2_DB}/taxonomy/prelim_map.txt"
    : > "${PRELIM_MAP}"

    # Add each genome to kraken2 library with proper taxid in header
    for ACC in "${!VIRUSES[@]}"; do
        IFS=';' read -r TAXID VNAME <<< "${VIRUSES[$ACC]}"
        FASTA="${GENOMES_DIR}/${ACC}.fasta"

        # Rewrite header with kraken:taxid|TAXID
        TAGGED="${KRAKEN2_DB}/${ACC}.fasta"
        sed "1s/^>.*/>sequence|kraken:taxid|${TAXID} ${ACC} ${VNAME}/" "${FASTA}" > "${TAGGED}"

        kraken2-build --add-to-library "${TAGGED}" --db "${KRAKEN2_DB}" --no-masking 2>/dev/null || true
    done

    kraken2-build --build --db "${KRAKEN2_DB}" --threads "${THREADS}" \
        --minimizer-len 25 --kmer-len 31 --minimizer-spaces 6
    # Clean up intermediate build files to save space
    kraken2-build --clean --db "${KRAKEN2_DB}" 2>/dev/null || true
    echo "    Kraken2 DB ready: ${KRAKEN2_DB}"
else
    echo "==> Kraken2 DB already exists, skipping."
fi

# ─────────────────────────────────────────────────────────────────────────────
# 4. Build MMseqs2 protein toy database (for MMSEQS_PROTEINS step)
#    We translate the viral genomes into all 6 frames, then createdb + taxonomy.
# ─────────────────────────────────────────────────────────────────────────────

MMSEQS_PROT_DB="${OUTDIR}/databases/mmseqs_protein_toydb"

if [[ ! -f "${MMSEQS_PROT_DB}/mmseqs_prot_toydb.dbtype" ]]; then
    echo "==> Building MMseqs2 protein toy database …"
    mkdir -p "${MMSEQS_PROT_DB}"

    # Concatenate all genomes, tag headers with taxid for taxonomy mapping
    COMBINED_NUC="${MMSEQS_PROT_DB}/combined_nuc.fasta"
    COMBINED_PROT="${MMSEQS_PROT_DB}/combined_prot.fasta"
    TAXID_MAP="${MMSEQS_PROT_DB}/taxid_mapping.tsv"
    : > "${COMBINED_NUC}"
    : > "${TAXID_MAP}"

    for ACC in "${!VIRUSES[@]}"; do
        IFS=';' read -r TAXID VNAME <<< "${VIRUSES[$ACC]}"
        # Use a header that encodes the taxid for later mapping
        # Format: >ACC_TAXID description
        sed "1s/^>.*/>toy_${ACC}/" "${GENOMES_DIR}/${ACC}.fasta" >> "${COMBINED_NUC}"
    done

    # Translate in 6 frames with a simple Python one-liner
    python3 - "${COMBINED_NUC}" "${COMBINED_PROT}" << 'PYEOF'
import sys

CODON_TABLE = {
    'TTT':'F','TTC':'F','TTA':'L','TTG':'L','CTT':'L','CTC':'L','CTA':'L','CTG':'L',
    'ATT':'I','ATC':'I','ATA':'I','ATG':'M','GTT':'V','GTC':'V','GTA':'V','GTG':'V',
    'TCT':'S','TCC':'S','TCA':'S','TCG':'S','CCT':'P','CCC':'P','CCA':'P','CCG':'P',
    'ACT':'T','ACC':'T','ACA':'T','ACG':'T','GCT':'A','GCC':'A','GCA':'A','GCG':'A',
    'TAT':'Y','TAC':'Y','TAA':'*','TAG':'*','CAT':'H','CAC':'H','CAA':'Q','CAG':'Q',
    'AAT':'N','AAC':'N','AAA':'K','AAG':'K','GAT':'D','GAC':'D','GAA':'E','GAG':'E',
    'TGT':'C','TGC':'C','TGA':'*','TGG':'W','CGT':'R','CGC':'R','CGA':'R','CGG':'R',
    'AGT':'S','AGC':'S','AGA':'R','AGG':'R','GGT':'G','GGC':'G','GGA':'G','GGG':'G',
}

def revcomp(s):
    return s[::-1].translate(str.maketrans('ATCGatcg','TAGCtagc'))

def translate(seq):
    prot = []
    for i in range(0, len(seq)-2, 3):
        codon = seq[i:i+3].upper()
        prot.append(CODON_TABLE.get(codon, 'X'))
    return ''.join(prot)

infile, outfile = sys.argv[1], sys.argv[2]

seqs = {}
cur = None
with open(infile) as f:
    for line in f:
        if line.startswith('>'):
            cur = line[1:].strip().split()[0]
            seqs[cur] = []
        else:
            seqs[cur].append(line.strip())

with open(outfile, 'w') as out:
    for name, parts in seqs.items():
        full = ''.join(parts)
        rc = revcomp(full)
        for frame in range(3):
            prot = translate(full[frame:])
            # Split on stop codons, keep ORFs >= 30 aa
            for i, orf in enumerate(prot.split('*')):
                if len(orf) >= 30:
                    out.write(f'>{name}_frame{frame+1}_orf{i}\n{orf}\n')
            prot_rc = translate(rc[frame:])
            for i, orf in enumerate(prot_rc.split('*')):
                if len(orf) >= 30:
                    out.write(f'>{name}_frame{frame+4}_orf{i}\n{orf}\n')
PYEOF

    # Create MMseqs2 database from translated ORFs
    DB_PREFIX="${MMSEQS_PROT_DB}/mmseqs_prot_toydb"
    mmseqs createdb "${COMBINED_PROT}" "${DB_PREFIX}"

    # Build taxonomy mapping: orf_header -> taxid
    : > "${TAXID_MAP}"
    for ACC in "${!VIRUSES[@]}"; do
        IFS=';' read -r TAXID VNAME <<< "${VIRUSES[$ACC]}"
        # All ORFs from toy_${ACC} get this taxid
        grep "^>" "${COMBINED_PROT}" | sed 's/^>//' | awk -v acc="toy_${ACC}" -v tid="${TAXID}" \
            '$0 ~ acc {print $1"\t"tid}' >> "${TAXID_MAP}"
    done

    # Copy taxonomy into mmseqs-expected location and create tax db
    mkdir -p "${MMSEQS_PROT_DB}/taxonomy"
    cp "${TAXDUMP_DIR}/names.dmp"    "${MMSEQS_PROT_DB}/taxonomy/"
    cp "${TAXDUMP_DIR}/nodes.dmp"    "${MMSEQS_PROT_DB}/taxonomy/"
    cp "${TAXDUMP_DIR}/merged.dmp"   "${MMSEQS_PROT_DB}/taxonomy/" 2>/dev/null || true
    cp "${TAXDUMP_DIR}/delnodes.dmp" "${MMSEQS_PROT_DB}/taxonomy/" 2>/dev/null || true

    mmseqs createtaxdb "${DB_PREFIX}" "$(mktemp -d)" \
        --ncbi-tax-dump "${MMSEQS_PROT_DB}/taxonomy" \
        --tax-mapping-file "${TAXID_MAP}"

    echo "    MMseqs2 protein DB ready: ${MMSEQS_PROT_DB}"
else
    echo "==> MMseqs2 protein DB already exists, skipping."
fi

# ─────────────────────────────────────────────────────────────────────────────
# 5. Build MMseqs2 nucleotide toy database (for MMSEQS_NUCLEOTIDES step)
# ─────────────────────────────────────────────────────────────────────────────

MMSEQS_NUC_DB="${OUTDIR}/databases/mmseqs_nucleotide_toydb"

if [[ ! -f "${MMSEQS_NUC_DB}/mmseqs_nuc_toydb.dbtype" ]]; then
    echo "==> Building MMseqs2 nucleotide toy database …"
    mkdir -p "${MMSEQS_NUC_DB}"

    # Concatenate nucleotide sequences
    COMBINED="${MMSEQS_NUC_DB}/combined.fasta"
    TAXID_MAP_NUC="${MMSEQS_NUC_DB}/taxid_mapping.tsv"
    : > "${COMBINED}"
    : > "${TAXID_MAP_NUC}"

    for ACC in "${!VIRUSES[@]}"; do
        IFS=';' read -r TAXID VNAME <<< "${VIRUSES[$ACC]}"
        sed "1s/^>.*/>toy_${ACC}/" "${GENOMES_DIR}/${ACC}.fasta" >> "${COMBINED}"
        echo -e "toy_${ACC}\t${TAXID}" >> "${TAXID_MAP_NUC}"
    done

    DB_PREFIX="${MMSEQS_NUC_DB}/mmseqs_nuc_toydb"
    mmseqs createdb "${COMBINED}" "${DB_PREFIX}" --dbtype 2

    mkdir -p "${MMSEQS_NUC_DB}/taxonomy"
    cp "${TAXDUMP_DIR}/names.dmp"    "${MMSEQS_NUC_DB}/taxonomy/"
    cp "${TAXDUMP_DIR}/nodes.dmp"    "${MMSEQS_NUC_DB}/taxonomy/"
    cp "${TAXDUMP_DIR}/merged.dmp"   "${MMSEQS_NUC_DB}/taxonomy/" 2>/dev/null || true
    cp "${TAXDUMP_DIR}/delnodes.dmp" "${MMSEQS_NUC_DB}/taxonomy/" 2>/dev/null || true

    mmseqs createtaxdb "${DB_PREFIX}" "$(mktemp -d)" \
        --ncbi-tax-dump "${MMSEQS_NUC_DB}/taxonomy" \
        --tax-mapping-file "${TAXID_MAP_NUC}"

    echo "    MMseqs2 nucleotide DB ready: ${MMSEQS_NUC_DB}"
else
    echo "==> MMseqs2 nucleotide DB already exists, skipping."
fi

# ─────────────────────────────────────────────────────────────────────────────
# 6. Simulate paired-end FASTQ reads from a subset of viral genomes
# ─────────────────────────────────────────────────────────────────────────────

READS_DIR="${OUTDIR}/reads"
echo "==> Simulating paired-end reads …"

python3 - "${GENOMES_DIR}" "${READS_DIR}" "${NUM_SAMPLES}" "${NUM_PAIRS_PER_GENOME}" "${READ_LENGTH}" "${FRAGMENT_SIZE}" << 'PYEOF'
import os, sys, random, gzip

genomes_dir   = sys.argv[1]
reads_dir     = sys.argv[2]
num_samples   = int(sys.argv[3])
num_pairs     = int(sys.argv[4])
read_len      = int(sys.argv[5])
frag_size     = int(sys.argv[6])

random.seed(42)

# Quality string (Phred+33) — simulate reasonable quality
QUAL = 'I' * read_len  # Q40 across the board for simplicity

def read_fasta(path):
    seqs = {}
    cur = None
    with open(path) as f:
        for line in f:
            if line.startswith('>'):
                cur = line[1:].strip().split()[0]
                seqs[cur] = []
            elif cur:
                seqs[cur].append(line.strip().upper())
    return {k: ''.join(v) for k, v in seqs.items()}

def revcomp(s):
    return s[::-1].translate(str.maketrans('ATCG', 'TAGC'))

def mutate(seq, error_rate=0.005):
    """Introduce random substitutions at ~0.5% rate."""
    bases = list(seq)
    for i in range(len(bases)):
        if random.random() < error_rate:
            bases[i] = random.choice([b for b in 'ACGT' if b != bases[i]])
    return ''.join(bases)

# Collect all genome sequences
genomes = {}
for fname in sorted(os.listdir(genomes_dir)):
    if fname.endswith('.fasta'):
        seqs = read_fasta(os.path.join(genomes_dir, fname))
        genomes.update(seqs)

print(f"  Loaded {len(genomes)} genome(s) for read simulation")

# Select which viruses each sample "contains" (vary composition for realism)
genome_names = list(genomes.keys())

# Sample composition: sample1 gets viruses 0,1,2; sample2 gets viruses 1,3,4 etc.
for s_idx in range(1, num_samples + 1):
    sample_name = f"demo_sample_{s_idx}"

    # Each sample gets a different random subset (at least 2 viruses)
    n_viruses = random.randint(2, min(4, len(genome_names)))
    chosen = random.sample(genome_names, n_viruses)

    r1_path = os.path.join(reads_dir, f"{sample_name}_R1.fastq.gz")
    r2_path = os.path.join(reads_dir, f"{sample_name}_R2.fastq.gz")

    with gzip.open(r1_path, 'wt') as r1_fh, gzip.open(r2_path, 'wt') as r2_fh:
        read_counter = 0
        for gname in chosen:
            seq = genomes[gname]
            if len(seq) < frag_size:
                continue
            # Vary coverage per virus per sample
            n = random.randint(num_pairs // 2, num_pairs)
            for _ in range(n):
                start = random.randint(0, len(seq) - frag_size)
                frag = seq[start:start + frag_size]
                r1_seq = mutate(frag[:read_len])
                r2_seq = mutate(revcomp(frag[-read_len:]))

                read_counter += 1
                rid = f"@{sample_name}.{read_counter}"

                r1_fh.write(f"{rid}/1\n{r1_seq}\n+\n{QUAL}\n")
                r2_fh.write(f"{rid}/2\n{r2_seq}\n+\n{QUAL}\n")

    print(f"  {sample_name}: {read_counter} read pairs from {len(chosen)} viruses -> {r1_path}")
PYEOF

# ─────────────────────────────────────────────────────────────────────────────
# 7. Create input samplesheet CSV
# ─────────────────────────────────────────────────────────────────────────────

SAMPLESHEET="${OUTDIR}/samplesheet/input.csv"
echo "==> Writing samplesheet: ${SAMPLESHEET}"
echo "sample,run,short_reads_1,short_reads_2" > "${SAMPLESHEET}"

READS_ABS="$(cd "${READS_DIR}" && pwd)"
for s_idx in $(seq 1 "${NUM_SAMPLES}"); do
    SNAME="demo_sample_${s_idx}"
    echo "${SNAME},run1,${READS_ABS}/${SNAME}_R1.fastq.gz,${READS_ABS}/${SNAME}_R2.fastq.gz" \
        >> "${SAMPLESHEET}"
done

# ─────────────────────────────────────────────────────────────────────────────
# 8. Generate a ready-to-run Nextflow params file
# ─────────────────────────────────────────────────────────────────────────────

DEMO_OUTDIR="${OUTDIR}/results"
PARAMS_FILE="${OUTDIR}/demo_params.yml"

cat > "${PARAMS_FILE}" << YAML
# Betty Core (wf-vera) demo parameters
# Run: nextflow run main.nf -params-file ${PARAMS_FILE} -profile <conda|singularity>

input: "$(cd "${OUTDIR}" && pwd)/samplesheet/input.csv"
outdir: "${DEMO_OUTDIR}"

# Kraken2 — set do_kraken2=true to enable
do_kraken2: true
kraken2_db: "$(cd "${KRAKEN2_DB}" && pwd)"

# MMseqs2 databases
mmseqs_easy_taxonomy_protein_db: "$(cd "${MMSEQS_PROT_DB}" && pwd)"
mmseqs_easy_taxonomy_refseq_viral_db: "$(cd "${MMSEQS_NUC_DB}" && pwd)"

# No host/contaminant removal for the demo
host_index: ""
host_fasta: ""
contam_fasta: ""

# SPAdes mode for viral metagenomics
spades_mode: "rnaviral"

# Relaxed contig filter for toy data
contig_len_filter: 200
min_orf_len: 30

# Save intermediates for inspection
save_mmseqs_results: true
save_mmseqs_protein_results: true
safe_sent_for_extension: true
YAML

echo "==> Params file: ${PARAMS_FILE}"

# ─────────────────────────────────────────────────────────────────────────────
# 9. Summary
# ─────────────────────────────────────────────────────────────────────────────

echo ""
echo "============================================================"
echo "  Demo data created in: ${OUTDIR}"
echo ""
echo "  Databases:"
echo "    Kraken2 :  ${KRAKEN2_DB}"
echo "    MMseqs2 protein :  ${MMSEQS_PROT_DB}"
echo "    MMseqs2 nucleotide :  ${MMSEQS_NUC_DB}"
echo ""
echo "  Test reads :  ${READS_DIR}"
echo "  Samplesheet:  ${SAMPLESHEET}"
echo "  Params file:  ${PARAMS_FILE}"
echo ""
echo "  To run the demo:"
echo "    nextflow run main.nf -params-file ${PARAMS_FILE} -profile singularity"
echo "============================================================"
