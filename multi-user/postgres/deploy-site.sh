#!/usr/bin/env bash
set -euo pipefail
deploy=$(cd "$(dirname "$0")/../helm" && pwd)/deploy.sh
if [[ $# -gt 1 ]]; then echo "Usage: $0 [LEGACY_SNAPSHOT]" >&2; exit 2; fi
if [[ $# -eq 1 ]]; then exec bash "$deploy" --migrate "$1"; fi
exec bash "$deploy"
