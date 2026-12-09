#!/usr/bin/env bash
# 发布包一键入口：首次部署 / 后续更新共用。
#
# 首次部署：
#   1. sudo bash setup.sh        # 会生成 multi-user/deploy/deploy.sh
#   2. vim multi-user/deploy/deploy.sh 填写域名、证书、模型参数
#   3. sudo bash setup.sh
#
# 后续更新（已部署过，dsh-portal 存在）：
#   sudo bash setup.sh
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DEPLOY="$ROOT/multi-user/deploy/deploy.sh"
IMAGE_DIR="$ROOT/images"

log() { printf '\n[setup] %s\n' "$*"; }
die() { printf '\n[setup] 错误：%s\n' "$*" >&2; exit 1; }

first_image() {
  local pattern=$1
  local files
  files=$(compgen -G "$pattern" || true)
  [ -n "$files" ] || return 0
  ls -1t $files | head -1
}

# 发布包按 <仓库>-<tag>.tar 命名，还原成 <仓库>:<tag>；tag 本身可能带连字符。
image_ref() {
  local base
  base=$(basename "$1" .tar)
  printf '%s:%s\n' "$2" "${base#"$2"-}"
}

[ "$(id -u)" -eq 0 ] || die "请以 root 运行：sudo bash $0"
command -v docker >/dev/null 2>&1 || die "未找到 docker"
[ -d "$IMAGE_DIR" ] || die "缺少镜像目录：$IMAGE_DIR"

DSH_TAR=$(first_image "$IMAGE_DIR/dsh-zhongyou-*.tar")
PORTAL_TAR=$(first_image "$IMAGE_DIR/dsh-portal-*.tar")
NGINX_TAR=$(first_image "$IMAGE_DIR/nginx-*.tar")
[ -n "$DSH_TAR" ] || die "images/ 下缺少 dsh-zhongyou-*.tar"
[ -n "$PORTAL_TAR" ] || die "images/ 下缺少 dsh-portal-*.tar"
[ -n "$NGINX_TAR" ] || die "images/ 下缺少 nginx-*.tar"

if [ ! -f "$DEPLOY" ]; then
  cp "$ROOT/multi-user/deploy/deploy.sh.template" "$DEPLOY"
  cat <<EOF

首次部署已生成配置文件：
  $DEPLOY

请填写以下参数后，重新执行 sudo bash $ROOT/setup.sh：
  PLATFORM_DOMAIN        平台域名或 IP
  TLS_CERT / TLS_KEY     证书路径（没有证书时 ALLOW_SELF_SIGNED=1）
  DSH_SLOT_MAX           账号上限
  HZ_VIBECODING_*        内网模型地址、模型列表、默认模型

EOF
  exit 1
fi

# 旧 deploy.sh 只保留参数值，配置结构以本次包内模板为准，避免新配置项静默缺失。
bash "$ROOT/multi-user/scripts/migrate-deploy-conf.sh" "$DEPLOY"

if docker inspect dsh-portal >/dev/null 2>&1; then
  log "检测到已有部署，执行更新"
  export DIST_DIR="$IMAGE_DIR"
  export DSH_TAR DSH_PORTAL_TAR="$PORTAL_TAR" DSH_NGINX_TAR="$NGINX_TAR"
  # 镜像 tag 跟随本次包内的 tar 文件名，避免 update-images.sh 回落到旧版本
  export DSH_IMAGE=$(image_ref "$DSH_TAR" dsh-zhongyou)
  export DSH_PORTAL_IMAGE=$(image_ref "$PORTAL_TAR" dsh-portal)
  export DSH_NGINX_IMAGE=$(image_ref "$NGINX_TAR" nginx)
  exec bash "$ROOT/multi-user/scripts/update-images.sh" --yes
fi

log "首次部署：加载镜像并执行 deploy.sh"
export DSH_IMAGE_TAR="$DSH_TAR"
export DSH_PORTAL_IMAGE_TAR="$PORTAL_TAR"
export DSH_NGINX_IMAGE_TAR="$NGINX_TAR"
bash "$DEPLOY"

# 从旧版本迁移时，已有 dsh-u-* 容器仍使用旧镜像；统一重建一次
if docker ps -a --filter name=dsh-u- --format '{{.Names}}' | grep -q .; then
  # 镜像 tag 取自本次 images/ 里的 tar 文件名，避免回落到写死的旧版本
  NEW_IMAGE=${DSH_IMAGE:-$(basename "$DSH_TAR" .tar)}
  log "检测到已有用户容器，用 $NEW_IMAGE 重建"
  docker exec dsh-portal node /app/scripts/userctl.mjs upgrade --all --image "$NEW_IMAGE"
fi
