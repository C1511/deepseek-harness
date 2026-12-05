#!/usr/bin/env bash
# 迁移导入：解包数据 → 导入旧 deploy.sh → 调用 setup.sh 部署。
#
# 用法（新服务器，在新发布包目录）：
#   sudo bash multi-user/scripts/migrate-import.sh /root/dsh-migration-xxx.tar.gz
#   sudo bash multi-user/scripts/migrate-import.sh --force /root/dsh-migration-xxx.tar.gz
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DATA_ROOT=${DSH_DATA_ROOT:-/local_data/dsh}
FORCE=0
NO_DEPLOY=0
ARCHIVE=''
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --no-deploy) NO_DEPLOY=1 ;;
    *) ARCHIVE=$arg ;;
  esac
done

log() { printf '\n[migrate-import] %s\n' "$*"; }
die() { printf '\n[migrate-import] 错误：%s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请以 root 运行"
[ -n "$ARCHIVE" ] || die "用法：sudo bash $0 [--force] <迁移包>"
[ -r "$ARCHIVE" ] || die "迁移包不可读：$ARCHIVE"
command -v docker >/dev/null 2>&1 || die "未找到 docker"

if [ -d "$DATA_ROOT" ] && [ -n "$(ls -A "$DATA_ROOT" 2>/dev/null || true)" ]; then
  if [ "$FORCE" != "1" ]; then
    die "数据目录非空：$DATA_ROOT。确认覆盖请加 --force（原目录会改名保留）"
  fi
  backup="$DATA_ROOT.before-migrate-$(date +%Y%m%d-%H%M%S)"
  log "备份现有数据目录到：$backup"
  mv "$DATA_ROOT" "$backup"
fi

log "解包到：$DATA_ROOT"
mkdir -p "$DATA_ROOT"
tar xzf "$ARCHIVE" -C "$DATA_ROOT"

if [ -f "$DATA_ROOT/deploy.sh" ]; then
  cp -a "$ROOT_DIR/deploy/deploy.sh" "$ROOT_DIR/deploy/deploy.sh.bak-$(date +%Y%m%d-%H%M%S)" 2>/dev/null || true
  mv "$DATA_ROOT/deploy.sh" "$ROOT_DIR/deploy/deploy.sh"
  chmod +x "$ROOT_DIR/deploy/deploy.sh"
  log "已导入旧 deploy.sh 配置"
fi

if [ -d "$DATA_ROOT/tls" ]; then
  mkdir -p /etc/nginx/tls
  cp -a "$DATA_ROOT/tls/." /etc/nginx/tls/
  rm -rf "$DATA_ROOT/tls"
  log "已恢复宿主机 Nginx 证书到 /etc/nginx/tls"
fi

SETUP="$ROOT_DIR/../setup.sh"
[ -f "$SETUP" ] || SETUP="$ROOT_DIR/scripts/setup.sh"
if [ "$NO_DEPLOY" = "1" ]; then
  log "已完成数据与配置导入，未执行部署"
  log "如需修改域名/证书，请编辑：$ROOT_DIR/deploy/deploy.sh"
  log "然后执行：sudo bash $SETUP"
  exit 0
fi
log "执行部署：$SETUP"
exec bash "$SETUP"
