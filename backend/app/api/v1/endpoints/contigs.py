# backend/app/api/v1/endpoints/contigs.py
"""
Contig sequences for the Results page (LCA tab: "copy as FASTA").

Where the assembly of a job is found (first match wins):
  1. stand-alone objects  .../JOB-xxx/.../<sample>.contigs.fa.gz
     (uploaded by the worker if `**/*.contigs.fa.gz` is in _upload_key_files)
  2. inside the results archive  outputs/JOB-xxx/wf_vera_results.tar.gz,
     member  wf_vera_results_JOB-xxx/nf_results/assembly/<assembler>/<sample>.contigs.fa.gz
     — streamed (tar → gzip → FASTA), nothing is written to disk.

LCA rows carry either a contig id (nucleotide search) or an ORF id from the
protein search, e.g. NODE_3_length_5771_cov_3.98_frame=1_begin=3211_end=3408;
the contig is everything before "_frame" (same rule as
parse_mmseqs_proteins_taxonomy.py). The client sends contig ids.

SPAdes names contigs NODE_<n>_..., so names repeat across samples of one job.
`hint` (the LCA file name the table was built from) picks the sample whose
assembly is used; without a usable hint every assembly is searched and ids
found in more than one are reported in `ambiguous` (the first hit is returned).
"""

import gzip
import logging
import tarfile
from typing import Dict, Iterable, List, Optional, Set, Tuple

from fastapi import APIRouter, Depends, HTTPException
from minio.error import S3Error
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.endpoints.storage import get_minio_client
from app.core.auth import get_current_user
from app.db.session import get_db
from app.models.job import Job
from app.models.user import User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storage", tags=["storage"])

ASSEMBLY_SUFFIXES = (".contigs.fa.gz", ".contigs.fasta.gz", ".contigs.fa", ".contigs.fasta")
ARCHIVE_SUFFIXES = (".tar.gz", ".tgz")
MAX_IDS = 1000


class ContigRequest(BaseModel):
    ids: List[str]
    hint: Optional[str] = None


class ContigRecord(BaseModel):
    id: str
    sample: str
    sequence: str


class ContigResponse(BaseModel):
    records: Dict[str, ContigRecord]
    missing: List[str]
    ambiguous: List[str]


# ─────────────────────────────────────────────────────────────────────────────
# helpers
# ─────────────────────────────────────────────────────────────────────────────

def _sample_of(path: str) -> Optional[str]:
    base = path.rsplit("/", 1)[-1]
    for suf in ASSEMBLY_SUFFIXES:
        if base.endswith(suf):
            return base[: -len(suf)]
    return None


def _job_objects(client, bucket: str, folder: str) -> List[str]:
    return sorted(
        obj.object_name
        for obj in client.list_objects(bucket, recursive=True)
        if folder in obj.object_name.split("/")
    )


def _hinted_sample(samples: Iterable[str], hint: Optional[str]) -> Optional[str]:
    """Sample whose name prefixes the hint file name (longest match), if any."""
    if not hint:
        return None
    base = hint.rsplit("/", 1)[-1]
    best = None
    for sample in samples:
        n = len(sample)
        # "S1" must not match "S10_lca.tsv": the prefix has to end at a separator
        if base.startswith(sample) and (len(base) == n or base[n] in "._-"):
            if best is None or n > len(best):
                best = sample
    return best


def _fasta_lines(stream, name: str) -> Iterable[bytes]:
    """Lines of a (possibly gzipped) FASTA stream."""
    return gzip.GzipFile(fileobj=stream) if name.endswith(".gz") else stream


def _scan_fasta(lines: Iterable[bytes], wanted: Set[str]) -> Dict[str, str]:
    """Sequences of the `wanted` ids (first header token); stops once all are found."""
    found: Dict[str, str] = {}
    cur: Optional[str] = None
    chunks: List[bytes] = []

    def flush():
        if cur is not None:
            found[cur] = b"".join(chunks).decode("ascii", "replace")

    for raw in lines:
        if raw.startswith(b">"):
            flush()
            if len(found) == len(wanted):
                return found
            tokens = raw[1:].split(None, 1)
            name = tokens[0].decode("utf-8", "replace") if tokens else ""
            cur = name if name in wanted and name not in found else None
            chunks = []
        elif cur is not None:
            chunks.append(raw.strip())
    flush()
    return found


class _S3Stream:
    """Context manager around client.get_object that always releases the connection."""

    def __init__(self, client, bucket: str, name: str):
        self.client, self.bucket, self.name = client, bucket, name

    def __enter__(self):
        self.resp = self.client.get_object(self.bucket, self.name)
        return self.resp

    def __exit__(self, *exc):
        self.resp.close()
        self.resp.release_conn()


def _scan_objects(client, bucket: str, objects: List[Tuple[str, str]],
                  wanted: Set[str]) -> Dict[str, Dict[str, str]]:
    """{sample: {id: seq}} from stand-alone assembly objects."""
    hits = {}
    for name, sample in objects:
        with _S3Stream(client, bucket, name) as resp:
            hits[sample] = _scan_fasta(_fasta_lines(resp, name), wanted)
    return hits


def _scan_archive(client, bucket: str, archive: str, wanted: Set[str],
                  hint: Optional[str]) -> Dict[str, Dict[str, str]]:
    """
    {sample: {id: seq}} from assemblies inside a .tar.gz, in one streaming pass.
    Member order is unknown up front, so every assembly is searched; when one
    of them matches the hint, only that one is returned.
    """
    hits: Dict[str, Dict[str, str]] = {}
    with _S3Stream(client, bucket, archive) as resp:
        # "r|gz": sequential stream, no seeking (S3 responses can't seek)
        with tarfile.open(fileobj=resp, mode="r|gz") as tar:
            for member in tar:
                if not member.isfile():
                    continue
                sample = _sample_of(member.name)
                if sample is None:
                    continue
                fh = tar.extractfile(member)
                if fh is None:
                    continue
                hits[sample] = _scan_fasta(_fasta_lines(fh, member.name), wanted)
    hinted = _hinted_sample(hits.keys(), hint)
    return {hinted: hits[hinted]} if hinted else hits


# ─────────────────────────────────────────────────────────────────────────────
# endpoint
# ─────────────────────────────────────────────────────────────────────────────

# Plain `def`: gzip + S3 reads are blocking, FastAPI runs this in its threadpool.
@router.post("/contig-sequences/{bucket}/{folder}", response_model=ContigResponse)
def get_contig_sequences(
    bucket: str,
    folder: str,
    req: ContigRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    job = db.query(Job).filter(Job.job_id == folder).first()
    if not current_user.is_admin and (job is None or job.submitted_by != current_user.username):
        raise HTTPException(status_code=403, detail="You do not have access to this result")

    ids = list(dict.fromkeys(i.strip() for i in req.ids if i and i.strip()))
    if not ids:
        raise HTTPException(status_code=400, detail="No contig ids given")
    if len(ids) > MAX_IDS:
        raise HTTPException(status_code=400, detail=f"At most {MAX_IDS} contigs per request")
    wanted = set(ids)

    try:
        client = get_minio_client()
        if not client.bucket_exists(bucket):
            raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")

        names = _job_objects(client, bucket, folder)
        standalone = [(n, s) for n in names if (s := _sample_of(n))]
        archives = [n for n in names if n.endswith(ARCHIVE_SUFFIXES)]

        if standalone:
            hinted = _hinted_sample((s for _, s in standalone), req.hint)
            if hinted:
                standalone = [(n, s) for n, s in standalone if s == hinted]
            hits = _scan_objects(client, bucket, standalone, wanted)
            where = f"{len(standalone)} assembly object(s)"
        elif archives:
            hits = {}
            for archive in archives:
                hits.update(_scan_archive(client, bucket, archive, wanted, req.hint))
            where = f"archive(s) {', '.join(a.rsplit('/', 1)[-1] for a in archives)}"
        else:
            raise HTTPException(
                status_code=404,
                detail=f"No assembly FASTA stored for job '{folder}'",
            )

        if not hits:
            raise HTTPException(
                status_code=404,
                detail=f"No assembly FASTA found in the results of job '{folder}'",
            )

        records: Dict[str, ContigRecord] = {}
        seen_in: Dict[str, int] = {}
        for sample in sorted(hits):
            for cid, seq in hits[sample].items():
                seen_in[cid] = seen_in.get(cid, 0) + 1
                records.setdefault(cid, ContigRecord(id=cid, sample=sample, sequence=seq))

        missing = [i for i in ids if i not in records]
        ambiguous = [i for i, n in seen_in.items() if n > 1]
        logger.info(
            f"contig-sequences {folder}: {len(records)}/{len(ids)} found in {where}, "
            f"samples searched: {sorted(hits)}"
            + (f", {len(ambiguous)} ambiguous" if ambiguous else "")
        )
        return ContigResponse(records=records, missing=missing, ambiguous=ambiguous)

    except HTTPException:
        raise
    except (S3Error, OSError, EOFError, tarfile.TarError) as e:
        logger.error(f"contig-sequences {folder}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to read assembly: {e}")
