#!/usr/bin/env bash
# Build only. This command never updates a Helm release.
set -euo pipefail
cd "$(dirname "$0")/../.."
docker info >/dev/null
case "$(docker info -f '{{.OSType}}/{{.Architecture}}')" in
  linux/x86_64|linux/amd64) ;;
  *) echo "Use a Linux x86_64 Docker node." >&2; exit 1 ;;
esac
portal=dsh-portal:pg-test-v4
user=dsh-web:chrome75-pg-test-v5
missing=0
for tag in dsh-portal:k8s-v5 dsh-web:chrome75-layout-v7-k8s postgres:17-alpine nginx:alpine; do
  if ! docker image inspect "$tag" >/dev/null 2>&1; then
    echo "Missing local image: $tag"
    missing=1
  fi
done
if ((missing)); then
  [[ -s base-images/tags.tsv ]] || { echo "Transfer the full kit with base-images." >&2; exit 1; }
  # docker load can retag unrelated images, including pause and nginx.
  while IFS=$'\t' read -r tag expected; do
    if actual=$(docker image inspect -f '{{.Id}}' "$tag" 2>/dev/null) && [[ $actual != "$expected" ]]; then
      echo "Refusing to replace $tag. Build on a separate offline Docker host." >&2
      exit 1
    fi
  done < base-images/tags.tsv
  bash helm/load-images.sh base-images
fi
if [[ -f base-images/tags.tsv ]]; then
  for tag in dsh-portal:k8s-v5 dsh-web:chrome75-layout-v7-k8s; do
    expected=$(awk -v tag="$tag" '$1 == tag {print $2}' base-images/tags.tsv)
    [[ $(docker image inspect -f '{{.Id}}' "$tag") == "$expected" ]] || {
      echo "Base image differs from the tested build: $tag" >&2
      exit 1
    }
  done
fi
build() {
  # Restrict the context to the release files. Never send backups or site secrets.
  tar -cf - postgres portal driver scripts/userctl.mjs docker/preview-fix |
    docker build --pull=false --network=none -f "postgres/Dockerfile.$1" -t "$2" -
}
build portal "$portal"
build user "$user"
docker image inspect -f '{{.Id}} {{.RepoTags}}' "$portal" "$user"
