#!/usr/bin/env bash
# The wf-vera results parser lives in the pipeline image (pipelines/wf-vera/vera_parse.py)
# and is re-used verbatim by the backend to re-read result archives
# (backend/app/services/report/vera_parse.py). Fail if the two copies differ.
set -euo pipefail
cd "$(dirname "$0")/.."
if ! cmp -s pipelines/wf-vera/vera_parse.py backend/app/services/report/vera_parse.py; then
    echo "vera_parse.py copies differ — run: cp pipelines/wf-vera/vera_parse.py backend/app/services/report/vera_parse.py" >&2
    diff -u pipelines/wf-vera/vera_parse.py backend/app/services/report/vera_parse.py >&2 || true
    exit 1
fi
echo "vera_parse.py in sync"
