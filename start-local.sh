#!/usr/bin/env bash
set -euo pipefail
# Give each launcher a process group so cleanup also reaches its children.
set -m

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
mock_output="$(mktemp)"
mock_pid=
ui_pid=

cleanup() {
  if [[ -n "$ui_pid" ]]; then
    kill -- "-$ui_pid" 2>/dev/null || true
  fi
  if [[ -n "$mock_pid" ]]; then
    kill -- "-$mock_pid" 2>/dev/null || true
  fi
  if [[ -n "$ui_pid" ]]; then
    wait "$ui_pid" 2>/dev/null || true
  fi
  if [[ -n "$mock_pid" ]]; then
    wait "$mock_pid" 2>/dev/null || true
  fi
  rm -f -- "$mock_output"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export CHAT_DB_PATH=data/chat-local.sqlite3
export DISABLE_LEGACY_IMPORT=1
export CLOVA_API_KEY=test-key
export CLOVA_AGENT_SLUG=test-agent
export CLOVA_AGENTS='[]'
"$project_root/start-test-agent.sh" --port 0 --additional-agent-slug test-documents >"$mock_output" &
mock_pid=$!

while ! read -r mock_line <"$mock_output"; do
  if ! kill -0 "$mock_pid" 2>/dev/null; then
    cat "$mock_output" >&2
    printf '%s\n' "Mock agent exited before it was ready." >&2
    exit 1
  fi
  sleep 0.1
done

if [[ ! "$mock_line" =~ (http://127\.0\.0\.1:[0-9]+)$ ]]; then
  printf '%s\n' "Could not read the mock agent address: $mock_line" >&2
  exit 1
fi
export CLOVA_API_BASE_URL="${BASH_REMATCH[1]}"
printf '%s\n' "$mock_line"

"$project_root/start-ui.sh" "$@" &
ui_pid=$!
wait "$ui_pid"
