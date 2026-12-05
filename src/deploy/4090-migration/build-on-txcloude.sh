#!/usr/bin/env bash
# 在 txcloude 上执行:构建镜像 -> 预热启动(生成可离线启动的 DSH home 数据) -> 导出交付物。
# 用法: bash deploy/4090-migration/build-on-txcloude.sh
set -euo pipefail
cd "$(dirname "$0")/../.."           # 进入同步过来的仓库根
TAG=dsh-zhongyou:0.2.2-rc.4-c7e7f66

echo "== 预检 =="
command -v docker >/dev/null || { echo "缺少 docker"; exit 1; }
curl -fsI --connect-timeout 8 https://registry.npmjs.org/pnpm >/dev/null \
  || { echo "npm registry 不可达,无法构建"; exit 1; }
df -h . | tail -1

echo "== 临时 swap(仅构建期,root 可用时) =="
if sudo -n true 2>/dev/null; then
  SWAP_MB=$(free -m | awk '/^Swap:/{print $2}')
  if [ "${SWAP_MB:-0}" -lt 3000 ] && [ ! -e /dsh-build-swap ]; then
    sudo fallocate -l 4G /dsh-build-swap && sudo chmod 600 /dsh-build-swap \
      && sudo mkswap -q /dsh-build-swap && sudo swapon /dsh-build-swap \
      && echo "已启用 4G 构建期 swap"
  fi
fi

echo "== 构建(2 核,预计 20-60 分钟;日志见 build.log) =="
cp -f deploy/4090-migration/Dockerfile.dockerignore .dockerignore
docker build -f deploy/4090-migration/Dockerfile -t "$TAG" .

echo "== 预热运行:生成 profiles/web 组合(离线启动所需的数据种子) =="
PRIME_DIR="$HOME/dsh-build/priming"
rm -rf "$PRIME_DIR" && mkdir -p "$PRIME_DIR/data/profiles/web"
cp deploy/4090-migration/seed/profiles-web-cordis.patch.yml \
   "$PRIME_DIR/data/profiles/web/cordis.patch.yml"
# 镜像以 node(uid 1000) 运行,宿主目录需同属主,否则写 /var/lib/dsh 会 EACCES
chown -R 1000:1000 "$PRIME_DIR/data"
# DSH_STORE_SEED=0: pnpm store 已随镜像分发,由内网首次启动时播种到持久目录,
# 这里跳过,避免把几百 MB 的 store 打进数据种子包。
docker run --rm --name dsh-prime --network host \
  -v "$PRIME_DIR/data:/var/lib/dsh" \
  -e DSH_STORE_SEED=0 \
  -e npm_config_store_dir=/var/lib/dsh/pnpm-store \
  -e npm_config_cache=/var/lib/dsh/pnpm-cache \
  "$TAG" >"$PRIME_DIR/boot.log" 2>&1 &
PRIME_PID=$!
READY=0
for i in $(seq 1 120); do
  if grep -q 'dsh web:' "$PRIME_DIR/boot.log" 2>/dev/null; then READY=1; break; fi
  kill -0 $PRIME_PID 2>/dev/null || break
  sleep 5
done
if [ "$READY" != 1 ]; then
  echo "预热启动未就绪,日志尾部:"; tail -60 "$PRIME_DIR/boot.log"; exit 1
fi
grep 'dsh web:' "$PRIME_DIR/boot.log"
docker stop -t 20 dsh-prime >/dev/null 2>&1 || true
echo "预热数据大小: $(du -sh "$PRIME_DIR/data" | cut -f1)"

echo "== 导出交付物 =="
OUT="$HOME/dsh-build/out"
rm -rf "$OUT" && mkdir -p "$OUT"
docker save -o "$OUT/dsh-zhongyou-amd64.tar" "$TAG"
(cd "$PRIME_DIR/data" && tar czf "$OUT/dsh-data-seed.tar.gz" --exclude 'pnpm-cache' --exclude 'pnpm-store' .)
(cd "$OUT" \
  && sha256sum dsh-zhongyou-amd64.tar > dsh-zhongyou-amd64.tar.sha256 \
  && sha256sum dsh-data-seed.tar.gz   > dsh-data-seed.tar.gz.sha256)
# 安装脚本与环境模板一并放入交付目录,内网只传这一个目录即可
cp deploy/4090-migration/BUILD_COMMIT.txt \
   deploy/4090-migration/install-on-4090.sh \
   deploy/4090-migration/env.4090 \
   deploy/4090-migration/README.md \
   deploy/4090-migration/make-app-patch.sh \
   "$OUT/"
chmod 700 "$OUT/install-on-4090.sh"
ls -lh "$OUT"
docker builder prune -f >/dev/null 2>&1 || true

if sudo -n true 2>/dev/null; then
  sudo swapoff /dsh-build-swap 2>/dev/null && sudo rm -f /dsh-build-swap || true
fi
echo "完成。交付目录: $HOME/dsh-build/out"
