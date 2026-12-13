#!/usr/bin/env bash
# Usage: commit-as-bot.sh <message> <file>...
# Commits the given files as github-actions[bot] and pushes them to main. Called by
# publish.yml and maintain.yml. A push made with GITHUB_TOKEN does not start a workflow run.
set -euo pipefail

message=$1
shift

git add -- "$@"
if git diff --cached --quiet; then
  echo "Nothing to commit."
  exit 0
fi

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git commit --quiet -m "$message"

for attempt in 1 2 3; do
  if git push --quiet origin HEAD:main; then
    exit 0
  fi
  # main moved during the run. People never edit the bot's files, so the rebase is clean.
  git pull --quiet --rebase origin main
done

echo "::error::Could not push to main after 3 attempts."
exit 1
