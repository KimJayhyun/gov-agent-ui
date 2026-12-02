#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "$project_root"

if [[ ! -x node_modules/.bin/next ]]; then
  npm ci
fi

exec node_modules/.bin/next dev "$@"
