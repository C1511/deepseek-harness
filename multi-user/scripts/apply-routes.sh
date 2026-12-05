#!/usr/bin/env bash
# 账号增删后更新 Nginx 容器的用户路由并平滑 reload。
# 校验不通过时恢复上一版路由，在线服务继续使用旧配置。
# 用法（宿主机 root）：bash multi-user/scripts/apply-routes.sh
set -euo pipefail

DATA_ROOT=${DSH_DATA_ROOT:-/local_data/dsh}
PORTAL_CONTAINER=${DSH_PORTAL_CONTAINER:-dsh-portal}
NGINX_CONTAINER=${DSH_NGINX_CONTAINER:-dsh-nginx}
ROUTES_DIR="$DATA_ROOT/nginx/snippets"
ROUTES_FILE="$ROUTES_DIR/dsh-routes.conf"
NEXT_FILE=''
BACKUP_FILE=''

log() { printf '[routes] %s\n' "$*"; }
die() { printf '[routes] 错误：%s\n' "$*" >&2; exit 1; }
cleanup() {
  [ -z "$NEXT_FILE" ] || rm -f "$NEXT_FILE" || true
  [ -z "$BACKUP_FILE" ] || rm -f "$BACKUP_FILE" || true
}
trap cleanup EXIT

[ "$(id -u)" -eq 0 ] || die "请以 root 运行：sudo bash $0"
docker inspect "$PORTAL_CONTAINER" >/dev/null 2>&1 || die "门户容器不存在：$PORTAL_CONTAINER"
[ "$(docker inspect -f '{{.State.Running}}' "$NGINX_CONTAINER" 2>/dev/null || true)" = "true" ] \
  || die "Nginx 容器未运行：$NGINX_CONTAINER"
[ -f "$ROUTES_FILE" ] || die "路由文件不存在：$ROUTES_FILE，请先执行 multi-user/deploy/install.sh"

# 临时文件与正式路由放在同一目录，供门户容器按相同路径写入
NEXT_FILE=$(mktemp "$ROUTES_DIR/.dsh-routes.next.XXXXXX")
BACKUP_FILE=$(mktemp "$ROUTES_DIR/.dsh-routes.backup.XXXXXX")
cp "$ROUTES_FILE" "$BACKUP_FILE"

log "生成路由：$ROUTES_FILE"
# 数据目录整体挂载进门户容器，宿主路径在容器内一致
docker exec "$PORTAL_CONTAINER" node /app/scripts/routes.mjs \
  --data-root "$DATA_ROOT" --out "$NEXT_FILE"
chmod 644 "$NEXT_FILE"
mv -f "$NEXT_FILE" "$ROUTES_FILE"
NEXT_FILE=''

if ! docker exec "$NGINX_CONTAINER" nginx -t; then
  log "新路由未通过校验，恢复上一版"
  cp "$BACKUP_FILE" "$ROUTES_FILE"
  docker exec "$NGINX_CONTAINER" nginx -t \
    || die "上一版路由恢复后仍未通过校验，请检查 $DATA_ROOT/nginx 下的公共配置"
  die "本次未重载，Nginx 继续使用上一版路由"
fi

docker exec "$NGINX_CONTAINER" nginx -s reload
log "完成，Nginx 已平滑重载"
