#!/usr/bin/env bash
# Internal helper. migrate-snapshot.sh checks that these are private, unused destinations.
set -euo pipefail
umask 077
snapshot=${1:?snapshot}
site=${2:?site}
workspaces=${3:?workspaces}
copy_verified() {
  rsync -a "$@"
  local changes
  changes=$(rsync -anic "$@")
  if [[ -n "$changes" ]]; then
    printf 'Snapshot copy verification failed:\n%s\n' "$changes" >&2
    return 1
  fi
}
# Only session logs move to relational tables. Keep sidecar files in place.
filters=(--exclude=/gateway/users.json --exclude=/gateway/sessions.json --exclude=/gateway/audit.jsonl
  --exclude=/gateway/settings.json --exclude=/gateway/weknora.json --exclude=/gateway/presentation.json
  '--exclude=/users/*/workspace' '--exclude=/users/*/home/sessions/*/*/session.lock'
  '--exclude=/users/*/home/sessions/*/*/session.jsonl' '--exclude=/users/*/home/sessions/*/*/session.jsonl.zstd'
  '--exclude=/users/*/home/sessions/*/*/session.v[1-9]*.jsonl' '--exclude=/users/*/home/sessions/*/*/session.v[1-9]*.jsonl.zstd'
  --exclude=/gateway/launch --exclude=/gateway/pg-users)
copy_verified "${filters[@]}" "$snapshot/" "$site/"
for dir in "$snapshot"/users/*; do
  [[ -d "$dir/workspace" ]] || continue
  owner=$(basename "$dir")
  mkdir -p "$workspaces/$owner"
  copy_verified "$dir/workspace" "$workspaces/$owner/"
done
