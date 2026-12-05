#!/usr/bin/env bash
# 在 Mac 上执行:同步 fork 源码到 txcloude(排除 node_modules/.git/构建产物,约 1GB)。
set -euo pipefail
SRC="$(cd "$(dirname "$0")/../.." && pwd)"
DEST=txcloude:dsh-build/src
rsync -az --delete --stats \
  --exclude 'node_modules/' \
  --exclude '.git/' \
  --exclude '.artifacts/' \
  --exclude '.dsh-build/' \
  --exclude '.dsh-report/' \
  --exclude '.DS_Store' \
  --exclude 'apps/desktop/.desktop-build/' \
  --exclude 'apps/web/dist/' \
  --exclude 'packages/**/lib/' \
  --exclude '*.tsbuildinfo' \
  --exclude 'coverage/' \
  --exclude '.pnpm-store/' \
  --exclude 'docs/盅友/version-history/' \
  --exclude '.盅友-brand-backup/' \
  --exclude 'snapshots/' \
  --exclude 'examples/' \
  --exclude 'tmp/' \
  --exclude '.claude/' \
  --exclude '.vscode/' \
  --exclude '.idea/' \
  "$SRC/" "$DEST/"
echo "已同步 -> $DEST"
