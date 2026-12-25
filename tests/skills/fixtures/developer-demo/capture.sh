#!/usr/bin/env bash
# Records session.txt from the installed wtree in a throwaway repository with
# one worktree already in main and one with new work. Usage: capture.sh > session.txt
# Needs Git, wtree and util-linux script. Leaves its temporary folder for you to inspect.
set -euo pipefail
demo=$(mktemp -d)
export HOME="$demo" GIT_CONFIG_GLOBAL="$demo/.gitconfig" NO_COLOR=1
{
  git config --global user.name Demo
  git config --global user.email demo@example.com
  git config --global init.defaultBranch main
  git init -q "$demo/api"
  cd "$demo/api"
  git commit -q --allow-empty -m init
  wtree --no-pr new fix/login --no-fetch
  wtree --no-pr new feat/search --no-fetch
  git -C "$demo/.wtree/api/feat/search" commit -q --allow-empty -m search
} >&2

run() {
  printf '$ %s\n' "$1"
  # A pseudo-terminal keeps the output a person would see. Only its carriage returns go.
  timeout 20 script -qec "stty cols 80; $1" /dev/null </dev/null | tr -d '\r'
}
run "wtree --version"
run "wtree --no-pr"
run "wtree --no-pr clean --merged --yes"
run "wtree --no-pr"
