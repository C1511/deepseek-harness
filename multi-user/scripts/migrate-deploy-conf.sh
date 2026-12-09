#!/usr/bin/env bash
# 把旧 deploy.sh 的参数值迁入当前 deploy.sh.template。
#
# 为什么要迁移：setup.sh 只在 deploy.sh 不存在时才复制模板，一旦存在就永远沿用，
# 于是新模板里新增的配置项（或已删除的旧配置项）在旧部署上永远对不上，
# 表现是「参数填了但不生效」。这里按模板重新生成，只搬运同名变量的值，
# 模板新增/改动的其余内容全部以新版为准。
#
# 用法（setup.sh 自动调用，也可手动执行）：
#   bash multi-user/scripts/migrate-deploy-conf.sh [deploy.sh 路径]
#
# 约定：deploy.sh 与 deploy.sh.template 顶部都有 `# deploy-conf-version: N`。
# 版本相同直接跳过；旧文件没有该标记视为 0。
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DEPLOY=${1:-"$ROOT_DIR/deploy/deploy.sh"}
TEMPLATE="$ROOT_DIR/deploy/deploy.sh.template"

log() { printf '[migrate] %s\n' "$*"; }
die() { printf '[migrate] 错误：%s\n' "$*" >&2; exit 1; }

[ -f "$DEPLOY" ] || { log "没有 $DEPLOY，跳过"; exit 0; }
[ -r "$TEMPLATE" ] || die "缺少模板：$TEMPLATE"

conf_version() {
  sed -n 's/^# deploy-conf-version:[[:space:]]*\([0-9][0-9]*\).*$/\1/p' "$1" | head -1
}

# 版本号可能被手工改过，或旧文件结构本身错乱（典型：`TLS_CERT=${TLS_CERT:-$DATA_ROOT/...}`
# 写在 DATA_ROOT 赋值之前，运行到那行就报 `DATA_ROOT: unbound variable`）。
# 这类文件即使版本号相同也按模板重建。
# @param 待检查的 deploy.sh
# @return 0 = 在赋值之前就引用了 DATA_ROOT（或根本没有赋值）
data_root_used_before_assignment() {
  local file=$1 assign first_use
  assign=$(grep -n '^[[:space:]]*DATA_ROOT=' "$file" | head -1 | cut -d: -f1)
  first_use=$(grep -n 'DATA_ROOT' "$file" \
    | grep -v -e '^[0-9]*:[[:space:]]*#' -e '^[0-9]*:[[:space:]]*DATA_ROOT=' \
    | head -1 | cut -d: -f1)
  [ -n "$first_use" ] || return 1
  [ -z "$assign" ] && return 0
  [ "$first_use" -lt "$assign" ]
}

OLD_VERSION=$(conf_version "$DEPLOY")
OLD_VERSION=${OLD_VERSION:-0}
NEW_VERSION=$(conf_version "$TEMPLATE")
NEW_VERSION=${NEW_VERSION:-0}

if [ "$OLD_VERSION" -ge "$NEW_VERSION" ]; then
  if ! data_root_used_before_assignment "$DEPLOY"; then
    log "deploy.sh 已是版本 $OLD_VERSION（模板 $NEW_VERSION），无需迁移"
    exit 0
  fi
  log "deploy.sh 版本号是 $OLD_VERSION，但结构已损坏（$DATA_ROOT 先用后定义），按模板重建"
fi

# 只搬运「旧文件里有、模板里也有」的顶层赋值行，值原样保留（含引号与行尾注释）。
declare -A OLD_VALUE=()
while IFS= read -r line; do
  [[ $line =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
  OLD_VALUE[${BASH_REMATCH[1]}]=${BASH_REMATCH[2]}
done < "$DEPLOY"

TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
carried=0
while IFS= read -r line || [ -n "$line" ]; do
  if [[ $line =~ ^([A-Za-z_][A-Za-z0-9_]*)= ]]; then
    name=${BASH_REMATCH[1]}
    if [ -n "${OLD_VALUE[$name]+set}" ]; then
      printf '%s=%s\n' "$name" "${OLD_VALUE[$name]}"
      carried=$((carried + 1))
      continue
    fi
  fi
  printf '%s\n' "$line"
done < "$TEMPLATE" > "$TMP"

BACKUP="$DEPLOY.bak-$(date +%Y%m%d-%H%M%S)"
cp -p "$DEPLOY" "$BACKUP"
cat "$TMP" > "$DEPLOY"
chmod 600 "$DEPLOY"

# 生成结果先自检，避免把「能写不能跑」的文件留给 setup.sh。
bash -n "$DEPLOY" || die "生成后的 deploy.sh 语法检查未通过：$DEPLOY（旧文件备份：$BACKUP）"
if data_root_used_before_assignment "$DEPLOY"; then
  die "生成后的 deploy.sh 仍在定义 DATA_ROOT 之前引用它：$DEPLOY（旧文件备份：$BACKUP）
       通常是旧文件里的 TLS_CERT / TLS_KEY 用了 \$DATA_ROOT；请按模板把这两项改成空值或绝对路径"
fi

# 模板里带 `# required` 的项必须有真实值；空值或仍是 <占位符> 都算未填写。
missing=()
while IFS= read -r line; do
  [[ $line =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
  [[ $line == *'# required'* ]] || continue
  name=${BASH_REMATCH[1]}
  raw=${BASH_REMATCH[2]}
  raw=$(printf '%s' "$raw" | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//')
  case $raw in
    ''|'""'|"''") missing+=("$name") ;;
    *'<'*'>'*) missing+=("$name") ;;
  esac
done < "$DEPLOY"

if [ ${#missing[@]} -gt 0 ]; then
  log "旧文件备份：$BACKUP"
  die "迁移后仍有必填参数未填写：${missing[*]}
       请编辑 $DEPLOY 补全后重新执行 sudo bash setup.sh（本次已按新模板生成，其余参数值已保留）"
fi

log "已从旧 deploy.sh 迁移 $carried 个参数值（$OLD_VERSION → $NEW_VERSION）"
log "旧文件备份：$BACKUP"
log "模板新增的配置项已使用默认值/占位值，请检查后重新执行：sudo bash setup.sh"
diff -u "$BACKUP" "$DEPLOY" | sed -n '1,60p' || true
