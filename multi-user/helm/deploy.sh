#!/usr/bin/env bash
set -euo pipefail
site_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
release=${DSH_RELEASE:-dsh}
timeout=${DSH_DEPLOY_TIMEOUT:-10m}
files=()
snapshot=
from_docker=0
while (($#)); do
  case "$1" in
    --migrate) snapshot=$(realpath -e "${2:?--migrate requires a snapshot directory}"); shift 2 ;;
    --upgrade-from-docker) from_docker=1; shift ;;
    --help|-h) echo 'Usage: deploy.sh [--upgrade-from-docker | --migrate LEGACY_SNAPSHOT] [SITE_VALUES.yaml [OVERRIDE.yaml ...]]'; exit ;;
    -*) echo "Unknown option: $1" >&2; exit 2 ;;
    *) files+=("$1"); shift ;;
  esac
done
if ((${#files[@]} == 0)); then files=("$site_dir/values-kxy.yaml"); fi
settings=$(python3 "$site_dir/site-config.py" "${files[@]}")
eval "$settings"
if ((from_docker)) && [[ $pg_enabled != 1 || -n "$snapshot" ]]; then
  echo '--upgrade-from-docker requires PostgreSQL and discovers its own snapshot.' >&2; exit 2
fi
if [[ $pg_enabled == 1 ]]; then
  exec 8>"/run/lock/dsh-deploy-$ns.lock"
  flock -n 8 || { echo "A deployment is in progress in $ns." >&2; exit 1; }
  if ((from_docker)); then
    exec 9>/run/lock/dsh-upgrade-from-docker.lock
    flock -n 9 || { echo 'Another Docker upgrade is running.' >&2; exit 1; }
  elif [[ -f "$root/docker-upgrade/state.json" && ! -f "$root/docker-upgrade/complete" ]]; then
    echo 'Resume the unfinished migration with --upgrade-from-docker.' >&2; exit 1
  fi
fi
if [[ -n "$snapshot" ]]; then
  [[ $pg_enabled == 1 && -f "$snapshot/gateway/users.json" ]] || { echo 'Migration requires PostgreSQL values and a legacy site snapshot containing gateway/users.json.' >&2; exit 1; }
  if helm status "$release" -n "$ns" >/dev/null 2>&1; then
    echo "Release $ns/$release is already installed. To update it, run without --migrate." >&2; exit 1
  fi
fi
if [[ $pg_enabled == 1 ]]; then
  # Check the HTTPS port before provisioning a new database on a shared node.
  services=$(kubectl get services -A -o json)
  occupied=$(python3 -c 'import json,sys
ns,svc,port=sys.argv[1:]
for s in json.load(sys.stdin)["items"]:
    m=s["metadata"]
    if (m["namespace"],m["name"]) != (ns,svc) and any(str(p.get("nodePort"))==port for p in s["spec"].get("ports",[])):
        print(m["namespace"]+"/"+m["name"])' "$ns" "$release-portal" "$node_port" <<< "$services")
  [[ -z "$occupied" ]] || { echo "NodePort $node_port belongs to $occupied. Set nodePort and publicOrigin for the new site." >&2; exit 1; }
  if ((!from_docker)); then
    kubectl -n "$ns" get secret "$tls" >/dev/null || { echo "Create TLS Secret $tls in namespace $ns before installation." >&2; exit 1; }
  fi
fi
if [[ -d "$site_dir/../images" ]]; then
  bash "$site_dir/load-images.sh" "$site_dir/../images"
fi
if [[ "$pull_policy" == Never ]]; then
  required=("$portal_image" "$nginx_image" "$user_image")
  if [[ $pg_enabled == 1 ]]; then required+=("$pg_image"); fi
  for tag in "${required[@]}"; do
    docker image inspect "$tag" >/dev/null || { echo "Required offline image is missing: $tag" >&2; exit 1; }
  done
fi
if [[ $pg_enabled == 1 ]]; then
  python3 "$site_dir/preserve-homes.py" "$ns" "$release" "$root" "$hostname"
fi
if ((from_docker)); then
  exec python3 "$site_dir/upgrade-from-docker.py" "$ns" "$root" "$release" "$timeout" "$tls" "$slots" "${files[@]}"
fi
if [[ $pg_enabled == 1 ]]; then
  bash "$site_dir/../postgres/prepare-site.sh" "${files[@]}"
  if [[ -n "$snapshot" ]]; then bash "$site_dir/../postgres/migrate-snapshot.sh" "$snapshot" "${files[@]}"; fi
fi
exec bash "$site_dir/rollout.sh" "$ns" "$release" "$timeout" "${files[@]}"
