#!/usr/bin/env bash
# 更新包入口：把新脚本/配置合并到已有部署目录，保留 deploy.sh 里已填写的参数。
#
# 用法：
#   sudo bash update.sh [--yes]
#   DEPLOY_DIR=/root/multi-user sudo -E bash update.sh --yes
#
# 目录约定：
#   - 更新包解压在某个目录，例如 /root/dsh-update-20261205/
#   - 已有部署目录默认为更新包解压目录的同级 multi-user/
#   - 可用 DEPLOY_DIR 显式指定
set -euo pipefail

DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
TARGET=${DEPLOY_DIR:-"$(cd "$DIR/.." && pwd)/multi-user"}
export DIST_DIR=${DIST_DIR:-"$DIR"}

log() { printf '\n[update] %s\n' "$*"; }
die() { printf '\n[update] 错误：%s\n' "$*" >&2; exit 1; }

[ -d "$DIR/multi-user" ] || die "更新包不完整：缺少 $DIR/multi-user"
[ -d "$TARGET" ] || {
  log "首次安装：$TARGET 不存在"
  mkdir -p "$(dirname "$TARGET")"
  cp -a "$DIR/multi-user" "$TARGET"
  [ -f "$TARGET/deploy/deploy.sh" ] \
    || cp "$TARGET/deploy/deploy.sh.template" "$TARGET/deploy/deploy.sh"
  die "请先编辑 $TARGET/deploy/deploy.sh 填写域名、证书、模型等参数，然后重新执行：sudo bash $0 --yes"
}

# 更新包中不含 deploy.sh；复制其余文件不会覆盖已有配置
log "合并脚本与 Nginx 配置到：$TARGET"
cp -a "$DIR/multi-user/." "$TARGET/"
[ -f "$TARGET/deploy/deploy.sh" ] || die "目标目录缺少 deploy/deploy.sh"

# 更新包中不含 deploy.sh；把旧文件里的「需要填写」区块合并进新模板，保留已填参数
merge_deploy_config() {
  local old="$TARGET/deploy/deploy.sh"
  local template="$DIR/multi-user/deploy/deploy.sh.template"
  [ -f "$old" ] && [ -f "$template" ] || return 0
  if ! command -v python3 >/dev/null 2>&1; then
    log "未找到 python3，保留现有 deploy.sh（部署逻辑不更新）"
    return 0
  fi
  local merged="$TARGET/deploy/deploy.sh.merged-$$"
  if python3 - "$old" "$template" "$merged" <<'PY'
import re
import sys

old = open(sys.argv[1], encoding='utf-8').read()
template = open(sys.argv[2], encoding='utf-8').read()
pattern = r'(?ms)^# =+ 需要填写.*?^# =+$\n?'
old_block = re.search(pattern, old)
if old_block is None:
    sys.exit(2)
if re.search(pattern, template) is None:
    sys.exit(3)
merged = re.sub(pattern, lambda _: old_block.group(0), template, count=1)
for var in ('DSH_IMAGE_TAR', 'DSH_PORTAL_IMAGE_TAR', 'DSH_NGINX_IMAGE_TAR'):
    merged = re.sub(rf'(?m)^{var}=.*$', f'{var}=${{{var}:-""}}', merged)
open(sys.argv[3], 'w', encoding='utf-8').write(merged)
PY
  then
    cp -a "$old" "$old.bak-$(date +%Y%m%d-%H%M%S)"
    mv "$merged" "$old"
    chmod +x "$old"
    log "已保留原 deploy.sh 参数并更新部署逻辑"
  else
    rm -f "$merged"
    log "deploy.sh 结构不匹配，保留原文件；可对照 deploy/deploy.sh.template 手工合并"
  fi
}

merge_deploy_config

log "执行更新"
exec bash "$TARGET/scripts/update-images.sh" "$@"
