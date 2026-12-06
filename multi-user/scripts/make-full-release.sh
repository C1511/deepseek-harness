#!/usr/bin/env bash
# 生成完整发布目录并打成 tar：镜像 + multi-user + setup.sh。
#
# 用法（开发机）：
#   bash multi-user/scripts/make-full-release.sh [标签]
#
# 产物：
#   release/dsh-platform-release-<标签>/
#   dist/dsh-platform-release-<标签>.tar
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
OUT_DIR=${OUT_DIR:-"$ROOT_DIR/../dist"}
RELEASE_ROOT=${RELEASE_ROOT:-"$ROOT_DIR/../release"}
TAG=${1:-$(date +%Y%m%d-%H%M)}
NAME="dsh-platform-release-$TAG"
STAGE="$RELEASE_ROOT/$NAME"

mkdir -p "$OUT_DIR" "$RELEASE_ROOT"
rm -rf "$STAGE"
mkdir -p "$STAGE/images"

cp -a "$ROOT_DIR" "$STAGE/multi-user"
# 现场 deploy.sh 含真实域名/模型地址，不能进发布包；模板用仓库里带占位值的版本。
rm -f "$STAGE/multi-user/deploy/deploy.sh"
[ -f "$STAGE/multi-user/deploy/deploy.sh.template" ] || { echo "缺少 deploy.sh.template" >&2; exit 1; }
cp "$ROOT_DIR/scripts/setup.sh" "$STAGE/setup.sh"
chmod +x "$STAGE/setup.sh" "$STAGE/multi-user/scripts/"*.sh

for path in "$OUT_DIR"/dsh-zhongyou-*.tar "$OUT_DIR"/dsh-portal-*.tar "$OUT_DIR"/nginx-*.tar; do
  [ -f "$path" ] || continue
  cp "$path" "$STAGE/images/"
  [ -f "$path.sha256" ] && cp "$path.sha256" "$STAGE/images/"
done
[ -f "$STAGE/images/dsh-zhongyou"*.tar ] || { echo "缺少 DSH 镜像 tar" >&2; exit 1; }
[ -f "$STAGE/images/dsh-portal"*.tar ] || { echo "缺少门户镜像 tar" >&2; exit 1; }
[ -f "$STAGE/images/nginx"*.tar ] || { echo "缺少 Nginx 镜像 tar" >&2; exit 1; }

{
  printf 'release=%s\n' "$TAG"
  printf 'built_at=%s\n' "$(date -Iseconds)"
  for path in "$STAGE/images"/*.tar; do
    printf 'image=%s\n' "$(basename "$path")"
  done
} > "$STAGE/images.txt"

PKG="$OUT_DIR/$NAME.tar"
tar -cf "$PKG" -C "$RELEASE_ROOT" "$NAME"
HASH=$(sha256sum "$PKG" | cut -d' ' -f1)
printf '%s  %s\n' "$HASH" "$(basename "$PKG")" > "$PKG.sha256"

echo "发布目录：$STAGE"
echo "发布包：$PKG"
echo "大小：$(du -h "$PKG" | cut -f1)"
echo "SHA256：$HASH"
