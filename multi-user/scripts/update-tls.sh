#!/usr/bin/env bash
# 更换平台 TLS 证书：备份旧证书 → 安装新证书 → nginx -t → reload。
# 校验不通过时恢复旧证书，在线服务继续使用旧证书。
# 用法（宿主机 root）：bash multi-user/scripts/update-tls.sh <证书文件> <私钥文件>
set -euo pipefail

DATA_ROOT=${DSH_DATA_ROOT:-/local_data/dsh}
NGINX_CONTAINER=${DSH_NGINX_CONTAINER:-dsh-nginx}
TLS_DIR="$DATA_ROOT/nginx/tls"
CERT_SRC=${1:-}
KEY_SRC=${2:-}
BACKUP_DIR=''

log() { printf '[tls] %s\n' "$*"; }
die() { printf '[tls] 错误：%s\n' "$*" >&2; exit 1; }
trap '[ -z "$BACKUP_DIR" ] || rm -rf "$BACKUP_DIR" || true' EXIT

# 来源与目标是同一个文件时（直接覆盖了已安装的证书）只修正权限
put() {
  if [ "$1" -ef "$2" ]; then chmod "$3" "$2"; else install -m "$3" "$1" "$2"; fi
}

# 证书的主题与到期时间；宿主机没有 openssl 时输出为空
cert_info() {
  if command -v openssl >/dev/null 2>&1; then
    openssl x509 -noout -subject -enddate -in "$1" 2>/dev/null | tr '\n' ' '
  fi
}

[ "$(id -u)" -eq 0 ] || die "请以 root 运行：sudo bash $0 <证书文件> <私钥文件>"
[ -n "$CERT_SRC" ] && [ -n "$KEY_SRC" ] || die "用法：sudo bash $0 <证书文件> <私钥文件>"
[ -r "$CERT_SRC" ] || die "证书不可读：$CERT_SRC"
[ -r "$KEY_SRC" ] || die "私钥不可读：$KEY_SRC"
[ -f "$TLS_DIR/server.crt" ] && [ -f "$TLS_DIR/server.key" ] \
  || die "未找到已安装的证书，请先执行 multi-user/deploy/install.sh"
[ "$(docker inspect -f '{{.State.Running}}' "$NGINX_CONTAINER" 2>/dev/null || true)" = "true" ] \
  || die "Nginx 容器未运行：$NGINX_CONTAINER"

# nginx -t 不检查有效期：过期证书装上后浏览器会直接拒绝访问，这里提前拦下
if command -v openssl >/dev/null 2>&1; then
  if ! CERT_INFO=$(openssl x509 -noout -subject -enddate -in "$CERT_SRC" 2>/dev/null); then
    die "无法解析证书文件，应为 PEM 格式的证书（不是私钥）：$CERT_SRC"
  fi
  openssl x509 -noout -checkend 0 -in "$CERT_SRC" >/dev/null 2>&1 \
    || die "证书已过期：$(printf '%s' "$CERT_INFO" | tr '\n' ' ')"
fi

BACKUP_DIR=$(mktemp -d "$TLS_DIR/.backup.XXXXXX")
cp "$TLS_DIR/server.crt" "$TLS_DIR/server.key" "$BACKUP_DIR/"

log "安装新证书"
put "$CERT_SRC" "$TLS_DIR/server.crt" 644
put "$KEY_SRC" "$TLS_DIR/server.key" 600

if ! docker exec "$NGINX_CONTAINER" nginx -t; then
  log "新证书未通过校验，恢复旧证书"
  cp "$BACKUP_DIR/server.crt" "$TLS_DIR/server.crt"
  cp "$BACKUP_DIR/server.key" "$TLS_DIR/server.key"
  docker exec "$NGINX_CONTAINER" nginx -t \
    || die "旧证书恢复后仍未通过校验，请检查 $TLS_DIR"
  die "本次未重载，Nginx 继续使用旧证书"
fi

docker exec "$NGINX_CONTAINER" nginx -s reload
log "完成，Nginx 已加载新证书"
INFO=$(cert_info "$TLS_DIR/server.crt")
[ -z "$INFO" ] || log "当前证书：$INFO"
