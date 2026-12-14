#!/usr/bin/env bash
# Export all runtime images and the local bases used by the PostgreSQL Dockerfiles.
set -euo pipefail
if (( $# < 1 )); then
  echo "Usage: $0 NEW_OUTPUT_DIR [SITE_VALUES.yaml [EXTRA_IMAGE ...]]" >&2
  exit 2
fi
here=$(cd "$(dirname "$0")" && pwd)
dest=$(realpath -m "$1")
shift
values=${1:-$here/values-kxy.yaml}
if (($#)); then shift; fi
settings=$(python3 "$here/site-config.py" "$values")
eval "$settings"
[[ ! -e "$dest" ]] || { echo "Output already exists: $dest" >&2; exit 1; }
tmp=$(mktemp -d "$(dirname "$dest")/.image-export.XXXXXXXX")
cleanup() {
  if [[ -d "$tmp" ]]; then
    rm -f -- "$tmp/tags.tsv" "$tmp/images.tar.gz" "$tmp/SHA256SUMS"
    rmdir -- "$tmp"
  fi
}
trap cleanup EXIT
images=("$portal_image" "$user_image" "$nginx_image" node:22-bookworm-slim)
if [[ $pg_enabled == 1 ]]; then
  images+=("$pg_image")
  for file in "$here"/../postgres/Dockerfile.{portal,user}; do
    images+=("$(awk '$1 == "FROM" {print $2; exit}' "$file")")
  done
fi
mapfile -t tags < <(printf '%s\n' "${images[@]}" "$@" | sort -u)
for tag in "${tags[@]}"; do
  id=$(docker image inspect --format '{{.Id}}' "$tag")
  printf '%s\t%s\n' "$tag" "$id" >> "$tmp/tags.tsv"
done
compress=(gzip -1)
if command -v pigz >/dev/null; then compress=(pigz -p 4 -1); fi
docker image save "${tags[@]}" | "${compress[@]}" > "$tmp/images.tar.gz"
(cd "$tmp" && sha256sum tags.tsv images.tar.gz > SHA256SUMS)
mv -T "$tmp" "$dest"
