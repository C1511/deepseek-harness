# DSH 工作台保存知识库配置时提示页面已过期

适用范围为使用 dsh-web:chrome75-layout-v7-k8s 或其 PostgreSQL 派生镜像的 DSH Helm 站点。补丁只修改原应用 Chart 的 Nginx 模板。无需重建镜像或重新导入数据。独立 Docker、不同模板或没有 Cookie 名称错配的站点请先诊断。

## 先确认

在 DSH 工作台浏览器开发者工具 Network 中查看保存请求。若 POST /_dsh/weknora 返回 403 且 error 为 csrf，打开该工作台页面的控制台，仅查看名称。不要复制或发送 Cookie 的值、API Key 或完整请求头。

```js
({
  page: document.querySelector('meta[name="dsh-portal-csrf-cookie"]')?.content || 'dsh_csrf',
  available: document.cookie.split(';').map(v => v.trim().split('=')[0]).filter(n => n.endsWith('_csrf'))
})
```

在门户 Deployment 中核对 DSH_COOKIE_PREFIX。正确名称为前缀加 _csrf，未配置前缀时为 dsh_csrf。同一 IP 不同端口的 Cookie 共享作用域，不能随便取第一个。前端读取名称错误时请用以下补丁。若名称已经一致，先退出 DSH 并关掉同站旧标签页，重新登录后检查保存请求是否仍为 403，以及代理有无过滤 X-CSRF-Token。401 则先检查登录会话。

## 应用到已安装的 Helm 站点

使用 Helm 3、kubectl、Python 3 和 PyYAML，在原部署节点执行。确认原 Nginx 编译了 http_sub_module（官方 nginx:alpine 带有该模块）。下列步骤用原站点相同版本的 Chart 副本，不能直接套用其他站点或新版的整套 Chart。使用配套 kubeconfig，确认当前集群。先备份当前业务数据、等待工作台任务完成，保留尚未持久化的文件。更新会重启门户 Pod，门户可能重新协调工作台。无需删除任何 Pod、PVC 或数据库。

将补丁 tar.gz 和 .sha256 置于同一目录，使用同一个 Bash 会话执行。先预检，预检不会更新集群。

```bash
set -euo pipefail
umask 077
sha256sum -c dsh-csrf-60e47e90ed.tar.gz.sha256
FIX=$(mktemp -d /var/tmp/dsh-csrf.XXXXXXXX)
echo "$FIX"
tar -xzf dsh-csrf-60e47e90ed.tar.gz -C "$FIX"
kubectl config current-context
helm list -A
read -rp '原 DSH 命名空间 ' NS
read -rp '应用 release 名（通常是 dsh，不是 pg-server） ' REL
read -rp '原版 helm/dsh 目录绝对路径（含 Chart.yaml） ' CHART
test -f "$CHART/Chart.yaml"
cp -a "$CHART" "$FIX/chart"
cd "$FIX"
test ! -L chart/templates/nginx.yaml
echo '5549608e11ff738cfaf240ac4de01cc757deaccc0566944187b0e9460bc715d0  chart/templates/nginx.yaml' | sha256sum -c -
helm history "$REL" -n "$NS" | tee history.txt
helm get values "$REL" -n "$NS" --all -o yaml > values.yaml
helm get manifest "$REL" -n "$NS" > current.yaml
cp nginx.yaml chart/templates/nginx.yaml
helm lint chart -f values.yaml
helm template "$REL" chart -n "$NS" -f values.yaml --is-upgrade > candidate.yaml
python3 check-csrf.py current.yaml candidate.yaml "$REL"
```

副本中保存了站点配置，请妥善保管。模板校验失败、输出 STOP、原来有自定义网关，或预检名称与现场不一致时，保留现场，先比较差异。请勿跳过预检。若旧模板仅换行符不同，先检查来源及文件差异。

仅当预检确认只变更 default.conf 和 checksum/nginx，且输出的 Cookie 名称与门户实际值一致，在维护窗口执行下列步骤。此处更新现有应用 release，不使用 --install。

```bash
helm upgrade "$REL" "$FIX/chart" -n "$NS" -f "$FIX/values.yaml" --atomic --wait --timeout 10m
kubectl -n "$NS" rollout status "deployment/$REL-portal" --timeout=5m
```

强制刷新工作台，重新检查页面读取的名称。再保存本人有权使用的知识库配置，确认请求返回 200，刷新后配置仍在。保存成功仅表示 DSH 已接收配置，需另行用知识库查询确认路由和 API Key。服务地址按工作台能访问的实际路径填写，包含 /api/v1。不要把登录密码填作 API Key。

如果要回退，查看 history.txt 中升级前的成功修订号。

```bash
read -rp '升级前的成功修订号 ' REV
helm rollback "$REL" "$REV" -n "$NS" --wait --timeout 10m
```

后续部署时，在已经核对的同版部署源码中保留修改后的 templates/nginx.yaml，避免升级时还原旧模板。之前发布的两个 60e 离线包都早于此补丁，使用这两个包时也需要合入该模板。
