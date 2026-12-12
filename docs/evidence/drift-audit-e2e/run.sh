#!/bin/sh
# One live Codex session. Only the project goes into the audit workspace.
set -eu
umask 077
source_dir=$(cd "$(dirname "$0")/project" && pwd)
work=$(mktemp -d)
echo "Report: $work/report.md"
cp -R "$source_dir" "$work/dispatch"
cd "$work/dispatch"
codex exec --ephemeral --sandbox read-only --skip-git-repo-check \
  -o "$work/report.md" 'Use $drift-audit on this project.' </dev/null
test -s "$work/report.md"
diff -ru "$source_dir" .
