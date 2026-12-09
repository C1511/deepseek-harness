#!/usr/bin/env bash
# 智能体平台 · DSH 容器入口
#
# 与单用户离线镜像的区别：
# 1. 绑定容器 IP（DSH 拒绝 0.0.0.0），端口由 DSH_PORT 指定。
# 2. 模型 Key 从 /run/secrets/vllm.key 注入环境变量，避免出现在 docker inspect。
# 3. 首次启动按 HZ_VIBECODING_* 环境变量渲染 profile（内网模型地址与模型清单）。
# 4. 默认不再按用户播种 pnpm store，也不再运行期重建产物；两者都需要显式开启。
# 5. 用构建产物 apps/cli/lib/bin.js 启动；缺失时才回退到源码 tsx（仅开发镜像）。
#
# 兼容：docker run <镜像> <命令> 时直接执行命令，不启动 DSH。
set -euo pipefail

DSH_SRC=/opt/platform-src
DSH_HOME=${DSH_HOME:-/var/lib/dsh}
PROFILE_DIR="$DSH_HOME/profiles/web"
PROFILE_FILE="$PROFILE_DIR/cordis.patch.yml"
PROFILE_TEMPLATE=/opt/dsh/profile-base.yml
PATCH_DIR=/opt/dsh/app-patch
PATCH_STAMP="$DSH_HOME/.app-patch.applied"
RUNTIME_STORE="$DSH_HOME/pnpm-store"
SHARED_STORE=/opt/pnpm-shared

log() { printf '[entrypoint] %s\n' "$*"; }
warn() { printf '[entrypoint] WARN: %s\n' "$*" >&2; }

# === 1. 监听地址与端口 ===
BIND_HOST=${DSH_BIND_HOST:-}
if [ -z "$BIND_HOST" ]; then
  BIND_HOST=$(hostname -i 2>/dev/null | awk '{print $1}')
fi
if [ -z "$BIND_HOST" ]; then
  warn "无法解析容器 IP，请显式设置 DSH_BIND_HOST"
  exit 1
fi
PORT=${DSH_PORT:-8082}

# === 2. 模型密钥 ===
KEY_FILE=${HZ_VIBECODING_API_KEY_FILE:-/run/secrets/vllm.key}
if [ -z "${HZ_VIBECODING_API_KEY:-}" ] && [ -r "$KEY_FILE" ]; then
  HZ_VIBECODING_API_KEY=$(cat "$KEY_FILE")
  export HZ_VIBECODING_API_KEY
fi
if [ -z "${HZ_VIBECODING_API_KEY:-}" ]; then
  warn "未提供模型密钥（$KEY_FILE 或 HZ_VIBECODING_API_KEY），模型调用会失败"
fi

# === 3. 首次生成 profile ===
mkdir -p "$PROFILE_DIR"

if [ ! -f "$PROFILE_FILE" ] || [ "${DSH_PROFILE_FORCE:-0}" = "1" ]; then
  if [ -r "$PROFILE_TEMPLATE" ] && [ -x /usr/local/bin/dsh-render-profile.py ]; then
    log "生成 profile: $PROFILE_FILE"
    python3 /usr/local/bin/dsh-render-profile.py "$PROFILE_TEMPLATE" "$PROFILE_FILE"
  else
    warn "缺少 profile 模板或渲染脚本，将使用 DSH 默认配置"
  fi
fi

# === 4. pnpm store ===
# 多用户下优先使用挂载的共享 store；未挂载时使用用户 home 内的目录，默认不播种。
if [ -d "$SHARED_STORE" ]; then
  pnpm config set store-dir "$SHARED_STORE" --global >/dev/null 2>&1 || warn "无法写入共享 pnpm store 配置"
  log "pnpm store: $SHARED_STORE"
else
  if [ "${DSH_STORE_SEED:-0}" = "1" ] && [ -d /opt/pnpm-store ]; then
    mkdir -p "$RUNTIME_STORE"
    if [ -z "$(ls -A "$RUNTIME_STORE" 2>/dev/null || true)" ]; then
      log "播种 pnpm store: /opt/pnpm-store -> $RUNTIME_STORE"
      cp -a /opt/pnpm-store/. "$RUNTIME_STORE/" || warn "pnpm store 播种不完整"
    fi
  fi
  pnpm config set store-dir "$RUNTIME_STORE" --global >/dev/null 2>&1 || warn "无法写入 pnpm store 配置"
  log "pnpm store: $RUNTIME_STORE"
fi

# === 5. 运行期补丁（默认关闭；补丁应在构建期烤入） ===
if [ "${DSH_PATCH_ENABLED:-0}" = "1" ] && [ -d "$PATCH_DIR" ] && [ -n "$(ls -A "$PATCH_DIR" 2>/dev/null || true)" ]; then
  if [ ! -w "$DSH_SRC" ]; then
    warn "源码树 $DSH_SRC 只读，无法应用运行期补丁；请在构建期把补丁烤进镜像，或临时 chmod -R u+w"
    exit 1
  fi
  patch_sum=$(find "$PATCH_DIR" -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
  applied_sum=$(cat "$PATCH_STAMP" 2>/dev/null || true)
  if [ "$patch_sum" != "$applied_sum" ]; then
    log "应用运行期补丁并重建产物（较慢，仅调试用）"
    cp -a "$PATCH_DIR/." "$DSH_SRC/"
    cd "$DSH_SRC"
    ./node_modules/.bin/tsx scripts/build.ts --scope artifacts --serial
    printf '%s\n' "$patch_sum" > "$PATCH_STAMP"
    log "补丁重建完成"
  fi
fi

# === 5.1 工作区目录去品牌化迁移 ===
# 旧版本把首次工作区放在 <Documents>/deepseek-harness/default-workspace。
# 迁移后保留旧路径的兼容链接，使注册表里已存的绝对路径继续可用。
LEGACY_WS=/workspace/deepseek-harness
NEW_WS=/workspace/platform
if [ -d "$LEGACY_WS" ] && [ ! -e "$NEW_WS" ]; then
  if mv "$LEGACY_WS" "$NEW_WS" 2>/dev/null; then
    ln -s platform "$LEGACY_WS" 2>/dev/null || warn "无法为旧工作区路径建立兼容链接"
    log "工作区目录已迁移：$LEGACY_WS -> $NEW_WS"
  else
    warn "工作区目录迁移失败，继续使用旧路径"
  fi
fi

# === 6. 启动 ===
# 工作区挂载点优先作为进程工作目录：源码树只读，模型不应在其下创建文件。
if [ -d /workspace ] && [ -w /workspace ]; then
  cd /workspace
fi
if [ "$#" -gt 0 ]; then
  exec "$@"
fi

WEB_ARGS=(--no-open --host "$BIND_HOST" --port "$PORT")
if [ -n "${DSH_PUBLIC_URL:-}" ]; then
  WEB_ARGS+=(--public-url "$DSH_PUBLIC_URL")
fi
if [ -n "${DSH_TRUSTED_HOST:-}" ]; then
  WEB_ARGS+=(--trusted-host "$DSH_TRUSTED_HOST")
fi

if [ -f "$DSH_SRC/apps/cli/lib/bin.js" ]; then
  log "启动构建版：$BIND_HOST:$PORT"
  exec node "$DSH_SRC/apps/cli/lib/bin.js" web "${WEB_ARGS[@]}"
fi

warn "未找到构建产物 apps/cli/lib/bin.js，回退到源码 tsx 启动（请检查镜像构建）"
cd "$DSH_SRC"
exec node --import tsx/esm apps/cli/src/bin.ts web -- "${WEB_ARGS[@]}"
