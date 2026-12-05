#!/usr/bin/env bash
# 迁移导出：停止服务 → 打包数据与 deploy.sh → 恢复门户/Nginx。
#
# 用法（旧服务器）：
#   sudo bash multi-user/scripts/migrate-export.sh [输出文件]
#   sudo bash multi-user/scripts/migrate-export.sh --yes /root/dsh-migration.tar.gz
#
# 说明：
#   - tar 默认排除每个用户的 pnpm-store / pnpm-cache 缓存
#   - 导出后自动重新启动 dsh-portal、dsh-nginx；用户容器保持停止，
#     用户下次访问时会自动拉起
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DATA_ROOT=${DSH_DATA_ROOT:-/local_data/dsh}
OUT=${DSH_MIGRATION_OUT:-/root/dsh-migration-$(date +%Y%m%d-%H%M).tar.gz}
ASSUME_YES=0
args=()
for arg in "$@"; do
  case "$arg" in
    --yes) ASSUME_YES=1 ;;
    *) args+=("$arg") ;;
  esac
done
[ "${#args[@]}" -gt 0 ] && OUT=${args[0]}

log() { printf '\n[migrate-export] %s\n' "$*"; }
die() { printf '\n[migrate-export] 错误：%s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请以 root 运行"
command -v docker >/dev/null 2>&1 || die "未找到 docker"
[ -d "$DATA_ROOT" ] || die "数据目录不存在：$DATA_ROOT"

if [ "$ASSUME_YES" != "1" ]; then
  cat <<EOF
将停止 dsh-portal、dsh-nginx 和所有 dsh-u-* 容器，导出：
  $OUT
导出完成后会重新启动门户和 Nginx，用户容器保持停止。
EOF
  read -r -p "输入 yes 继续：" answer
  [ "$answer" = "yes" ] || die "已取消"
fi

umask 077
portal_was_running=0
nginx_was_running=0
docker inspect -f '{{.State.Running}}' dsh-portal 2>/dev/null | grep -q true && portal_was_running=1 || true
docker inspect -f '{{.State.Running}}' dsh-nginx 2>/dev/null | grep -q true && nginx_was_running=1 || true

restore_services() {
  [ "$portal_was_running" = "1" ] && docker start dsh-portal >/dev/null 2>&1 || true
  [ "$nginx_was_running" = "1" ] && docker start dsh-nginx >/dev/null 2>&1 || true
}
trap restore_services EXIT

log "停止服务"
mapfile -t containers < <(docker ps -q --filter name=dsh-u- || true)
[ "${#containers[@]}" -gt 0 ] && docker stop "${containers[@]}" >/dev/null 2>&1 || true
docker stop dsh-portal dsh-nginx >/dev/null 2>&1 || true

log "打包数据：$DATA_ROOT"
tar_args=(
  --exclude='*/pnpm-store'
  --exclude='*/pnpm-cache'
  -C "$DATA_ROOT" .
)
[ -f "$ROOT_DIR/deploy/deploy.sh" ] && tar_args+=(-C "$ROOT_DIR/deploy" deploy.sh)
[ -d /etc/nginx/tls ] && tar_args+=(-C /etc/nginx tls)

tar czf "$OUT" "${tar_args[@]}"
chmod 600 "$OUT"

log "导出完成：$OUT"
log "大小：$(du -h "$OUT" | cut -f1)"
log "门户和 Nginx 已恢复；用户容器保持停止"
