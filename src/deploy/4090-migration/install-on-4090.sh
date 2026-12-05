#!/usr/bin/env bash
# 在 4090 内网服务器上执行(root):校验 -> 导入镜像 -> 落位数据 -> 启动容器。
# 用法: sudo bash install-on-4090.sh [交付物目录]   (默认当前目录)
#
# 后续代码更新无需重跑本脚本:把增量包解到 /opt/dsh/app-patch 后 docker restart dsh 即可。
set -euo pipefail
TAG=dsh-zhongyou:0.2.2-rc.4-c7e7f66
# 宿主机对外可达的地址: BIND_IP 填本机 eth0 实际 IP(应用拒绝 0.0.0.0 和不在本机网卡上的 NAT 公网 IP)。
# TRUSTED_HOST 填浏览器侧访问用的 IP/域名(如公网 NAT IP),让 /api 接口接受跨 Host 请求,避免 403。
BIND_IP=$(ip -4 addr show eth0 2>/dev/null | grep -oP 'inet \K[\\.0-9]+' | head -1)
[ -n "$BIND_IP" ] || { echo "无法检测 eth0 IP,请手动设置 BIND_IP"; exit 1; }
TRUSTED_HOST="${TRUSTED_HOST:-}"
IN_DIR="${1:-$(pwd)}"
cd "$IN_DIR"
[ "$(id -u)" = 0 ] || { echo "请用 root/sudo 执行"; exit 1; }
echo "== 校验完整性 =="
sha256sum -c dsh-zhongyou-amd64.tar.sha256
sha256sum -c dsh-data-seed.tar.gz.sha256
echo "== 导入镜像 =="
docker load -i dsh-zhongyou-amd64.tar
docker run --rm --entrypoint node "$TAG" --version
echo "== 校验内置 pnpm store(离线装插件所需) =="
STORE_ENTRIES=$(docker run --rm --entrypoint sh "$TAG" -c 'ls -A /opt/pnpm-store 2>/dev/null | wc -l')
if [ "${STORE_ENTRIES:-0}" -gt 0 ]; then
  echo "内置 store 条目数: $STORE_ENTRIES (OK)"
else
  echo "警告: 镜像内 /opt/pnpm-store 为空,内网离线装插件可能失败"
fi
echo "== 落位持久化数据(镜像内 node 用户 uid=1000) =="
mkdir -p /opt/dsh/data /opt/dsh/workspace /opt/dsh/app-patch
tar xzf dsh-data-seed.tar.gz -C /opt/dsh/data
chown -R 1000:1000 /opt/dsh
chmod 700 /opt/dsh/data /opt/dsh/workspace
ls /opt/dsh/data/profiles/web/cordis.patch.yml >/dev/null && echo "profile 补丁已就位"
echo "== API 密钥环境文件 =="
if [ ! -f /opt/dsh/env ]; then
  printf 'HZ_VIBECODING_API_KEY=***' > /opt/dsh/env
  chmod 600 /opt/dsh/env
  echo "已生成 /opt/dsh/env,请填入内网 API Key 后重启: docker restart dsh"
fi
echo "== 启动 =="
docker rm -f dsh 2>/dev/null || true
TRUSTED_HOST_ARG=()
if [ -n "$TRUSTED_HOST" ]; then
  TRUSTED_HOST_ARG=(--trusted-host "$TRUSTED_HOST:8082")
fi
docker run -d --name dsh \
  --restart unless-stopped \
  --network host \
  --security-opt no-new-privileges:true \
  --pids-limit 512 \
  --env-file /opt/dsh/env \
  -e npm_config_store_dir=/var/lib/dsh/pnpm-store \
  -e npm_config_cache=/var/lib/dsh/pnpm-cache \
  -v /opt/dsh/data:/var/lib/dsh \
  -v /opt/dsh/workspace:/workspace \
  "$TAG" \
  node --import tsx/esm apps/cli/src/bin.ts web -- \
    --no-open --host "$BIND_IP" --port 8082 "${TRUSTED_HOST_ARG[@]}"
sleep 20
if docker logs dsh 2>&1 | grep -q 'dsh web:'; then
  docker logs dsh 2>&1 | grep 'dsh web:'
  echo "启动成功。浏览器直接打开上面的 URL 即可访问(已配置 --trusted-host),无需 SSH 隧道"
else
  echo "尚未打印 URL,稍后查看: docker logs dsh"
fi
echo ""
echo "后续更新代码: 把增量包解到 /opt/dsh/app-patch 后 docker restart dsh"
echo "验证插件离线安装: docker exec -it dsh dsh plugin --profile web add <包名>"
