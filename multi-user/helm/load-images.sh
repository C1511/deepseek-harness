#!/usr/bin/env bash
set -euo pipefail
cd "${1:?Supply the exported images directory}"
present() {
  local tag expected actual
  [[ -s tags.tsv ]] || return 1
  while IFS=$'\t' read -r tag expected; do
    actual=$(docker image inspect --format '{{.Id}}' "$tag" 2>/dev/null) || return 1
    [[ "$actual" == "$expected" ]] || return 1
  done < tags.tsv
}
if ! present; then
  sha256sum --check SHA256SUMS
  docker image load -i images.tar.gz
  present || { echo "Loaded images differ from tags.tsv." >&2; exit 1; }
fi
