#!/usr/bin/env bash
# 一键卸载：删除门户、Nginx、所有用户容器和网络；默认保留数据。
#
# 用法：
#   sudo bash multi-user/scripts/uninstall.sh              # 只删容器，保留数据
#   sudo bash multi-user/scripts/uninstall.sh --yes
#   sudo bash multi-user/scripts/uninstall.sh --purge-data --yes
#   sudo bash multi-user/scripts/uninstall.sh --purge-data --purge-backups --remove-images --yes
set -euo pipefail

DATA_ROOT=${DSH_DATA_ROOT:-/local_data/dsh}
BACKUP_DIR=${DSH_BACKUP_DIR:-/baoyu_ss_data/dsh-backups}
PURGE_DATA=0
PURGE_BACKUPS=0
REMOVE_IMAGES=0
ASSUME_YES=0

for arg in "$@"; do
  case "$arg" in
    --purge-data) PURGE_DATA=1 ;;
    --purge-backups) PURGE_BACKUPS=1 ;;
    --remove-images) REMOVE_IMAGES=1 ;;
    --yes) ASSUME_YES=1 ;;
    *) echo "未知参数：$arg" >&2; exit 1 ;;
  esac
done

log() { printf '\n[uninstall] %s\n' "$*"; }
die() { printf '\n[uninstall] 错误：%s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请以 root 运行：sudo bash $0"
command -v docker >/dev/null 2>&1 || die "未找到 docker"

if [ "$ASSUME_YES" != "1" ]; then
  cat <<EOF
将执行：
  1. 删除 dsh-portal、dsh-nginx、所有 dsh-u-* 容器
  2. 删除 Docker 网络 dsh-net
  3. 数据目录：$( [ "$PURGE_DATA" = "1" ] && echo "删除 $DATA_ROOT" || echo "保留 $DATA_ROOT" )
  4. 备份目录：$( [ "$PURGE_BACKUPS" = "1" ] && echo "删除 $BACKUP_DIR" || echo "保留 $BACKUP_DIR" )
  5. 镜像：$( [ "$REMOVE_IMAGES" = "1" ] && echo "删除 DSH/门户/Nginx 镜像" || echo "保留" )
EOF
  read -r -p "输入 yes 继续：" answer
  [ "$answer" = "yes" ] || die "已取消"
fi

log "删除用户实例容器"
mapfile -t containers < <(docker ps -aq --filter name=dsh-u- || true)
if [ "${#containers[@]}" -gt 0 ]; then
  docker rm -f "${containers[@]}" >/dev/null
fi

log "删除门户与 Nginx 容器"
docker rm -f dsh-portal dsh-nginx >/dev/null 2>&1 || true

log "删除网络"
docker network rm dsh-net >/dev/null 2>&1 || true

if [ "$REMOVE_IMAGES" = "1" ]; then
  log "删除镜像"
  for image in dsh-zhongyou:20261204 dsh-portal:0.1.0 nginx:1.30.8; do
    docker rmi "$image" >/dev/null 2>&1 || true
  done
fi

if [ "$PURGE_DATA" = "1" ]; then
  log "删除数据目录：$DATA_ROOT"
  rm -rf "$DATA_ROOT"
else
  log "数据已保留：$DATA_ROOT"
fi

if [ "$PURGE_BACKUPS" = "1" ]; then
  log "删除备份目录：$BACKUP_DIR"
  rm -rf "$BACKUP_DIR"
else
  log "备份已保留：$BACKUP_DIR"
fi

log "卸载完成"
