#!/usr/bin/env bash
# Stop writes externally, but keep the existing Pods for the home backup.
set -euo pipefail
umask 077
ns_arg=${1:?Supply the existing namespace}
dest=$(realpath -m "${2:?Supply a NEW backup directory outside the site}")
release=${3:-dsh}
cd "$(dirname "$0")/../.."
unset DSH_NAMESPACE
k() { kubectl -n "$ns_arg" "$@"; }
env_names=$(k get deployment "$release-portal" -o jsonpath='{.spec.template.spec.containers[?(@.name=="portal")].env[*].name}')
[[ " $env_names " == *" DSH_POSTGRES_URL "* ]] || {
  echo "Not a PostgreSQL portal. Do not run an in-place PG upgrade." >&2
  exit 1
}
tmp=$(mktemp)
trap 'rm -f -- "$tmp"' EXIT
helm get values "$release" -n "$ns_arg" --all -o yaml > "$tmp"
settings=$(python3 helm/site-config.py "$tmp")
eval "$settings"
[[ "$pg_enabled" == 1 && "$ns" == "$ns_arg" && "$root" == "$(realpath -e "$root")" ]] || {
  echo "Check the namespace and storage path in the installed Helm values." >&2
  exit 1
}
[[ "$dest/" != "$root/"* && ! -e "$dest" && -d "$root/workspaces" &&
   -f "$root/pgdata-mount/site/.dsh-pg-volume" && -s "$root/volume.env" ]]
mountpoint -q "$root/pgdata-mount"
live=$(k get deploy "$release-portal" -o jsonpath='{.spec.template.spec.containers[?(@.name=="portal")].env[?(@.name=="DSH_WORKSPACE_HOST_PATH")].value}')
[[ "$live" == "$root/workspaces" ]]
db=$(docker ps -q --filter "label=io.kubernetes.pod.namespace=$ns" --filter label=io.kubernetes.container.name=postgres)
[[ "$db" =~ ^[0-9a-f]{12,64}$ ]] || { echo "Expected one local PG container." >&2; exit 1; }
mkdir -m 700 -- "$dest"
cp "$tmp" "$dest/site.yaml"
helm get values pg-server -n "$ns" --all -o yaml > "$dest/pg-server.yaml"
for rel in "$release" pg-server; do
  helm history "$rel" -n "$ns" > "$dest/$rel.history"
done
k get secret "$tls" "$pg_secret" dsh-postgresql -o yaml > "$dest/secrets.yaml"
cp "$root/volume.env" "$dest/"
k get pods -l "app.kubernetes.io/instance=$release,dsh-role=user" -o json > "$dest/pods.json"
python3 -B - "$dest" "$hostname" "$tmp" "$release" <<'PY'
import json, pathlib, subprocess, sys, yaml
sys.path.insert(0, 'helm')
from importlib import import_module
home_source = import_module('preserve-homes').home_source
dest = pathlib.Path(sys.argv[1])
values = yaml.safe_load(pathlib.Path(sys.argv[3]).read_text())
claim = values['storage'].get('existingClaim') or (sys.argv[4] + '-data')
for pod in json.loads((dest/'pods.json').read_text())['items']:
    source = home_source(pod, sys.argv[2], claim)
    if source:
        owner, cid = source
        with (dest/(owner + '-home.tar')).open('xb') as out:
            subprocess.run(['docker', 'cp', '-a', cid + ':/home/node', '-'], stdout=out, check=True)
PY
docker exec "$db" pg_dumpall -U postgres --roles-only > "$dest/roles.sql"
docker exec "$db" pg_dump -U postgres -Fc -d dsh > "$dest/dsh.dump"
docker exec -i "$db" pg_restore -f /dev/null < "$dest/dsh.dump"
docker exec "$db" psql -X -U postgres -d dsh -Atc 'select (select count(*) from dsh.accounts), (select count(*) from dsh.chat_sessions), (select count(*) from dsh.chat_events)' > "$dest/counts.txt"
rsync -aH -- "$root/workspaces/" "$dest/workspaces/"
changes=$(rsync -aHnic -- "$root/workspaces/" "$dest/workspaces/")
[[ -z "$changes" ]] || { echo "Workspace changed during backup." >&2; exit 1; }
(cd "$dest" && sha256sum dsh.dump roles.sql volume.env secrets.yaml site.yaml > SHA256SUMS)
echo "Backup complete: $dest (accounts|sessions|events)"
cat "$dest/counts.txt"
