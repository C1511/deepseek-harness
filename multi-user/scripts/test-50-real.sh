#!/usr/bin/env bash
# 真实环境 50 账号 / 50 实例测试（在部署机 root 执行）。
#
# 只操作前缀为 t 的测试账号（t01–t50），不会碰真实用户：
#   创建账号 → 更新路由 → 逐个启动实例 → 校验端口监听 → 删除账号 → 更新路由。
#
# 用法：
#   sudo bash multi-user/scripts/test-50-real.sh
#   COUNT=100 PREFIX=lt TEST_PASSWORD='Gov@2026pass' sudo -E bash multi-user/scripts/test-50-real.sh
#
# 注意：本脚本不执行网页登录（门户有验证码）。登录/launch 的完整流程由
#       multi-user/portal/test/load-50.mjs 在本地覆盖；真实环境建议另用浏览器抽查 2–3 个账号。
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PORTAL=${DSH_PORTAL_CONTAINER:-dsh-portal}
COUNT=${COUNT:-50}
PREFIX=${PREFIX:-t}
PASSWORD=${TEST_PASSWORD:-Gov@2026pass}
PORT_BASE=${DSH_PORT_BASE:-31100}

log() { printf '\n[test-50] %s\n' "$*"; }
die() { printf '\n[test-50] 错误：%s\n' "$*" >&2; exit 1; }

# set -e 下静默退出很难排查，这里打印失败行和命令
trap 'rc=$?; printf "\n[test-50] 失败：第 %s 行，命令：%s（退出码 %s）\n" "$LINENO" "$BASH_COMMAND" "$rc" >&2' ERR

[ "$(id -u)" -eq 0 ] || die "请以 root 运行：sudo bash $0"
docker inspect "$PORTAL" >/dev/null 2>&1 || die "门户容器不存在：$PORTAL"
command -v curl >/dev/null 2>&1 || die "未找到 curl"

userctl() {
  docker exec "$PORTAL" node /app/scripts/userctl.mjs "$@"
}

# 账号快照：只读一次 list，避免循环里反复调用导致管道提前关闭（EPIPE）
declare -A slots=()
declare -A instances=()
declare -A exists=()

refresh_users() {
  local output
  if ! output=$(userctl list); then
    die "读取账号列表失败，请检查门户：docker logs $PORTAL"
  fi
  slots=()
  instances=()
  exists=()
  while IFS=$'\t' read -r name display slot_field status_field instance_field last_field; do
    [ -n "$name" ] || continue
    [ "$name" = "用户名" ] && continue
    exists["$name"]=1
    slots["$name"]="${slot_field#*=}"
    instances["$name"]="${instance_field#*=}"
  done <<< "$output"
}

names=()
for i in $(seq -w 1 "$COUNT"); do
  names+=("${PREFIX}${i}")
done

# ---------- 1. 创建账号 ----------
log "创建测试账号（${names[0]} … ${names[-1]}）"
refresh_users
created=0
existing=0
for name in "${names[@]}"; do
  if [ -n "${exists[$name]:-}" ]; then
    existing=$((existing + 1))
    continue
  fi
  if ! userctl add "$name" --display "压测${name}" --password "$PASSWORD" >/dev/null; then
    die "创建账号失败：$name"
  fi
  exists["$name"]=1
  created=$((created + 1))
done
log "新建 $created 个，已存在 $existing 个"
bash "$ROOT_DIR/scripts/apply-routes.sh"

# ---------- 2. 启动实例 ----------
log "逐个启动实例（首次启动会慢一些）"
started=0
for name in "${names[@]}"; do
  if ! userctl instance "$name" start >/dev/null; then
    die "启动实例失败：$name（查看日志：docker logs -f dsh-u-<槽位>）"
  fi
  started=$((started + 1))
  if [ $((started % 10)) -eq 0 ]; then
    log "已启动 $started/$COUNT"
  fi
done

# ---------- 3. 校验容器与端口 ----------
log "校验实例端口（期望每个返回 401）"
refresh_users
failed=0
checked=0
for name in "${names[@]}"; do
  slot=${slots[$name]:-}
  if [ -z "$slot" ]; then
    printf '  %-6s 账号缺失\n' "$name"
    failed=$((failed + 1))
    continue
  fi
  inst=${instances[$name]:-unknown}
  if [[ "$inst" != ready* ]]; then
    printf '  %-6s slot=%-3s 实例状态=%s\n' "$name" "$slot" "$inst"
    failed=$((failed + 1))
    continue
  fi
  port=$((PORT_BASE + slot))
  code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:${port}/" || true)
  if [ "$code" != "401" ]; then
    printf '  %-6s slot=%-3s port=%s HTTP=%s（期望 401）\n' "$name" "$slot" "$port" "$code"
    failed=$((failed + 1))
  fi
  checked=$((checked + 1))
  if [ $((checked % 10)) -eq 0 ]; then
    log "已检查 $checked/$COUNT"
  fi
done

running=$(docker ps --filter name=dsh-u- --format '{{.Names}}' | wc -l | tr -d ' ') || running='?'
log "当前运行实例容器：$running 个"
free -h | awk 'NR == 1 || /Mem:/' || true
[ "$failed" -eq 0 ] || die "有 $failed 个测试账号未通过端口检查"

# ---------- 4. 删除账号 ----------
log "删除测试账号（不归档测试数据）"
for name in "${names[@]}"; do
  if ! userctl delete "$name" --yes --no-archive >/dev/null; then
    die "删除账号失败：$name"
  fi
done
bash "$ROOT_DIR/scripts/apply-routes.sh"

refresh_users
left=0
for name in "${names[@]}"; do
  [ -n "${exists[$name]:-}" ] && left=$((left + 1))
done
[ "$left" -eq 0 ] || die "仍有 $left 个测试账号未删除"

log "完成：$COUNT 个账号的创建 / 启动 / 端口校验 / 删除全部通过"
