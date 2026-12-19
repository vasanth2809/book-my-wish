#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -x .venv-demo/bin/python ]]; then
  python3.12 -m venv .venv-demo
fi
if ! cmp -s tests/requirements.txt .venv-demo/.installed-versions; then
  .venv-demo/bin/python -m pip install -q -r tests/requirements.txt
  cp tests/requirements.txt .venv-demo/.installed-versions
fi
if [[ ! -x node_modules/.bin/vite ]]; then
  npm ci
fi
npm run build -- --logLevel warn
exec .venv-demo/bin/python -u tests/rehearsal.py "$@"
