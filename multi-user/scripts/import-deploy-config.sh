#!/usr/bin/env bash
# 把旧部署 deploy.sh 的「需要填写」区块合并到新发布包的 deploy.sh。
#
# 用法（在新发布包目录执行）：
#   bash multi-user/scripts/import-deploy-config.sh /path/to/old/multi-user/deploy/deploy.sh
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
OLD=${1:-}
TEMPLATE="$ROOT_DIR/deploy/deploy.sh.template"
TARGET="$ROOT_DIR/deploy/deploy.sh"

log() { printf '[import] %s\n' "$*"; }
die() { printf '[import] 错误：%s\n' "$*" >&2; exit 1; }

[ -n "$OLD" ] || die "用法：bash $0 <旧 deploy.sh 路径>"
[ -r "$OLD" ] || die "旧文件不可读：$OLD"
[ -f "$TEMPLATE" ] || die "缺少模板：$TEMPLATE"
command -v python3 >/dev/null 2>&1 || die "需要 python3"

[ -f "$TARGET" ] && cp -a "$TARGET" "$TARGET.bak-$(date +%Y%m%d-%H%M%S)"

python3 - "$OLD" "$TEMPLATE" "$TARGET" <<'PY'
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

chmod +x "$TARGET"
log "已合并配置到：$TARGET"
grep -E '^PLATFORM_DOMAIN=|^DSH_SLOT_MAX=|^HZ_VIBECODING_BASE_URL=' "$TARGET" || true
