#!/usr/bin/env bash
# Bootstrap the dedicated, single-node kxy rehearsal site.
set -euo pipefail
umask 077
test "$(id -u)" = 0
base=$(cd "$(dirname "$0")/.." && pwd)
settings=$(python3 "$base/helm/site-config.py" "$@")
eval "$settings"
[[ $pg_enabled == 1 ]] || { echo 'PostgreSQL is required in the site values.' >&2; exit 1; }
unit=$ns-volume
socket=$root/postgres-socket
mount=$root/pgdata-mount
test -x /usr/local/bin/juicefs
kubectl get node "$hostname" >/dev/null
if [[ -s "$root/postgres/pgdata/PG_VERSION" && ! -d "$root/workspaces" ]]; then
  echo "Existing database lacks its workspace directory: $root/workspaces. Check the node and restore the matching disk." >&2
  exit 1
fi
install -d -m 700 "$root" "$root/workspaces"
mkdir -p "$mount"
kubectl get ns "$ns" >/dev/null 2>&1 || kubectl create ns "$ns"
if ! kubectl -n "$ns" get secret dsh-postgresql >/dev/null 2>&1; then
  test ! -s "$root/postgres/pgdata/PG_VERSION"
  openssl rand -hex 32 | tr -d '\n' | kubectl -n "$ns" create secret generic dsh-postgresql --from-file=password=/dev/stdin
fi
helm upgrade --install pg-server "$base/helm/pg-server" -n "$ns" --wait \
  --set-string "image=$pg_image" --set-string "pullPolicy=$pull_policy" \
  --set-string "dataParent=$data_parent" --set-string "hostname=$hostname"
db=$(docker ps -q --filter "label=io.kubernetes.pod.namespace=$ns" --filter label=io.kubernetes.container.name=postgres)
test -n "$db"
psql_db() { docker exec -i "$db" psql -X -v ON_ERROR_STOP=1 -U postgres -d dsh "$@"; }
psql_db < "$base/postgres/schema.sql"
if ! kubectl -n "$ns" get secret "$pg_secret" >/dev/null 2>&1; then
  pw=$(openssl rand -hex 32)
  printf 'postgres://dsh_portal:%s@postgres.%s.svc.%s/dsh' "$pw" "$ns" "$cluster_domain" |
    kubectl -n "$ns" create secret generic "$pg_secret" --from-file=url=/dev/stdin
fi
pw=$(kubectl -n "$ns" get secret "$pg_secret" -o jsonpath='{.data.url}' | base64 -d |
  python3 -c 'import sys,urllib.parse as u; print(u.unquote(u.urlsplit(sys.stdin.read()).password))')
[[ $pw =~ ^[0-9a-fA-F]+$ ]]
# Quote the password as a SQL literal using psql, keeping it off the command line.
{ printf "\\set credential '%s'\n" "$pw"; printf "ALTER ROLE dsh_portal PASSWORD :'credential';\n"; } | psql_db
if [[ ! -s "$root/volume.env" ]]; then
  test "$(psql_db -Atc "select to_regclass('public.jfs_setting') is null")" = t
  printf 'META_PASSWORD=%s\n' "$(openssl rand -hex 32)" > "$root/volume.env"
fi
set -a
. "$root/volume.env"
set +a
[[ $META_PASSWORD =~ ^[0-9a-fA-F]+$ ]]
{
  printf "\\set credential '%s'\n" "$META_PASSWORD"
  cat <<'SQL'
DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='dsh_volume') THEN CREATE ROLE dsh_volume LOGIN; END IF; END $$;
ALTER ROLE dsh_volume PASSWORD :'credential';
ALTER ROLE dsh_volume SET search_path=public;
GRANT USAGE,CREATE ON SCHEMA public TO dsh_volume;
SQL
} | psql_db
encoded_socket=${socket//\//%2F}
bucket="localhost/dsh?sslmode=disable&host=$encoded_socket"
meta="postgres://dsh_volume@$bucket"
if [[ $(psql_db -Atc "select to_regclass('public.jfs_setting') is null") = t ]]; then
  ACCESS_KEY=dsh_volume SECRET_KEY="$META_PASSWORD" /usr/local/bin/juicefs format --storage postgres --bucket "$bucket" "$meta" dshpgtest
fi
test "$(psql_db -Atc "select value::jsonb->>'Storage' from jfs_setting where name='format'")" = postgres
unitfile=/etc/systemd/system/$unit.service
cat > "$unitfile" <<UNIT
[Unit]
Description=DSH PostgreSQL-backed application volume (test)
After=network-online.target
StartLimitIntervalSec=0
[Service]
EnvironmentFile=$root/volume.env
ExecStart=/usr/local/bin/juicefs mount --no-usage-report --cache-size 0 -o allow_other ${meta//%/%%} $mount
ExecStop=/bin/fusermount -u $mount
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now "$unit"
for _ in {1..45}; do mountpoint -q "$mount" && break; sleep 1; done
mountpoint -q "$mount"
mkdir -p "$mount/site"
touch "$mount/site/.dsh-pg-volume"
