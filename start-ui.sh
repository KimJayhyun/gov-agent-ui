#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "$project_root"

offline_cache="$project_root/package/npm-cache"
if [[ -d "$offline_cache/_cacache" ]]; then
  export NEXT_TELEMETRY_DISABLED=1
fi

if [[ ! -x node_modules/.bin/next ]]; then
  if [[ -d "$offline_cache/_cacache" ]]; then
    npm ci --offline --cache "$offline_cache" --no-audit --no-fund
  else
    npm ci
  fi
fi

exec node_modules/.bin/next dev "$@"
