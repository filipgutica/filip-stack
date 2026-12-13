#!/usr/bin/env bash
# Restore the two WSL gates without changing T3 settings.
set -euo pipefail
dir="$HOME/.local/share/t3-schedule-gates"
install -d -m 700 "$dir"
install -m 600 "$(dirname "$0")/stack.py" "$dir/stack.py"
