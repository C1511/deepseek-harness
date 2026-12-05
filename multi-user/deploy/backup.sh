#!/usr/bin/env bash
# 每日备份：把用户 home/workspace 与门户账号文件复制到独立备份盘。
# 说明：运行中的容器写入可能产生不一致文件，MVP 接受该风险；需要一致性时先在维护窗口停容器。
set -euo pipefail

SRC=${DSH_DATA_ROOT:-/local_data/dsh}
DST=${DSH_BACKUP_DIR:-/baoyu_ss_data/dsh-backups}
RETENTION_DAYS=${RETENTION_DAYS:-30}
STAMP=$(date +%Y%m%d-%H%M%S)
TARGET="$DST/$STAMP"

log() { printf '[backup] %s\n' "$*"; }
die() { printf '[backup] 错误：%s\n' "$*" >&2; exit 1; }

[ -d "$SRC" ] || die "数据目录不存在：$SRC"
command -v rsync >/dev/null 2>&1 || die "未找到 rsync"
install -d -m 700 "$DST" "$TARGET"

# 账号、会话、审计、令牌：体积小，直接复制
if [ -d "$SRC/gateway" ]; then
  rsync -a --numeric-ids "$SRC/gateway/" "$TARGET/gateway/"
fi

# 用户数据：按 UUID 目录整体复制
if [ -d "$SRC/users" ]; then
  rsync -a --numeric-ids "$SRC/users/" "$TARGET/users/"
fi

{
  printf 'created_at=%s\n' "$(date -Iseconds)"
  printf 'source=%s\n' "$SRC"
  printf 'host=%s\n' "$(hostname)"
} > "$TARGET/MANIFEST"

du -sh "$TARGET" | sed 's/^/[backup] 本次体积：/'

# 清理过期快照
find "$DST" -mindepth 1 -maxdepth 1 -type d -mtime +"$RETENTION_DAYS" -exec rm -rf {} +
log "完成：$TARGET"
