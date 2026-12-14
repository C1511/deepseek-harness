#!/usr/bin/env bash
set -euo pipefail
site_dir=$(cd "$(dirname "$0")" && pwd)
ns=$1 release=$2 timeout=$3
shift 3
values=()
for file in "$@"; do values+=(-f "$file"); done
helm upgrade --install "$release" "$site_dir/dsh" --namespace "$ns" --create-namespace \
  "${values[@]}" --wait --timeout "$timeout"
kubectl --namespace "$ns" rollout status deployment --selector "app.kubernetes.io/instance=$release,dsh-role=user" --timeout "$timeout"
