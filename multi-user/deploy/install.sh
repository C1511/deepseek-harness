#!/usr/bin/env bash
# 智能体平台安装脚本：初始化目录、启动门户、生成用户路由、启动 Nginx 容器。
# 需要 root、docker（含 compose 插件）；宿主机不需要安装 nginx。
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DATA_ROOT=${DSH_DATA_ROOT:-/local_data/dsh}
BACKUP_DIR=${DSH_BACKUP_DIR:-/baoyu_ss_data/dsh-backups}
PLATFORM_DOMAIN=${PLATFORM_DOMAIN:-}
PUBLIC_ORIGIN=${PUBLIC_ORIGIN:-}
DSH_IMAGE=${DSH_IMAGE:-}
TLS_CERT=${TLS_CERT:-}
TLS_KEY=${TLS_KEY:-}
SKIP_NGINX=${SKIP_NGINX:-0}
NGINX_IMAGE=${DSH_NGINX_IMAGE:-nginx:1.30.8}

NGINX_DIR="$DATA_ROOT/nginx"
NGINX_CONTAINER=dsh-nginx
STAGE=''
trap '[ -z "$STAGE" ] || rm -rf "$STAGE"' EXIT

log() { printf '[install] %s\n' "$*"; }
die() { printf '[install] 错误：%s\n' "$*" >&2; exit 1; }

# 写入配置文件。目标已存在时原地覆盖以保留 inode：
# nginx.conf 以单文件方式挂载，换了 inode 后运行中的容器仍会读到旧内容。
install_file() {
  local src=$1 dst=$2 mode=$3
  if [ "$src" -ef "$dst" ]; then
    chmod "$mode" "$dst"
  elif [ -d "$dst" ]; then
    die "目标路径被目录占用，通常是容器先于配置启动，请删除后重跑：$dst"
  elif [ -f "$dst" ]; then
    cat "$src" > "$dst"
    chmod "$mode" "$dst"
  else
    install -m "$mode" "$src" "$dst"
  fi
}

# 宿主回环端口上是否已有进程监听
port_in_use() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

nginx_running() {
  docker inspect -f '{{.State.Running}}' "$NGINX_CONTAINER" 2>/dev/null || true
}

[ "$(id -u)" -eq 0 ] || die "请以 root 运行"
[ -n "$DSH_IMAGE" ] || die "请设置 DSH_IMAGE（例如 dsh-zhongyou:20261204）"
[ -n "$PUBLIC_ORIGIN" ] || die "请设置 PUBLIC_ORIGIN（例如 https://agent.example.gov.cn）"
command -v docker >/dev/null 2>&1 || die "未找到 docker"
docker compose version >/dev/null 2>&1 || die "需要 docker compose 插件"

log "初始化数据目录：$DATA_ROOT"
install -d -m 700 "$DATA_ROOT" "$DATA_ROOT/gateway" "$DATA_ROOT/users" "$DATA_ROOT/secrets" "$NGINX_DIR/tls"
install -d -m 755 "$NGINX_DIR/conf.d" "$NGINX_DIR/snippets"
install -d -m 700 "$BACKUP_DIR"

if [ ! -f "$DATA_ROOT/secrets/vllm.key" ]; then
  if [ -n "${VLLM_KEY_SRC:-}" ] && [ -r "$VLLM_KEY_SRC" ]; then
    install -m 400 "$VLLM_KEY_SRC" "$DATA_ROOT/secrets/vllm.key"
    chown "${DSH_RUN_UID:-1000}:${DSH_RUN_GID:-1000}" "$DATA_ROOT/secrets/vllm.key" 2>/dev/null || true
    log "已安装模型密钥：$DATA_ROOT/secrets/vllm.key"
  else
    log "警告：未找到 $DATA_ROOT/secrets/vllm.key，实例将无法调用内网模型"
  fi
fi

log "准备门户镜像"
DSH_PORTAL_IMAGE=${DSH_PORTAL_IMAGE:-dsh-portal:0.1.0}
export DSH_PORTAL_IMAGE DSH_NGINX_IMAGE="$NGINX_IMAGE"
if [ -n "${DSH_PORTAL_IMAGE_TAR:-}" ]; then
  [ -r "$DSH_PORTAL_IMAGE_TAR" ] || die "门户镜像包不可读：$DSH_PORTAL_IMAGE_TAR"
  log "加载门户镜像：$DSH_PORTAL_IMAGE_TAR"
  docker load -i "$DSH_PORTAL_IMAGE_TAR"
fi

cd "$ROOT_DIR/docker"
export PUBLIC_ORIGIN DSH_IMAGE
export DSH_DATA_ROOT="$DATA_ROOT" DSH_BACKUP_DIR="$BACKUP_DIR"
# 只启动门户；Nginx 等配置写完、校验通过后再启动
if docker image inspect "$DSH_PORTAL_IMAGE" >/dev/null 2>&1; then
  log "启动门户（使用本地镜像 $DSH_PORTAL_IMAGE）"
  docker compose up -d --no-build --no-deps portal
elif [ "${ALLOW_PORTAL_BUILD:-0}" = "1" ]; then
  log "未找到门户镜像 $DSH_PORTAL_IMAGE，按 ALLOW_PORTAL_BUILD=1 本地构建"
  docker compose up -d --build --no-deps portal
else
  # 内网无外网时构建只会报 registry TLS 错误，这里直接给出可用结论。
  die "门户镜像不存在：$DSH_PORTAL_IMAGE。请先 docker load，或在 deploy.sh 填写 DSH_PORTAL_IMAGE_TAR（离线环境设 ALLOW_PORTAL_BUILD=1 才会本地构建）"
fi

healthy() {
  docker exec dsh-portal node -e "fetch('http://127.0.0.1:3100/_dsh/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
}
for _ in $(seq 1 30); do
  if healthy; then break; fi
  sleep 1
done
healthy || die "门户健康检查失败，请查看 docker logs dsh-portal"

if [ "$SKIP_NGINX" = "1" ]; then
  log "生成用户路由"
  docker exec dsh-portal node /app/scripts/routes.mjs \
    --data-root "$DATA_ROOT" --out "$NGINX_DIR/snippets/dsh-routes.conf"
  log "已跳过 Nginx；路由文件：$NGINX_DIR/snippets/dsh-routes.conf"
  exit 0
fi

[ -n "$PLATFORM_DOMAIN" ] || die "请设置 PLATFORM_DOMAIN，或使用 SKIP_NGINX=1 只安装门户"
# 已安装的证书不覆盖：证书首次部署后以 $NGINX_DIR/tls 为准，更换走 scripts/update-tls.sh
TLS_INSTALLED=0
if [ -f "$NGINX_DIR/tls/server.crt" ] && [ -f "$NGINX_DIR/tls/server.key" ]; then
  TLS_INSTALLED=1
else
  [ -n "$TLS_CERT" ] || die "请设置 TLS_CERT（证书文件路径），或使用 SKIP_NGINX=1 只安装门户"
  [ -n "$TLS_KEY" ] || die "请设置 TLS_KEY（私钥文件路径），或使用 SKIP_NGINX=1 只安装门户"
  [ -r "$TLS_CERT" ] || die "证书不可读：$TLS_CERT"
  [ -r "$TLS_KEY" ] || die "私钥不可读：$TLS_KEY"
fi

log "准备 Nginx 镜像"
if [ -n "${DSH_NGINX_IMAGE_TAR:-}" ]; then
  [ -r "$DSH_NGINX_IMAGE_TAR" ] || die "Nginx 镜像包不可读：$DSH_NGINX_IMAGE_TAR"
  log "加载 Nginx 镜像：$DSH_NGINX_IMAGE_TAR"
  docker load -i "$DSH_NGINX_IMAGE_TAR"
fi
docker image inspect "$NGINX_IMAGE" >/dev/null 2>&1 \
  || die "Nginx 镜像不存在：$NGINX_IMAGE。请设置 DSH_NGINX_IMAGE_TAR，或先执行 docker load"

WAS_RUNNING=$(nginx_running)
if [ "$WAS_RUNNING" != "true" ] && { port_in_use 80 || port_in_use 443; }; then
  die "80/443 端口已被占用，Nginx 容器无法启动。宿主机若装有 nginx，请先执行 systemctl disable --now nginx 后重跑；只安装门户可设置 SKIP_NGINX=1"
fi

# 配置先写入暂存目录并校验，通过后才覆盖线上文件；校验失败时线上配置保持不变。
# 暂存目录放在 $NGINX_DIR 下，门户容器按相同路径可见。
log "准备 Nginx 配置：$NGINX_DIR"
STAGE=$(mktemp -d "$NGINX_DIR/.stage.XXXXXX")
mkdir "$STAGE/conf.d" "$STAGE/snippets" "$STAGE/tls"
cp "$ROOT_DIR/nginx/nginx.conf" "$STAGE/nginx.conf"
cp "$ROOT_DIR/nginx/snippets/dsh-proxy.conf" "$STAGE/snippets/dsh-proxy.conf"
cp "$ROOT_DIR/nginx/snippets/dsh-security-headers.conf" "$STAGE/snippets/dsh-security-headers.conf"
cp "$ROOT_DIR/nginx/dsh-http.conf" "$STAGE/conf.d/dsh-http.conf"
sed -e "s|<平台域名>|$PLATFORM_DOMAIN|g" "$ROOT_DIR/nginx/dsh.conf" > "$STAGE/conf.d/dsh.conf"
if [ "$TLS_INSTALLED" = "1" ]; then
  cp "$NGINX_DIR/tls/server.crt" "$STAGE/tls/server.crt"
  cp "$NGINX_DIR/tls/server.key" "$STAGE/tls/server.key"
  if [ -r "$TLS_CERT" ] && [ -r "$TLS_KEY" ] && ! cmp -s "$TLS_CERT" "$NGINX_DIR/tls/server.crt"; then
    log "提示：已有证书不会被覆盖。如需改用 $TLS_CERT，请执行 bash multi-user/scripts/update-tls.sh $TLS_CERT $TLS_KEY"
  fi
else
  cp "$TLS_CERT" "$STAGE/tls/server.crt"
  install -m 600 "$TLS_KEY" "$STAGE/tls/server.key"
fi
docker exec dsh-portal node /app/scripts/routes.mjs \
  --data-root "$DATA_ROOT" --out "$STAGE/snippets/dsh-routes.conf"

# 与正式挂载相同的目录结构做一次校验；上游都是 IP，校验不需要 host 网络
log "生成用户路由并校验 Nginx 配置"
if ! docker run --rm \
  -v "$STAGE/nginx.conf:/etc/nginx/nginx.conf:ro" \
  -v "$STAGE/conf.d:/etc/nginx/conf.d:ro" \
  -v "$STAGE/snippets:/etc/nginx/snippets:ro" \
  -v "$STAGE/tls:/etc/nginx/tls:ro" \
  "$NGINX_IMAGE" nginx -t; then
  die "Nginx 配置校验未通过（上方为 nginx -t 的输出），线上配置未改动"
fi

log "安装 Nginx 配置"
install_file "$STAGE/nginx.conf" "$NGINX_DIR/nginx.conf" 644
install_file "$STAGE/snippets/dsh-proxy.conf" "$NGINX_DIR/snippets/dsh-proxy.conf" 644
install_file "$STAGE/snippets/dsh-security-headers.conf" "$NGINX_DIR/snippets/dsh-security-headers.conf" 644
install_file "$STAGE/snippets/dsh-routes.conf" "$NGINX_DIR/snippets/dsh-routes.conf" 644
install_file "$STAGE/conf.d/dsh-http.conf" "$NGINX_DIR/conf.d/dsh-http.conf" 644
install_file "$STAGE/conf.d/dsh.conf" "$NGINX_DIR/conf.d/dsh.conf" 644
if [ "$TLS_INSTALLED" = "1" ]; then
  log "沿用已有证书：$NGINX_DIR/tls/server.crt"
else
  install_file "$STAGE/tls/server.crt" "$NGINX_DIR/tls/server.crt" 644
  install_file "$STAGE/tls/server.key" "$NGINX_DIR/tls/server.key" 600
  log "安装证书：$TLS_CERT"
fi
if command -v openssl >/dev/null 2>&1; then
  log "当前证书：$(openssl x509 -noout -subject -enddate -in "$NGINX_DIR/tls/server.crt" | tr '\n' ' ')"
fi
rm -rf "$STAGE"
STAGE=''

log "启动 Nginx 容器"
docker compose up -d --no-build --no-deps nginx
for _ in $(seq 1 15); do
  [ "$(nginx_running)" = "true" ] && break
  sleep 1
done
# 新容器可能因端口绑定失败在启动后立即退出，稍等后再确认
if [ "$WAS_RUNNING" != "true" ]; then sleep 2; fi
if [ "$(nginx_running)" != "true" ]; then
  docker logs --tail 50 "$NGINX_CONTAINER" >&2 || true
  die "Nginx 容器未能启动"
fi
if [ "$WAS_RUNNING" = "true" ]; then
  # 容器未被重建时，磁盘上的新配置要 reload 才生效
  docker exec "$NGINX_CONTAINER" nginx -s reload
  log "Nginx 容器已在运行，已平滑重载配置"
fi

if command -v curl >/dev/null 2>&1; then
  log "检查 HTTPS 入口"
  resolve_args=()
  # 域名解析可能还没指向本机：纯域名时固定解析到本机回环；IP 或带端口的写法直接访问
  if [[ ! "$PLATFORM_DOMAIN" =~ ^[0-9.]+$ && "$PLATFORM_DOMAIN" != *:* ]]; then
    resolve_args=(--resolve "$PLATFORM_DOMAIN:443:127.0.0.1" --resolve "$PLATFORM_DOMAIN:80:127.0.0.1")
  fi
  entry_ok=0
  for _ in $(seq 1 15); do
    code=$(curl -k -s -o /dev/null -m 5 -w '%{http_code}' ${resolve_args[@]+"${resolve_args[@]}"} "https://$PLATFORM_DOMAIN/_dsh/health" || true)
    if [ "$code" = "200" ]; then entry_ok=1; break; fi
    sleep 2
  done
  if [ "$entry_ok" != "1" ]; then
    docker logs --tail 50 "$NGINX_CONTAINER" >&2 || true
    die "HTTPS 入口检查失败：https://$PLATFORM_DOMAIN/_dsh/health"
  fi
  code=$(curl -k -s -o /dev/null -m 5 -w '%{http_code}' ${resolve_args[@]+"${resolve_args[@]}"} "http://$PLATFORM_DOMAIN/" || true)
  [ "$code" = "301" ] || log "警告：HTTP 跳转 HTTPS 返回 $code（期望 301）"
  log "HTTPS 入口正常：https://$PLATFORM_DOMAIN/"
else
  log "未找到 curl，请自行确认 https://$PLATFORM_DOMAIN/_dsh/health 返回 ok"
fi

log "完成。访问 https://$PLATFORM_DOMAIN/"
log "创建账号：docker exec -it dsh-portal node /app/scripts/userctl.mjs add <用户名> --display 姓名"
log "账号增删后更新路由：bash multi-user/scripts/apply-routes.sh"
log "平台运维手册（账号、模型 Key、技能发布、升级、排障）：multi-user/docs/运维手册.md"
log "Nginx 运维手册（证书、升级、排障）：multi-user/nginx/README.md"
