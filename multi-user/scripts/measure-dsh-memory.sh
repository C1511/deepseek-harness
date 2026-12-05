#!/usr/bin/env bash
# ============================================================
# 智能体平台 · DSH 容器内存测试脚本
#
# 在部署 DSH 的 Linux 宿主机上运行，需要 docker 权限。
#
# 用法：
#   chmod +x measure-dsh-memory.sh
#   ./measure-dsh-memory.sh [容器名] [选项]
#
# 示例：
#   ./measure-dsh-memory.sh dsh --label idle   --duration 120
#   ./measure-dsh-memory.sh dsh --label normal --duration 300
#   ./measure-dsh-memory.sh dsh --label heavy  --duration 300
#
# 选项：
#   -c, --container <名>   容器名，默认 dsh
#   -l, --label <状态>     本次测试标签（idle/normal/heavy）
#   -d, --duration <秒>    采样总时长，默认 300；0 表示只取一次快照
#   -i, --interval <秒>    采样间隔，默认 5
#   -o, --out <文件>       日志文件，默认 dsh-mem-<时间>.log
#   -h, --help             显示帮助
#
# 建议在三种状态下各跑一次，把每次末尾“请把下面这段复制回传”的内容发回。
# ============================================================

set -u

CONTAINER="dsh"
DURATION=300
INTERVAL=5
LABEL="manual"
OUT=""

usage() {
  cat <<'EOF'
用法:
  ./measure-dsh-memory.sh [容器名] [选项]

选项:
  -c, --container <名>   容器名，默认 dsh
  -l, --label <状态>     本次测试标签，如 idle/normal/heavy
  -d, --duration <秒>    采样总时长，默认 300；0 表示只取一次快照
  -i, --interval <秒>    采样间隔，默认 5
  -o, --out <文件>       日志文件，默认 dsh-mem-<时间>.log
  -h, --help             显示帮助

示例:
  ./measure-dsh-memory.sh dsh --label idle --duration 120
  ./measure-dsh-memory.sh dsh --label normal --duration 300
  ./measure-dsh-memory.sh dsh --label heavy --duration 300
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    -c|--container) CONTAINER="${2:-}"; shift 2 ;;
    -l|--label)     LABEL="${2:-}";     shift 2 ;;
    -d|--duration)  DURATION="${2:-}";  shift 2 ;;
    -i|--interval)  INTERVAL="${2:-}";  shift 2 ;;
    -o|--out)       OUT="${2:-}";       shift 2 ;;
    -h|--help)      usage; exit 0 ;;
    -*)             echo "未知选项: $1" >&2; usage; exit 2 ;;
    *)              CONTAINER="$1"; shift ;;
  esac
done

if [ -z "$CONTAINER" ]; then
  echo "错误：容器名不能为空。" >&2
  exit 2
fi

case "$DURATION" in
  ''|*[!0-9]*) echo "错误：--duration 必须是非负整数秒。" >&2; exit 2 ;;
esac
case "$INTERVAL" in
  ''|0|*[!0-9]*) echo "错误：--interval 必须是正整数秒。" >&2; exit 2 ;;
esac

if ! command -v docker >/dev/null 2>&1; then
  echo "错误：找不到 docker 命令。" >&2
  exit 2
fi
if ! docker info >/dev/null 2>&1; then
  echo "错误：无法访问 Docker。请用 sudo 运行，或把当前用户加入 docker 组。" >&2
  exit 2
fi
if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "错误：找不到容器 $CONTAINER。当前容器列表：" >&2
  docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}' >&2
  exit 2
fi

if [ -z "$OUT" ]; then
  OUT="dsh-mem-$(date +%Y%m%d-%H%M%S).log"
fi

# 同时输出到屏幕和日志文件
exec > >(tee -a "$OUT") 2>&1

human() {
  awk -v b="${1:-0}" 'BEGIN{
    split("B KiB MiB GiB TiB", u, " ");
    i = 1;
    while (b >= 1024 && i < 5) { b = b / 1024; i++ }
    printf "%.2f %s", b, u[i]
  }'
}

NAME=$(docker inspect -f '{{.Name}}' "$CONTAINER" 2>/dev/null | sed 's#^/##')
IMAGE=$(docker inspect -f '{{.Config.Image}}' "$CONTAINER" 2>/dev/null || echo "unknown")
STATUS=$(docker inspect -f '{{.State.Status}}' "$CONTAINER" 2>/dev/null || echo "unknown")
MEM_LIMIT=$(docker inspect -f '{{.HostConfig.Memory}}' "$CONTAINER" 2>/dev/null || echo 0)
NANO_CPUS=$(docker inspect -f '{{.HostConfig.NanoCpus}}' "$CONTAINER" 2>/dev/null || echo 0)
CPU_QUOTA=$(docker inspect -f '{{.HostConfig.CpuQuota}}' "$CONTAINER" 2>/dev/null || echo 0)
CPU_PERIOD=$(docker inspect -f '{{.HostConfig.CpuPeriod}}' "$CONTAINER" 2>/dev/null || echo 0)
PIDS_LIMIT=$(docker inspect -f '{{.HostConfig.PidsLimit}}' "$CONTAINER" 2>/dev/null || echo 0)
WORKDIR=$(docker inspect -f '{{.Config.WorkingDir}}' "$CONTAINER" 2>/dev/null || true)
START_CMD=$(docker inspect -f '{{json .Config.Entrypoint}} {{json .Config.Cmd}}' "$CONTAINER" 2>/dev/null || true)

case "${MEM_LIMIT:-0}" in
  ''|0|null|'<no value>') MEM_LIMIT_H="未设置" ;;
  *) MEM_LIMIT_H=$(human "$MEM_LIMIT") ;;
esac

if [ "${NANO_CPUS:-0}" -gt 0 ] 2>/dev/null; then
  CPU_H=$(awk -v n="$NANO_CPUS" 'BEGIN{printf "%.2f 核", n / 1000000000}')
elif [ "${CPU_QUOTA:-0}" -gt 0 ] 2>/dev/null && [ "${CPU_PERIOD:-0}" -gt 0 ] 2>/dev/null; then
  CPU_H=$(awk -v q="$CPU_QUOTA" -v p="$CPU_PERIOD" 'BEGIN{printf "%.2f 核", q / p}')
else
  CPU_H="未设置"
fi

case "${PIDS_LIMIT:-0}" in
  ''|0|null|'<no value>') PIDS_LIMIT_H="未设置" ;;
  *) PIDS_LIMIT_H="$PIDS_LIMIT" ;;
esac

CORES=$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo "?")
HOST_RAM_B=$(awk '/^MemTotal:/{print $2 * 1024}' /proc/meminfo 2>/dev/null || echo 0)
HOST_AVAIL_B=$(awk '/^MemAvailable:/{print $2 * 1024}' /proc/meminfo 2>/dev/null || echo 0)
HOST_RAM_H=$(human "$HOST_RAM_B")
HOST_AVAIL_H=$(human "$HOST_AVAIL_B")
OS_NAME=$(awk -F= '/^PRETTY_NAME=/{gsub(/"/, "", $2); print $2; exit}' /etc/os-release 2>/dev/null)
KERNEL=$(uname -r 2>/dev/null || echo "unknown")

CGROUP_VER="unknown"
CGROUP_MEM_FILE=""
if docker exec "$CONTAINER" sh -c 'test -f /sys/fs/cgroup/memory.current' >/dev/null 2>&1; then
  CGROUP_VER="v2"
  CGROUP_MEM_FILE="/sys/fs/cgroup/memory.current"
elif docker exec "$CONTAINER" sh -c 'test -f /sys/fs/cgroup/memory/memory.usage_in_bytes' >/dev/null 2>&1; then
  CGROUP_VER="v1"
  CGROUP_MEM_FILE="/sys/fs/cgroup/memory/memory.usage_in_bytes"
fi

if docker exec "$CONTAINER" sh -c "ps -eo args 2>/dev/null | grep -Eq 'tsx|/bin\\.ts'" >/dev/null 2>&1; then
  START_MODE="源码直启（tsx，内存偏高）"
else
  START_MODE="构建版 / 其他"
fi

read_mem() {
  if [ -n "$CGROUP_MEM_FILE" ]; then
    docker exec "$CONTAINER" sh -c "cat $CGROUP_MEM_FILE" 2>/dev/null | tr -d '\r\n'
  fi
}

node_rss_kb() {
  docker exec "$CONTAINER" sh -c \
    "ps -eo rss,args --sort=-rss 2>/dev/null | awk '\$1+0>0 && \$0 ~ /node/ {print \$1; exit}'" \
    2>/dev/null | tr -d '\r\n'
}

node_count() {
  docker exec "$CONTAINER" sh -c "ps -eo comm 2>/dev/null | tr -d ' ' | grep -c '^node$'" 2>/dev/null | tr -d '\r\n'
}

echo "============================================================"
echo " 智能体平台 · DSH 容器内存测试"
echo " 时间: $(date '+%F %T %Z')"
echo " 标签: ${LABEL}"
echo "============================================================"
echo "宿主: ${OS_NAME:-unknown} / kernel ${KERNEL}"
echo "CPU:  ${CORES} 核"
echo "内存: ${HOST_RAM_H}（可用 ${HOST_AVAIL_H}）"
echo
echo "容器: ${NAME}（${IMAGE}）"
echo "状态: ${STATUS}"
echo "内存限制: ${MEM_LIMIT_H}"
echo "CPU 限制: ${CPU_H}"
echo "PIDs 限制: ${PIDS_LIMIT_H}"
echo "工作目录: ${WORKDIR:-unknown}"
echo "启动命令: ${START_CMD:-unknown}"
echo "启动方式: ${START_MODE}"
echo "cgroup: ${CGROUP_VER}"
if [ "$STATUS" != "running" ]; then
  echo "警告: 容器当前状态是 ${STATUS}，建议先启动再测，否则采不到内存数据。"
fi
echo
echo "--- 进程 RSS Top ---"
docker exec "$CONTAINER" sh -c 'ps -eo pid,ppid,rss,pcpu,comm,args --sort=-rss 2>/dev/null | head -12' || echo "（容器内没有 ps，可忽略）"
echo
echo "--- 开始采样（${DURATION} 秒 / 每 ${INTERVAL} 秒）---"
echo "时间       内存           CPU       PIDs"
echo "------------------------------------------------------------"

S_START=$(date +%s)
COUNT=0
SUM=0
MIN=0
MAX=0
MAX_AT=""
MAX_CPU="0"
MAX_PIDS=0
MAX_NODE_RSS=0
NODE_CNT_LAST=0
INTERRUPTED=0
trap 'INTERRUPTED=1' INT

while :; do
  NOW=$(date +%H:%M:%S)
  MEM=$(read_mem)
  case "$MEM" in
    ''|*[!0-9]*) MEM="" ;;
  esac

  STATS=$(docker stats --no-stream --format '{{.MemUsage}}|{{.CPUPerc}}|{{.PIDs}}' "$CONTAINER" 2>/dev/null || true)
  CPU=$(printf '%s' "$STATS" | awk -F'|' '{gsub(/%/, "", $2); print $2 + 0}')
  PIDS=$(printf '%s' "$STATS" | awk -F'|' '{print $3 + 0}')
  [ -n "$CPU" ] || CPU=0
  [ -n "$PIDS" ] || PIDS=0

  if [ -n "$MEM" ]; then
    COUNT=$((COUNT + 1))
    SUM=$((SUM + MEM))
    if [ "$COUNT" -eq 1 ] || [ "$MEM" -lt "$MIN" ]; then
      MIN=$MEM
    fi
    if [ "$MEM" -gt "$MAX" ]; then
      MAX=$MEM
      MAX_AT=$NOW
    fi
  fi

  MAX_CPU=$(awk -v a="$MAX_CPU" -v b="$CPU" 'BEGIN{print (b + 0 > a + 0) ? b : a}')
  if [ "$PIDS" -gt "$MAX_PIDS" ] 2>/dev/null; then
    MAX_PIDS=$PIDS
  fi

  if [ "$COUNT" -eq 1 ] || [ $((COUNT % 6)) -eq 0 ]; then
    NODE_RSS=$(node_rss_kb)
    NODE_CNT=$(node_count)
    case "$NODE_RSS" in
      ''|*[!0-9]*) NODE_RSS=0 ;;
    esac
    case "$NODE_CNT" in
      ''|*[!0-9]*) NODE_CNT=0 ;;
    esac
    if [ "$NODE_RSS" -gt "$MAX_NODE_RSS" ]; then
      MAX_NODE_RSS=$NODE_RSS
    fi
    NODE_CNT_LAST=$NODE_CNT
  fi

  printf '%s  %-12s  %-8s  %s\n' "$NOW" "$(human "${MEM:-0}")" "${CPU}%" "$PIDS"

  if [ "$DURATION" -eq 0 ]; then
    break
  fi

  sleep "$INTERVAL"

  if [ "$INTERRUPTED" -eq 1 ]; then
    echo "收到中断，提前结束采样。"
    break
  fi

  ELAPSED=$(( $(date +%s) - S_START ))
  if [ "$ELAPSED" -ge "$DURATION" ]; then
    break
  fi
done

if [ "$COUNT" -gt 0 ]; then
  AVG=$((SUM / COUNT))
else
  AVG=0
fi

echo
echo "================ 汇总 ================"
if [ "$COUNT" -gt 0 ]; then
  echo "采样次数: ${COUNT} 次 / ${DURATION} 秒（间隔 ${INTERVAL} 秒）"
  echo "内存峰值: $(human "$MAX")（${MAX_AT}）"
  echo "内存平均: $(human "$AVG")"
  echo "内存最低: $(human "$MIN")"
else
  echo "未采集到 cgroup 内存数据；请检查容器是否在运行、cgroup 文件是否可读。"
fi
echo "CPU 峰值: ${MAX_CPU}%"
echo "PIDs 峰值: ${MAX_PIDS}"
echo "Node RSS 峰值: $(human "$((MAX_NODE_RSS * 1024))")"
echo "Node 进程数: ${NODE_CNT_LAST}"
echo "启动方式: ${START_MODE}"
echo "内存限制: ${MEM_LIMIT_H}"
echo "CPU 限制: ${CPU_H}"
echo "cgroup: ${CGROUP_VER}"

echo
echo "===== 请把下面这段复制回传 ====="
echo "label: ${LABEL}"
echo "host: ${CORES} cores, ${HOST_RAM_H} RAM (${OS_NAME:-unknown})"
echo "container: ${NAME} (${IMAGE}), status=${STATUS}"
echo "limits: memory=${MEM_LIMIT_H}, cpu=${CPU_H}, pids=${PIDS_LIMIT_H}"
echo "start_mode: ${START_MODE}"
echo "cgroup: ${CGROUP_VER}"
echo "samples: ${COUNT} / ${DURATION}s @ ${INTERVAL}s"
echo "mem_peak: $(human "$MAX") at ${MAX_AT:-n/a}"
echo "mem_avg: $(human "$AVG")"
echo "mem_min: $(human "$MIN")"
echo "cpu_peak: ${MAX_CPU}%"
echo "pids_peak: ${MAX_PIDS}"
echo "node_rss_peak_kb: ${MAX_NODE_RSS}"
echo "node_count: ${NODE_CNT_LAST}"
echo "===== 结束 ====="
echo
echo "完整日志: ${OUT}"
