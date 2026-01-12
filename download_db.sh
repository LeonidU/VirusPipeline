#!/bin/bash
# setup_databases.sh

# Create database directory
DBDIR="/home/leo/Work/Virus_pipeline/project/dbs/"
mkdir -p $DBDIR
cd $DBDIR

# 1. Download Kraken2 standard database (or viral)
echo "Setting up Kraken2 database..."
mkdir -p kraken2_db
cd kraken2_db
# For standard database (8GB)
kraken2-build --standard --db ./
# OR for viral database only (smaller)
# kraken2-build --download-taxonomy --db ./
# kraken2-build --download-library viral --db ./
# kraken2-build --build --db ./
cd ..

# 2. Download MMseqs2 databases
echo "Setting up MMseqs2 databases..."
mkdir -p mmseqs2_dbs
cd mmseqs2_dbs

# UniRef50 for protein searches
mmseqs databases UniRef50 uniref50 tmp

# RefSeq viral database
mmseqs databases RefSeq refseq tmp --compressed 1
# Extract only viral sequences (you may need to filter this)
# OR download NCBI viral RefSeq directly
wget https://ftp.ncbi.nlm.nih.gov/refseq/release/viral/viral.1.protein.faa.gz
wget https://ftp.ncbi.nlm.nih.gov/refseq/release/viral/viral.2.protein.faa.gz
gunzip *.gz
cat viral.*.protein.faa > viral_proteins.faa
mmseqs createdb viral_proteins.faa viral_protein_db
mmseqs createtaxdb viral_protein_db tmp --ncbi-tax-dump $(pwd)/taxdump.tar.gz

cd ..

# 3. Download host genome (example for human)
echo "Setting up host genome..."
mkdir -p host_genome
cd host_genome
wget https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF/000/001/405/GCF_000001405.40_GRCh38.p14/GCF_000001405.40_GRCh38.p14_genomic.fna.gz
gunzip GCF_000001405.40_GRCh38.p14_genomic.fna.gz
mv GCF_000001405.40_GRCh38.p14_genomic.fna human_genome.fasta

# Build Bowtie2 index
bowtie2-build human_genome.fasta human_genome
cd ..

echo "Database setup complete!"