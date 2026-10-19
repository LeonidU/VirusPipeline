# backend/app/core/filesize.py
"""
Human-readable file sizes.

The upload limit is configured once, in the project-root ``.env``::

    MAX_UPLOAD_SIZE=500 MB

and read back from there everywhere else (backend settings, the API that the
frontend asks, and the nginx body limit derived by the frontend image at start).
This module is the single parser/formatter for that value so every consumer
agrees on what "500 MB" means.

Units are binary (1 MB = 1024 * 1024 bytes), matching nginx's ``500M`` and the
convention the project has used so far. ``MB`` and ``MiB`` are accepted as
synonyms; a bare integer is bytes.
"""

import re
from typing import Union

_UNITS = {
    "": 1,
    "B": 1,
    "K": 1024,
    "KB": 1024,
    "KIB": 1024,
    "M": 1024**2,
    "MB": 1024**2,
    "MIB": 1024**2,
    "G": 1024**3,
    "GB": 1024**3,
    "GIB": 1024**3,
    "T": 1024**4,
    "TB": 1024**4,
    "TIB": 1024**4,
}

_SIZE_RE = re.compile(r"^\s*(\d+(?:[.,]\d+)?)\s*([A-Za-z]*)\s*$")


def parse_size(value: Union[str, int, float]) -> int:
    """
    Parse ``"500 MB"``, ``"3GB"``, ``"1.5 GiB"``, ``"524288000"`` or an int
    into a number of bytes.

    Raises ``ValueError`` for anything it does not understand, so a typo in
    ``.env`` fails at startup instead of silently becoming 0.
    """
    if isinstance(value, bool):
        raise ValueError(f"Not a file size: {value!r}")
    if isinstance(value, (int, float)):
        if value < 0:
            raise ValueError(f"File size must be non-negative: {value!r}")
        return int(value)

    match = _SIZE_RE.match(str(value))
    if not match:
        raise ValueError(f"Cannot parse file size: {value!r} (expected e.g. '500 MB', '3 GB', or bytes)")

    number, unit = match.groups()
    unit = unit.upper()
    if unit not in _UNITS:
        raise ValueError(f"Unknown size unit {unit!r} in {value!r} (use B, KB, MB, GB, TB)")

    return int(float(number.replace(",", ".")) * _UNITS[unit])


def format_size(num_bytes: int) -> str:
    """
    Format bytes for messages: ``524288000 -> "500 MB"``, ``3221225472 -> "3 GB"``,
    ``1610612736 -> "1.5 GB"``. Whole numbers are shown without decimals.
    """
    if num_bytes < 0:
        raise ValueError(f"File size must be non-negative: {num_bytes!r}")

    size = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024 or unit == "TB":
            break
        size /= 1024

    if unit == "B" or size == int(size):
        return f"{int(size)} {unit}"
    return f"{size:.1f} {unit}"
