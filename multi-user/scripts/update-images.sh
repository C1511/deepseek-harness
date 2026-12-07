#!/usr/bin/env bash
# 一键更新镜像：加载新包 → 更新门户/Nginx → 用新 DSH 镜像重建所有启用账号。
#
# 用法（宿主机 root）：
#   sudo bash multi-user/scripts/update-images.sh
#   sudo bash multi-user/scripts/update-images.sh --yes       # 跳过确认
#
# 默认从 multi-user/../dist 读取三个镜像包；可用环境变量覆盖：
#   DIST_DIR=/root/packages
#   DSH_IMAGE=dsh-zhongyou:20261204
#   DSH_PORTAL_IMAGE=dsh-portal:0.1.0
#   DSH_NGINX_IMAGE=nginx:1.30.8
#   SKIP_DEPLOY=1      # 只加载镜像和重建用户容器
#   SKIP_USERS=1       # 只更新门户/Nginx，不动用户容器
#
# 注意：重建用户容器会中断该用户当前运行中的任务；所有启用账号都会被拉起。
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DIST_DIR=${DIST_DIR:-"$ROOT_DIR/../dist"}

# 发布包按 <仓库>-<tag>.tar 命名（如 dsh-zhongyou-20261206.tar），这里还原成
# <仓库>:<tag>。不能简单把最后一个 - 换成 :，tag 本身可能带连字符（0.2.2-rc.4-c7e7f66）。
image_ref() {
  local base
  base=$(basename "$1" .tar)
  printf '%s:%s\n' "$2" "${base#"$2"-}"
}

# 镜像 tag 跟随镜像包文件名，避免版本升级时回落到写死的旧 tag；
# 显式设置 DSH_IMAGE 等环境变量时以其为准。
DSH_TAR=${DSH_TAR:-"$DIST_DIR/dsh-zhongyou-20261204.tar"}
DSH_IMAGE=${DSH_IMAGE:-$(image_ref "$DSH_TAR" dsh-zhongyou)}
DSH_PORTAL_TAR=${DSH_PORTAL_TAR:-"$DIST_DIR/dsh-portal-0.1.0.tar"}
DSH_PORTAL_IMAGE=${DSH_PORTAL_IMAGE:-$(image_ref "$DSH_PORTAL_TAR" dsh-portal)}
DSH_NGINX_TAR=${DSH_NGINX_TAR:-"$DIST_DIR/nginx-1.30.8.tar"}
DSH_NGINX_IMAGE=${DSH_NGINX_IMAGE:-$(image_ref "$DSH_NGINX_TAR" nginx)}
SKIP_DEPLOY=${SKIP_DEPLOY:-0}
SKIP_USERS=${SKIP_USERS:-0}

log() { printf '\n[update] %s\n' "$*"; }
die() { printf '\n[update] 错误：%s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请以 root 运行：sudo bash $0"
command -v docker >/dev/null 2>&1 || die "未找到 docker"
docker inspect dsh-portal >/dev/null 2>&1 || die "门户容器 dsh-portal 不存在，请先执行 deploy.sh"

if [ "${1:-}" != "--yes" ]; then
  cat <<EOF
将执行：
  1. 加载镜像：$DSH_IMAGE、$DSH_PORTAL_IMAGE、$DSH_NGINX_IMAGE
  2. 更新门户/Nginx 配置（$( [ "$SKIP_DEPLOY" = "1" ] && echo 跳过 || echo 执行 deploy.sh )）
  3. 用 $DSH_IMAGE 重建更新前已存在的账号容器（$( [ "$SKIP_USERS" = "1" ] && echo 跳过 || echo 全量重建 )）
用户数据不会删除，但正在运行的任务会中断；更新过程中补建的账号不会被重建。
EOF
  read -r -p "输入 yes 继续：" answer
  [ "$answer" = "yes" ] || die "已取消"
fi

load_image() {
  local tar=$1 image=$2
  if [ -r "$tar" ]; then
    log "加载镜像：$tar"
    docker load -i "$tar"
  elif docker image inspect "$image" >/dev/null 2>&1; then
    log "镜像包不存在，使用本机已有镜像：$image"
  else
    die "镜像包不存在且本机没有镜像：$tar / $image"
  fi
}

load_image "$DSH_TAR" "$DSH_IMAGE"
load_image "$DSH_PORTAL_TAR" "$DSH_PORTAL_IMAGE"
load_image "$DSH_NGINX_TAR" "$DSH_NGINX_IMAGE"

# 已经在本脚本里加载过，避免 deploy.sh 再解一遍大包
export DSH_IMAGE DSH_PORTAL_IMAGE DSH_NGINX_IMAGE
export DSH_IMAGE_TAR='' DSH_PORTAL_IMAGE_TAR='' DSH_NGINX_IMAGE_TAR=''

# 更新前已存在的启用账号。deploy.sh 可能补建测试账号，它不是本次镜像更新的对象：
# 否则账号刚创建就又被重建并拉起一个实例。
users_before=$(docker exec dsh-portal node /app/scripts/userctl.mjs list 2>/dev/null \
  | awk -F'\t' 'NR>1 && $4 == "状态=active" {print $1}') || users_before=''

if [ "$SKIP_DEPLOY" != "1" ]; then
  log "更新门户与 Nginx"
  # 更新流程不创建测试账号。新版 deploy.sh 识别该开关；旧版会忽略，
  # 下面按更新前账号列表重建，同样不会动到刚补建的账号。
  CREATE_TEST_USER=0 bash "$ROOT_DIR/deploy/deploy.sh"

  env_of() {
    docker inspect dsh-portal --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null \
      | sed -n "s/^$1=//p" | head -1
  }
  portal_image=$(docker inspect dsh-portal --format '{{.Config.Image}}' 2>/dev/null || true)
  if [ "$portal_image" != "$DSH_PORTAL_IMAGE" ]; then
    # 现场 deploy.sh 可能把镜像和镜像包写死成旧版本。这里沿用门户已有配置
    # （域名、数据目录、模型参数），用本次镜像再执行一次幂等的 install.sh。
    log "门户仍在使用 $portal_image，按 $DSH_PORTAL_IMAGE 重新安装门户与 Nginx"
    for name in PUBLIC_ORIGIN DSH_DATA_ROOT DSH_BACKUP_DIR DSH_SLOT_MAX \
                HZ_VIBECODING_BASE_URL HZ_VIBECODING_MODELS HZ_VIBECODING_DEFAULT_MODEL \
                WEKNORA_BASE_URL WEKNORA_TENANT_ID WEKNORA_AGENT_ID WEKNORA_KNOWLEDGE_BASE_IDS; do
      value=$(env_of "$name")
      [ -z "$value" ] || export "$name=$value"
    done
    DSH_IMAGE="$DSH_IMAGE" DSH_PORTAL_IMAGE="$DSH_PORTAL_IMAGE" DSH_NGINX_IMAGE="$DSH_NGINX_IMAGE" \
    DSH_PORTAL_IMAGE_TAR='' DSH_NGINX_IMAGE_TAR='' \
      bash "$ROOT_DIR/deploy/install.sh"
  fi

  # 自愈后仍不一致就停下，避免用旧门户 + 新镜像重建账号（会报 image-missing）。
  portal_image=$(docker inspect dsh-portal --format '{{.Config.Image}}' 2>/dev/null || true)
  [ "$portal_image" = "$DSH_PORTAL_IMAGE" ] \
    || die "门户镜像未切到 $DSH_PORTAL_IMAGE（当前 ${portal_image:-未知}）。请检查 deploy.sh 的 DSH_PORTAL_IMAGE / DSH_PORTAL_IMAGE_TAR"
  portal_dsh_image=$(env_of DSH_IMAGE)
  [ "$portal_dsh_image" = "$DSH_IMAGE" ] \
    || die "门户收到的 DSH_IMAGE 不是 $DSH_IMAGE（当前 ${portal_dsh_image:-空}）。请检查 deploy.sh 的 DSH_IMAGE / DSH_IMAGE_TAR"
fi

if [ "$SKIP_USERS" != "1" ]; then
  log "用 $DSH_IMAGE 重建用户容器"
  if [ -z "$users_before" ]; then
    docker exec dsh-portal node /app/scripts/userctl.mjs upgrade --all --image "$DSH_IMAGE"
  else
    failed=0
    for name in $users_before; do
      docker exec dsh-portal node /app/scripts/userctl.mjs upgrade "$name" --image "$DSH_IMAGE" \
        || failed=$((failed + 1))
    done
    [ "$failed" -eq 0 ] || die "有 $failed 个账号重建失败，请查看上面的输出"
  fi
fi

log "健康检查"
docker exec dsh-portal node -e "fetch('http://127.0.0.1:3100/_dsh/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
  || die "门户健康检查失败，请查看 docker logs dsh-portal"

running=$(docker ps --filter name=dsh-u- --format '{{.Names}}' | wc -l | tr -d ' ')
log "完成：当前运行用户实例 $running 个"
log "用户刷新页面即可看到新界面；如仍显示旧页面，请强制刷新（Ctrl+F5）"
