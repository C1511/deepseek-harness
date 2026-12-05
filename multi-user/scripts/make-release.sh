#!/usr/bin/env bash
# 生成内网更新包：把 multi-user/ 和 update.sh 打成一个小包，镜像 tar 单独随包拷贝。
#
# 用法（开发机）：
#   bash multi-user/scripts/make-release.sh [标签]
#
# 产物：
#   dist/dsh-update-<标签>.tar.gz
#   dist/dsh-update-<标签>.tar.gz.sha256
#
# 内网使用：
#   1. 把更新包和三个镜像 tar 放到同一目录
#   2. tar xzf dsh-update-<标签>.tar.gz
#   3. sudo bash dsh-update/update.sh --yes
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
OUT_DIR=${OUT_DIR:-"$ROOT_DIR/../dist"}
TAG=${1:-$(date +%Y%m%d-%H%M)}
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$OUT_DIR" "$STAGE/dsh-update"
cp -a "$ROOT_DIR" "$STAGE/dsh-update/multi-user"
# 更新包不覆盖部署机已填写的 deploy.sh；模板保留给首次安装使用
cp "$STAGE/dsh-update/multi-user/deploy/deploy.sh" "$STAGE/dsh-update/multi-user/deploy/deploy.sh.template"
rm -f "$STAGE/dsh-update/multi-user/deploy/deploy.sh"
cp "$ROOT_DIR/scripts/update.sh" "$STAGE/dsh-update/update.sh"
chmod +x "$STAGE/dsh-update/update.sh" "$STAGE/dsh-update/multi-user/scripts/"*.sh

{
  printf 'release=%s\n' "$TAG"
  printf 'built_at=%s\n' "$(date -Iseconds)"
  for path in "$OUT_DIR"/dsh-zhongyou-*.tar "$OUT_DIR"/dsh-portal-*.tar "$OUT_DIR"/nginx-*.tar; do
    [ -f "$path" ] || continue
    printf 'image=%s\n' "$(basename "$path")"
  done
} > "$STAGE/dsh-update/images.txt"

PKG="$OUT_DIR/dsh-update-$TAG.tar.gz"
tar czf "$PKG" -C "$STAGE" dsh-update
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$OUT_DIR" && sha256sum "dsh-update-$TAG.tar.gz" > "dsh-update-$TAG.tar.gz.sha256")
  HASH=$(cut -d' ' -f1 "$OUT_DIR/dsh-update-$TAG.tar.gz.sha256")
else
  HASH=$(shasum -a 256 "$PKG" | cut -d' ' -f1)
  printf '%s  %s\n' "$HASH" "dsh-update-$TAG.tar.gz" > "$OUT_DIR/dsh-update-$TAG.tar.gz.sha256"
fi

echo "更新包：$PKG"
echo "大小：$(du -h "$PKG" | cut -f1)"
echo "SHA256：$HASH"
echo "随包镜像："
sed 's/^/  /' "$STAGE/dsh-update/images.txt"
