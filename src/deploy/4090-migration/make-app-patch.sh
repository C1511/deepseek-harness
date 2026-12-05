#!/usr/bin/env bash
# 在开发机(Mac/Linux，源码仓库根目录)执行:把改动过的源码打成增量包，
# 传到内网解压到 /opt/dsh/app-patch 后 `docker restart dsh`，容器会自动重建产物并生效。
#
# 用法:
#   bash deploy/4090-migration/make-app-patch.sh                 # 自动用 git 找改动(推荐)
#   bash deploy/4090-migration/make-app-patch.sh out/            # 指定输出目录
#   bash deploy/4090-migration/make-app-patch.sh out/ 文件1 文件2   # 显式指定要打包的文件
#
# 输出: <输出目录>/dsh-app-patch-<时间戳>.tar.gz
set -euo pipefail
SRC="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$SRC"
OUT_DIR="${1:-$SRC/.dsh-patch-out}"
shift || true
mkdir -p "$OUT_DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
LIST=$(mktemp)
trap 'rm -f "$LIST"' EXIT

if [ "$#" -gt 0 ]; then
  # 显式文件列表模式
  for f in "$@"; do printf '%s\n' "$f" >> "$LIST"; done
  echo "== 显式文件模式: $# 个文件 =="
elif git rev-parse --git-dir >/dev/null 2>&1; then
  # git 模式:已跟踪改动 + 未跟踪新文件
  git diff --name-only HEAD >> "$LIST"
  git ls-files --others --exclude-standard >> "$LIST"
  echo "== git 模式:基于工作区改动 =="
else
  echo "不是 git 仓库,也没有指定文件列表。"
  echo "请显式传入要打包的文件,例如:"
  echo "  bash deploy/4090-migration/make-app-patch.sh out/ packages/foo/src/a.ts"
  exit 1
fi

# 过滤:只保留源码类文件,排除产物/依赖/构建目录与迁移目录自身
FILTERED=$(mktemp)
trap 'rm -f "$LIST" "$FILTERED"' EXIT
while IFS= read -r f; do
  [ -n "$f" ] || continue
  [ -f "$f" ] || { echo "跳过(已删除或不存在): $f"; continue; }
  case "$f" in
    node_modules/*|*/node_modules/*) continue ;;
    .git/*|.artifacts/*|.dsh-build/*|.dsh-report/*|coverage/*) continue ;;
    dist-exe/*|.pnpm-store/*|.cache/*|tmp/*) continue ;;
    apps/web/dist/*|*/lib/*|*.tsbuildinfo|*.log) continue ;;
    deploy/4090-migration/*) continue ;;
    .DS_Store|*/.DS_Store) continue ;;
  esac
  printf '%s\n' "$f" >> "$FILTERED"
done < "$LIST"

if [ ! -s "$FILTERED" ]; then
  echo "没有需要打包的改动。"
  exit 0
fi

PKG="$OUT_DIR/dsh-app-patch-$STAMP.tar.gz"
tar czf "$PKG" -T "$FILTERED"
echo "== 打包完成 =="
echo "文件数: $(wc -l < "$FILTERED")"
sed 's/^/  /' "$FILTERED"
echo "包路径: $PKG"
echo "大小: $(du -h "$PKG" | cut -f1)"
cat <<'TIP'

内网更新步骤:
  1. 把上面的 tar.gz 拷到 4090
  2. sudo rm -rf /opt/dsh/app-patch/*        # 可选:先清旧补丁,保证只带最新改动
  3. sudo tar xzf dsh-app-patch-*.tar.gz -C /opt/dsh/app-patch
  4. sudo chown -R 1000:1000 /opt/dsh/app-patch
  5. sudo docker restart dsh
  6. sudo docker logs -f dsh                  # 看到 [entrypoint] rebuild done 即生效

注意:补丁是叠加覆盖,不处理删除操作。若删除了源文件,需在 4090 上手工删掉
     对应产物(packages/xxx/lib 下同名 js/d.ts),或重建镜像。
TIP
