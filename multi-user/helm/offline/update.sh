#!/usr/bin/env bash
# The distribution places this entry point next to the helm directory.
set -euo pipefail
umask 077
kit=$(cd -- "$(dirname -- "$0")" && pwd -P)
unset DSH_NAMESPACE DSH_RELEASE
if [[ ! -s "$kit/SHA256SUMS" ]]; then
  echo "请从解压后的增量包根目录执行 update.sh。" >&2
  exit 1
fi
(cd "$kit" && sha256sum --quiet -c SHA256SUMS)
exec python3 -IBu "$kit/helm/offline/update.py" "$@"
