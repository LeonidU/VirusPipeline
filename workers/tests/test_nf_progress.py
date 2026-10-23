"""Unit tests for the Nextflow console progress tracker.

Run from the workers/ directory:
    python -m pytest tests/test_nf_progress.py -q
or without pytest:
    python -m unittest tests.test_nf_progress
"""

import importlib.util
import pathlib
import sys
import unittest

# nf_progress has no dependencies, but importing it through the package would
# pull in app.executor.pipeline_executor (settings, SQLAlchemy, minio …).
# Load it straight from the file so the test runs anywhere.
_MODULE_PATH = pathlib.Path(__file__).resolve().parents[1] / "app" / "executor" / "nf_progress.py"
_spec = importlib.util.spec_from_file_location("nf_progress", _MODULE_PATH)
nf_progress = importlib.util.module_from_spec(_spec)
sys.modules["nf_progress"] = nf_progress  # dataclasses need the module registered
_spec.loader.exec_module(nf_progress)

KNOWN_WF_VERA_PROCESSES = nf_progress.KNOWN_WF_VERA_PROCESSES
NextflowProgressTracker = nf_progress.NextflowProgressTracker
resolve_process_name = nf_progress.resolve_process_name

# Verbatim console output of a running job (Nextflow 26.x, names shortened).
SAMPLE_NEW_FORMAT = """\
[3f/4ae389] VER…TQC_RAW (SRR16914718_run1) | 1 of 1 ✔
[8a/7335ab] VER…EN2_RAW (SRR16914718_run1) | 0 of 1
[19/e82949] VERA:FASTP (SRR16914718_run1)  | 1 of 1 ✔
[-        ] VERA:FASTQC_TRIMMED            | 0 of 1
[-        ] VERA:CAT_FASTQ                 | 0 of 1
[-        ] VERA:KRAKEN2_CLEAN             -
[-        ] VERA:SPADES                    -
[-        ] VERA:SEQKIT_SEQ                -
[-        ] VERA:SEQKIT_TRANSLATE          -
[-        ] VERA:MMSEQS_VIRAL_PRESCREEN    -
[-        ] VERA:MMSEQS_PROTEINS           -
[-        ] VER…RSE_MMSEQS_PROTEIN_RESULTS -
[-        ] VERA:SEQKIT_GREP_FOR_NUCL      -
[-        ] VERA:MMSEQS_NUCLEOTIDES        -
[-        ] VER…_MMSEQS_NUCLEOTIDE_RESULTS -
[-        ] VER…PREPARE_VARIANT_REFERENCES -
[-        ] VER…LING:VARIANT_BOWTIE2_BUILD -
[-        ] VER…LING:VARIANT_BOWTIE2_ALIGN -
[-        ] VER…ANT_CALLING:VARIANT_BAM_QC -
[-        ] VER…ARIANT_CALLING:LOFREQ_CALL -
"""

SAMPLE_OLD_FORMAT = """\
N E X T F L O W  ~  version 23.10.1
Launching `main.nf` [sick_wiles] DSL2 - revision: abc123
[3f/4ae389] process > VERA:FASTQC_RAW (s1) [100%] 1 of 1 ✔
[8a/7335ab] process > VERA:KRAKEN2_RAW (s1) [  0%] 0 of 1
[-        ] process > VERA:FASTP            -
"""


class ResolveNameTests(unittest.TestCase):
    def test_unique_match(self):
        self.assertEqual(
            resolve_process_name("VER…TQC_RAW", KNOWN_WF_VERA_PROCESSES),
            "VERA:FASTQC_RAW",
        )
        self.assertEqual(
            resolve_process_name("VER…ARIANT_CALLING:LOFREQ_CALL", KNOWN_WF_VERA_PROCESSES),
            "VERA:VARIANT_CALLING:LOFREQ_CALL",
        )

    def test_full_name_passthrough(self):
        self.assertEqual(resolve_process_name("VERA:FASTP", []), "VERA:FASTP")

    def test_ambiguous_returns_none(self):
        # "_BUILD" suffix matches several bowtie2 build processes
        self.assertIsNone(resolve_process_name("VER…_BUILD", KNOWN_WF_VERA_PROCESSES))

    def test_known_list_has_no_duplicates(self):
        self.assertEqual(len(KNOWN_WF_VERA_PROCESSES), len(set(KNOWN_WF_VERA_PROCESSES)))


class TrackerNewFormatTests(unittest.TestCase):
    def setUp(self):
        self.tracker = NextflowProgressTracker()
        self.tracker.feed_many(SAMPLE_NEW_FORMAT.splitlines())

    def test_counts(self):
        self.assertEqual(self.tracker.total, 20)
        self.assertEqual(self.tracker.completed, 2)
        self.assertEqual(self.tracker.percent, 10)

    def test_shortened_names_resolved(self):
        names = [p.name for p in self.tracker.processes.values()]
        self.assertIn("VERA:FASTQC_RAW", names)
        self.assertIn("VERA:KRAKEN2_RAW", names)
        self.assertIn("VERA:PARSE_MMSEQS_PROTEIN_RESULTS", names)
        self.assertIn("VERA:PARSE_MMSEQS_NUCLEOTIDE_RESULTS", names)
        self.assertIn("VERA:VARIANT_CALLING:PREPARE_VARIANT_REFERENCES", names)
        self.assertIn("VERA:VARIANT_CALLING:VARIANT_BAM_QC", names)
        self.assertNotIn("…", "".join(names))

    def test_statuses(self):
        snap = self.tracker.snapshot()
        by_name = {p["name"]: p for p in snap.processes}
        self.assertEqual(by_name["FASTQC_RAW"]["status"], "completed")
        self.assertEqual(by_name["FASTP"]["status"], "completed")
        self.assertEqual(by_name["KRAKEN2_RAW"]["status"], "running")
        self.assertEqual(by_name["FASTQC_TRIMMED"]["status"], "running")
        self.assertEqual(by_name["SPADES"]["status"], "pending")
        self.assertEqual(by_name["VARIANT_CALLING:LOFREQ_CALL"]["status"], "pending")
        self.assertEqual(by_name["FASTQC_RAW"]["tag"], "SRR16914718_run1")

    def test_snapshot_message_and_order(self):
        snap = self.tracker.snapshot()
        self.assertEqual(snap.percent, 10)
        self.assertEqual(snap.running, ["KRAKEN2_RAW", "FASTQC_TRIMMED", "CAT_FASTQ"])
        self.assertTrue(snap.message.startswith("2/20 pipeline steps completed"))
        self.assertIn("KRAKEN2_RAW", snap.message)
        # pipeline order is preserved
        self.assertEqual(snap.processes[0]["name"], "FASTQC_RAW")
        self.assertEqual(snap.processes[-1]["name"], "VARIANT_CALLING:LOFREQ_CALL")

    def test_progress_advances_on_repeated_lines(self):
        self.tracker.feed("[8a/7335ab] VER…EN2_RAW (SRR16914718_run1) | 1 of 1 ✔")
        self.assertEqual(self.tracker.completed, 3)
        self.assertEqual(self.tracker.percent, 15)
        # a later full-name line for the same process must not create a duplicate
        self.tracker.feed("[8a/7335ab] VERA:KRAKEN2_RAW (SRR16914718_run1) | 1 of 1 ✔")
        self.assertEqual(self.tracker.total, 20)

    def test_multi_task_process_partial(self):
        self.tracker.feed("[aa/bbbbbb] VERA:SPADES (s2) | 1 of 3")
        p = self.tracker.processes["VERA:SPADES"]
        self.assertEqual((p.done, p.total, p.status), (1, 3, "running"))
        self.assertEqual(self.tracker.completed, 2)
        self.tracker.feed("[aa/bbbbbb] VERA:SPADES (s3) | 3 of 3 ✔")
        self.assertEqual(self.tracker.processes["VERA:SPADES"].status, "completed")

    def test_failed_process(self):
        self.tracker.feed("[cc/dddddd] VERA:SPADES (s1) | 0 of 1, failed: 1 ✘")
        snap = self.tracker.snapshot()
        self.assertIn("SPADES", snap.failed)
        self.assertIn("failed: SPADES", snap.message)

    def test_completion_marker(self):
        self.assertIsNone(self.tracker.workflow_finished)
        self.tracker.feed("Pipeline completed successfully")
        self.assertTrue(self.tracker.workflow_finished)


class TrackerRobustnessTests(unittest.TestCase):
    def test_old_format(self):
        t = NextflowProgressTracker()
        t.feed_many(SAMPLE_OLD_FORMAT.splitlines())
        self.assertEqual(t.total, 3)
        self.assertEqual(t.completed, 1)
        self.assertEqual(t.percent, 33)

    def test_ansi_escapes_and_cr_are_ignored(self):
        t = NextflowProgressTracker()
        t.feed("\x1b[2K\r[19/e82949] VERA:FASTP (s1)  | 1 of 1 \x1b[32m✔\x1b[0m\r\n")
        self.assertEqual(t.completed, 1)

    def test_non_process_lines(self):
        t = NextflowProgressTracker()
        for line in ("", "executor >  local (3)", "[wf-vera][2026-10-23] Launching Nextflow pipeline …",
                     "WARN: some warning [abc]", "Completed at: 23-Oct-2026 12:00:00"):
            self.assertFalse(t.feed(line))
        self.assertEqual(t.total, 0)
        self.assertEqual(t.percent, 0)

    def test_unresolvable_short_name_is_stable(self):
        t = NextflowProgressTracker(known_processes=[])
        t.feed("[-        ] XYZ…ABC -")
        t.feed("[aa/bbbbbb] XYZ…ABC (s1) | 1 of 1 ✔")
        self.assertEqual(t.total, 1)
        self.assertEqual(t.completed, 1)


if __name__ == "__main__":
    unittest.main()
