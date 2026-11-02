"""
Fetch a job's wf_vera_results.tar.gz from object storage and extract it safely.

Everything the report needs (taxonomy tables, pivot, variants) is in the archive;
the loose objects next to it are only a subset. The extracted tree is parsed with
the same `vera_parse` the pipeline image uses, so a report re-reads old jobs the
same way a fresh run would have written results.json.
"""

from __future__ import annotations

import logging
import os
import shutil
import tarfile
import tempfile
from typing import List, Optional

logger = logging.getLogger(__name__)

ARCHIVE_NAME = "wf_vera_results.tar.gz"
MAX_ARCHIVE_BYTES = 4 * 1024 ** 3  # refuse to unpack anything bigger


def find_archive(objects: List[str]) -> Optional[str]:
    return next((o for o in objects if o.split("/")[-1] == ARCHIVE_NAME), None)


def _safe_members(tar: tarfile.TarFile, dest: str):
    base = os.path.realpath(dest)
    for m in tar.getmembers():
        if not (m.isfile() or m.isdir()):
            continue  # no symlinks/devices from an archive
        target = os.path.realpath(os.path.join(dest, m.name))
        if not target.startswith(base + os.sep):
            logger.warning("report: skipping archive member outside target: %s", m.name)
            continue
        yield m


class ExtractedArchive:
    """Context manager: downloads + extracts, removes the temp dir on exit."""

    def __init__(self, client, bucket: str, object_name: str):
        self.client, self.bucket, self.object_name = client, bucket, object_name
        self.dir: Optional[str] = None

    def __enter__(self) -> str:
        self.dir = tempfile.mkdtemp(prefix="pandora-report-")
        tar_path = os.path.join(self.dir, ARCHIVE_NAME)
        st = self.client.stat_object(self.bucket, self.object_name)
        if st.size and st.size > MAX_ARCHIVE_BYTES:
            raise ValueError(f"results archive too large ({st.size} bytes)")
        self.client.fget_object(self.bucket, self.object_name, tar_path)
        out = os.path.join(self.dir, "tree")
        os.makedirs(out)
        with tarfile.open(tar_path, "r:gz") as tar:
            tar.extractall(out, members=_safe_members(tar, out))
        os.remove(tar_path)
        return out

    def __exit__(self, *exc) -> None:
        if self.dir:
            shutil.rmtree(self.dir, ignore_errors=True)
