"""Nextflow console-log progress tracker for wf-vera.

Nextflow prints one line per process every time its task counters change.
Depending on the Nextflow version (and whether ANSI logging is on) the line
looks like one of:

    [3f/4ae389] VER…TQC_RAW (SRR16914718_run1) | 1 of 1 ✔      # NF ≥ 24.10
    [8a/7335ab] VERA:KRAKEN2_RAW (SRR16914718_run1) | 0 of 1
    [-        ] VERA:KRAKEN2_CLEAN                 -
    [3f/4ae389] process > VERA:FASTP (s1) [100%] 1 of 1 ✔     # NF ≤ 24.04

Every process of the workflow is listed as soon as the workflow starts
(``[-        ] NAME -``), so the number of distinct process names seen so far
is the total number of pipeline steps for this run — it adapts automatically
to optional steps (variant calling, host removal, Kraken2 …) without any
hard-coded count.

Progress is defined exactly as "completed processes / listed processes":
2 of 20 processes finished → 10 %.  A process is *completed* once Nextflow
marks it with ✔ (all of its tasks done).

Process names may be shortened by Nextflow with an ellipsis
(``VER…TQC_RAW``).  Those are mapped back to the full name using the list of
known wf-vera processes (``KNOWN_WF_VERA_PROCESSES``) plus any full names
already seen in the same run; an unresolvable short name is used as-is
(it is stable for the duration of a run, so counting still works).

This module has no dependencies besides the standard library so it can be
unit-tested without the worker environment.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional

# ── known wf-vera processes (full Nextflow names, in pipeline order) ─────────
# Kept in sync with wf-vera/workflows/vera.nf and subworkflows/local/*.nf.
# Only used to resolve ellipsis-shortened names; the *total* is always taken
# from the lines Nextflow actually printed for the run.
KNOWN_WF_VERA_PROCESSES: List[str] = [
    "VERA:FASTQC_RAW",
    "VERA:KRAKEN2_RAW",
    "VERA:BOWTIE2_HOST_BUILD",
    "VERA:BOWTIE2_HOST_ALIGN",
    "VERA:BOWTIE2_CONTAM_BUILD",
    "VERA:BOWTIE2_CONTAM_ALIGN",
    "VERA:FASTP",
    "VERA:FASTQC_TRIMMED",
    "VERA:CAT_FASTQ",
    "VERA:KRAKEN2_CLEAN",
    "VERA:SPADES",
    "VERA:SEQKIT_SEQ",
    "VERA:SEQKIT_TRANSLATE",
    "VERA:MMSEQS_VIRAL_PRESCREEN",
    "VERA:MMSEQS_PROTEINS",
    "VERA:PARSE_MMSEQS_PROTEIN_RESULTS",
    "VERA:SEQKIT_GREP_FOR_NUCL",
    "VERA:MMSEQS_NUCLEOTIDES",
    "VERA:PARSE_MMSEQS_NUCLEOTIDE_RESULTS",
    "VERA:VARIANT_CALLING:PREPARE_VARIANT_REFERENCES",
    "VERA:VARIANT_CALLING:VARIANT_BOWTIE2_BUILD",
    "VERA:VARIANT_CALLING:VARIANT_BOWTIE2_ALIGN",
    "VERA:VARIANT_CALLING:VARIANT_BAM_QC",
    "VERA:VARIANT_CALLING:LOFREQ_CALL",
    "VERA:VARIANT_CALLING:IVAR_VARIANTS",
    "VERA:VARIANT_CALLING:SUMMARIZE_VARIANTS",
    "VERA:GUNZIP_CONTIGS",
    "VERA:BOWTIE2_CONTIGS_BUILD",
    "VERA:BOWTIE2_CONTIGS_ALIGN",
    "VERA:SAMTOOLS_FAIDX",
    "VERA:SAMTOOLS_INDEX",
    "VERA:SAMTOOLS_COVERAGE",
    "VERA:CREATE_EXTENDED_TABLE",
    "VERA:SEQKIT_GREP_FOR_EXTENSION",
    "VERA:CUSTOM_DUMPSOFTWAREVERSIONS",
    "VERA:MULTIQC",
]

ELLIPSIS = "…"

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
_HASH = r"\[(?:[0-9a-f]{2}/[0-9a-f]{6}|-\s*)\]"
# [hash] [process >] NAME [(tag)] [| or [NN%]] rest
_PROCESS_LINE_RE = re.compile(
    rf"^\s*{_HASH}\s+"
    r"(?:process\s*>\s*)?"
    rf"(?P<name>[A-Za-z0-9_:.{ELLIPSIS}]+)"
    r"(?:\s+\((?P<tag>[^)]*)\))?"
    r"\s*(?:\|\s*|\[\s*\d+%\]\s*)?"
    r"(?P<rest>.*?)\s*$"
)
_COUNT_RE = re.compile(r"(?P<done>\d+)\s+of\s+(?P<total>\d+)")
_FLAG_RE = re.compile(r"(?P<key>cached|stored|failed|retries):\s*(?P<n>\d+)")

STATUS_PENDING = "pending"
STATUS_RUNNING = "running"
STATUS_COMPLETED = "completed"
STATUS_FAILED = "failed"


@dataclass
class ProcessState:
    """Counters Nextflow reported for one process."""

    name: str            # full Nextflow name, e.g. VERA:VARIANT_CALLING:LOFREQ_CALL
    done: int = 0        # tasks finished
    total: int = 0       # tasks submitted so far
    failed: int = 0
    cached: int = 0
    status: str = STATUS_PENDING
    tag: Optional[str] = None   # last tag printed, e.g. the sample name

    @property
    def short_name(self) -> str:
        """Name without the top-level workflow prefix (VERA:)."""
        parts = self.name.split(":")
        return ":".join(parts[1:]) if len(parts) > 1 else self.name

    def to_dict(self) -> dict:
        return {
            "name": self.short_name,
            "full_name": self.name,
            "done": self.done,
            "total": self.total,
            "failed": self.failed,
            "status": self.status,
            "tag": self.tag,
        }


@dataclass
class ProgressSnapshot:
    """What the tracker currently knows, ready to be persisted."""

    percent: int
    completed: int
    total: int
    running: List[str]
    failed: List[str]
    processes: List[dict]
    message: str

    def to_detail(self) -> dict:
        return {
            "source": "nextflow",
            "completed": self.completed,
            "total": self.total,
            "running": self.running,
            "failed": self.failed,
            "processes": self.processes,
        }


def resolve_process_name(
    name: str, candidates: Iterable[str]
) -> Optional[str]:
    """Map an ellipsis-shortened process name onto a full one.

    ``VER…TQC_RAW`` → ``VERA:FASTQC_RAW``.  Returns None when no candidate
    or more than one candidate matches.
    """
    if ELLIPSIS not in name:
        return name
    prefix, _, suffix = name.partition(ELLIPSIS)
    matches = [
        c for c in candidates
        if c.startswith(prefix) and c.endswith(suffix) and len(c) >= len(prefix) + len(suffix)
    ]
    # Dedupe while keeping order
    uniq: List[str] = []
    for m in matches:
        if m not in uniq:
            uniq.append(m)
    return uniq[0] if len(uniq) == 1 else None


class NextflowProgressTracker:
    """Feed console lines, read back a progress snapshot."""

    def __init__(self, known_processes: Optional[Iterable[str]] = None):
        self.known: List[str] = list(known_processes or KNOWN_WF_VERA_PROCESSES)
        self.processes: Dict[str, ProcessState] = {}   # key → state, insertion ordered
        self._alias: Dict[str, str] = {}               # raw name → key
        self.workflow_finished: Optional[bool] = None  # True = success, False = error

    # ── feeding ──────────────────────────────────────────────────────────
    def feed(self, line: str) -> bool:
        """Parse one console line. Returns True if the line was a process line."""
        line = _ANSI_RE.sub("", line).replace("\r", "").rstrip("\n")
        if not line.strip():
            return False

        if "Pipeline completed successfully" in line:
            self.workflow_finished = True
        elif "Pipeline completed with errors" in line:
            self.workflow_finished = False

        m = _PROCESS_LINE_RE.match(line)
        if not m:
            return False

        key = self._key_for(m.group("name"))
        state = self.processes.get(key)
        if state is None:
            state = ProcessState(name=key)
            self.processes[key] = state

        tag = m.group("tag")
        if tag:
            state.tag = tag

        rest = m.group("rest") or ""
        counts = _COUNT_RE.search(rest)
        if counts:
            state.done = int(counts.group("done"))
            state.total = int(counts.group("total"))
        for f in _FLAG_RE.finditer(rest):
            if f.group("key") == "failed":
                state.failed = int(f.group("n"))
            elif f.group("key") in ("cached", "stored"):
                state.cached = int(f.group("n"))

        if "✘" in rest or (state.failed > 0 and "✔" not in rest):
            state.status = STATUS_FAILED
        elif "✔" in rest or (state.total > 0 and state.done >= state.total):
            state.status = STATUS_COMPLETED
        elif state.total > 0:
            state.status = STATUS_RUNNING
        else:
            state.status = STATUS_PENDING
        return True

    def feed_many(self, lines: Iterable[str]) -> None:
        for line in lines:
            self.feed(line)

    # ── reading ──────────────────────────────────────────────────────────
    @property
    def total(self) -> int:
        return len(self.processes)

    @property
    def completed(self) -> int:
        return sum(1 for p in self.processes.values() if p.status == STATUS_COMPLETED)

    @property
    def percent(self) -> int:
        if not self.total:
            return 0
        return min(100, (100 * self.completed) // self.total)

    def snapshot(self) -> ProgressSnapshot:
        running = [p.short_name for p in self.processes.values() if p.status == STATUS_RUNNING]
        failed = [p.short_name for p in self.processes.values() if p.status == STATUS_FAILED]
        return ProgressSnapshot(
            percent=self.percent,
            completed=self.completed,
            total=self.total,
            running=running,
            failed=failed,
            processes=[p.to_dict() for p in self.processes.values()],
            message=self._message(running, failed),
        )

    # ── internals ────────────────────────────────────────────────────────
    def _key_for(self, raw: str) -> str:
        if raw in self._alias:
            return self._alias[raw]
        if ELLIPSIS not in raw:
            self._alias[raw] = raw
            return raw
        # Prefer names already seen in this run, then the static list.
        resolved = resolve_process_name(raw, self.processes.keys()) \
            or resolve_process_name(raw, self.known)
        key = resolved or raw
        self._alias[raw] = key
        return key

    def _message(self, running: List[str], failed: List[str]) -> str:
        head = f"{self.completed}/{self.total} pipeline steps completed"
        if failed:
            return f"{head} · failed: {', '.join(failed)}"
        if running:
            shown = running[:3]
            more = f" (+{len(running) - 3})" if len(running) > 3 else ""
            return f"{head} · running: {', '.join(shown)}{more}"
        return head
