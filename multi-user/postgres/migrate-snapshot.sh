#!/usr/bin/env bash
# Run on kxy against an immutable snapshot. Start the target portal after import.
set -euo pipefail
umask 077
snapshot=$(realpath -e "${1:?Supply the legacy site snapshot directory}")
shift
base=$(cd "$(dirname "$0")/.." && pwd)
settings=$(python3 "$base/helm/site-config.py" "$@")
eval "$settings"
[[ $pg_enabled == 1 ]] || { echo 'PostgreSQL is required in the site values.' >&2; exit 1; }
site=$root/pgdata-mount/site
test -f "$snapshot/gateway/users.json"
python3 "$base/postgres/check-snapshot.py" "$snapshot"
mountpoint -q "$root/pgdata-mount"
test -f "$site/.dsh-pg-volume"
python3 "$base/helm/preserve-homes.py" --require-empty "$ns"
for target in "$site" "$root/workspaces"; do
  [[ "$snapshot/" != "$target/"* && "$target/" != "$snapshot/"* ]] || { echo 'Snapshot overlaps the destination.' >&2; exit 1; }
done
db=$(docker ps -q --filter "label=io.kubernetes.pod.namespace=$ns" --filter label=io.kubernetes.container.name=postgres)
test "$(docker exec "$db" psql -X -U postgres -d dsh -Atc 'select not exists(select from dsh.accounts union all select from dsh.audit union all select from dsh.settings)')" = t
# The workspace and volume must be from this snapshot on a retry.
receipt=$root/rehearsal/import-source
mkdir -p "$(dirname "$receipt")"
if [[ -f "$receipt" ]]; then
  test "$(cat "$receipt")" = "$snapshot"
else
  test -z "$(find "$site" -mindepth 1 ! -name .dsh-pg-volume -print -quit)"
  test -z "$(ls -A "$root/workspaces")"
  printf '%s\n' "$snapshot" > "$receipt"
fi
bash "$base/postgres/copy-files.sh" "$snapshot" "$site" "$root/workspaces"
docker run --rm --network none --user 0 --entrypoint node \
  -e DSH_DOCKER_IMPORT_ID -v "$base/postgres/import.mjs:/opt/dsh/pg/import.mjs:ro" \
  -v "$root/postgres-socket:/run/pg-migrate" -v "$snapshot:/snapshot:ro" \
  "$user_image" /opt/dsh/pg/import.mjs /snapshot
