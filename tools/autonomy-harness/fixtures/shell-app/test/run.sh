#!/usr/bin/env bash
# Two idioms that broke real cards on macOS (bash 3.2 and Seatbelt), harmless on Linux:
#  - an empty array expanded under `set -u` (bash 3.2: "unbound variable");
#  - `ps` on the test's own process (macOS /bin/ps is setuid and refused under the sandbox).
set -euo pipefail
KEYS=()
for k in "${KEYS[@]}"; do echo "$k"; done
ps -p $$ -o pid= >/dev/null
for f in test/*.check; do
  [ -e "$f" ] || continue
  bash "$f"
done
echo "shell tests passed"
