FROM ubuntu:22.04

ENV NXF_VERSION=26.04.3
ENV NXF_SYNTAX_PARSER=v1
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update --quiet \
    && apt-get install --no-install-recommends --yes --quiet \
        build-essential \
        ca-certificates \
        git \
        kalign \
        tzdata \
        wget \
        cmake \
        bwa \
        bowtie2 \
        zlib1g-dev \
        curl \ 
        unzip \ 
        zip \  
        bowtie2 \
        samtools \ 
        libdeflate-dev \ 
        libisal-dev \
        libbz2-dev \
        python3-pip \
        fastqc \
        pigz \
        libhwy-dev \
        libhts-dev \
        software-properties-common \
        autoconf \
        automake \
        bcftools \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get autoremove --yes \
    && apt-get clean

# ── Install Apptainer (provides the `singularity` command) ───────────────────
ARG APPTAINER_VERSION=1.3.6
RUN curl -fsSL -o /tmp/apptainer.deb \
        "https://github.com/apptainer/apptainer/releases/download/v${APPTAINER_VERSION}/apptainer_${APPTAINER_VERSION}_amd64.deb" \
    && apt-get update --quiet \
    && apt-get install --yes --quiet /tmp/apptainer.deb \
    && rm -f /tmp/apptainer.deb \
    && rm -rf /var/lib/apt/lists/*
RUN singularity --version && apptainer --version

RUN curl -s https://get.sdkman.io | bash
#RUN bash -c "source /root/.sdkman/bin/sdkman-init.sh && sdk install java 17.0.8-tem && curl -s https://get.nextflow.io | bash && mv nextflow /usr/bin/"
RUN sed -i 's/sdkman_healthcheck_enable=true/sdkman_healthcheck_enable=false/' /root/.sdkman/etc/config && \
    bash -c "source /root/.sdkman/bin/sdkman-init.sh && \
    sdk install java 17.0.8-tem && \
    curl -s https://get.nextflow.io | bash && \
    mv nextflow /usr/bin/"

RUN git clone https://github.com/OpenGene/fastp.git && cd fastp && git checkout v0.23.4 && make && cp fastp /usr/bin/fastp
RUN wget https://github.com/shenwei356/seqkit/releases/latest/download/seqkit_linux_amd64.tar.gz && tar -xzf seqkit_linux_amd64.tar.gz && mv seqkit /usr/local/bin/
RUN wget https://github.com/DerrickWood/kraken2/archive/refs/tags/v2.17.1.tar.gz && gzip -d v2.17.1.tar.gz && tar -xf v2.17.1.tar && cd kraken2-2.17.1/ && ./install_kraken2.sh /usr/bin/
RUN wget --no-check-certificate https://github.com/soedinglab/MMseqs2/releases/download/18-8cc5c/mmseqs-linux-gpu.tar.gz && tar xvfz mmseqs-linux-gpu.tar.gz && cp $(pwd)/mmseqs/bin/mmseqs /usr/bin
RUN python3 -m pip install pandas numpy pyyaml multiqc
WORKDIR /root/
RUN git clone https://github.com/ablab/spades.git && cd spades/ && bash spades_compile.sh
ENV PATH="/root/spades/bin:${PATH}"
#RUN git clone https://github.com/risbm-lmi/wf-vera.git
RUN git clone https://github.com/LeonidU/wf-vera.git
#COPY nextflow.config /root/wf-vera 
#COPY main.nf wf-vera/modules/local/mmseqs/easytaxonomy/
#COPY vera_2.nf wf-vera/workflows/vera.nf
#COPY main_3.nf /root/wf-vera/modules/local/mmseqs/easytaxonomy/main.nf
COPY create_toy_demo.sh /root/
COPY prepare_real_reads.sh /root/
RUN ln -s /usr/bin/python3 /usr/bin/python
RUN git clone https://github.com/CSB5/lofreq && cd lofreq && ./bootstrap && ./configure && make && make install
RUN git clone --depth 1 --branch v1.4.4 https://github.com/andersen-lab/ivar.git && cd ivar && ./autogen.sh && ./configure && make && make install

# ── VirusPipeline integration ────────────────────────────────────────────────
# Entrypoint script: receives FASTQ from /input/, runs Nextflow, writes to /output/
COPY wf_vera_entrypoint.sh /root/wf_vera_entrypoint.sh
RUN chmod +x /root/wf_vera_entrypoint.sh

# Result parser: converts Nextflow outputs → structured JSON
COPY parse_vera_results.py /root/parse_vera_results.py
# File discovery + parsing shared with the platform backend (app/services/report/vera_parse.py)
COPY vera_parse.py /root/vera_parse.py

# Standard mount points for VirusPipeline
RUN mkdir -p /output/ /input/ /db/

# Default: interactive shell.  VirusPipeline overrides with:
#   bash /root/wf_vera_entrypoint.sh
CMD ["/bin/bash"]
