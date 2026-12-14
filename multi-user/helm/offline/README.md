# 60e47e90ed 部署升级到 DSH 持久化修复版

已有 Helm PostgreSQL 站点使用新版单文件脚本时，请直接阅读[内网运维与开发交接手册](OPERATIONS.md)。下文记录旧离线包的手工操作与迁移流程，勿与一键更新混用。

适用于 Linux amd64 单节点、Kubernetes 使用同一个 Docker 镜像库的环境。修复版门户为 `dsh-portal:pg-test-v4`，工作台为 `dsh-web:chrome75-pg-test-v5`。目标服务器要有 Helm 3、kubectl、Docker、Python 3 和 PyYAML、rsync、openssl、systemd、FUSE、/usr/local/bin/juicefs（测试用 1.1.0）。这些宿主机软件和证书需在内网准备。已有 PostgreSQL 站点按 A 操作，文件版 Helm 按 B，原始 Docker 部署按 C。不要仅根据提交号、端口、命名空间或残留的 pg-server 判断。

## 1. 只读确认部署方式

在原数据节点上用 root 和正确的 kubeconfig 执行。核对当前集群，尤其避免切到测试集群。

```bash
kubectl config current-context
helm list -A
kubectl get deploy -A -l dsh-role=portal
docker ps -a --format '{{.Names}} {{.Image}}' | grep '^dsh-' || true
```

有 Helm 门户时按实际输入命名空间和应用 release 名。下面只输出环境变量名称，不输出数据库连接串。

```bash
read -rp '原命名空间 ' NS
read -rp '应用 release 名（通常是 dsh） ' REL
kubectl -n "$NS" get deploy "$REL-portal" -o jsonpath='{.spec.template.spec.containers[?(@.name=="portal")].env[*].name}'; echo
kubectl -n "$NS" get pods,pvc,svc
```

- 有 `DSH_POSTGRES_URL`、`DSH_WORKSPACE_HOST_PATH`，同一命名空间运行 pg-server 和 PostgreSQL 17，且原 JuiceFS 挂载正常，走 A。定制外部数据库、多节点、containerd 或不同卷结构需要单独适配，不能套用这里的原地升级。
- 已找到 Helm 门户但没有 `DSH_POSTGRES_URL`，包括 `dsh-portal:file-v1`，走 B。
- 使用独立 `dsh-portal`、`dsh-nginx`、`dsh-u-*` Docker 容器，走 C。
- 如果同时存在多个门户，先根据当前业务入口的 Service、端口和容器挂载确认数据源。

## 2. 全离线构建

传入 `dsh-pg-fix-60e-linux-amd64.tar` 和同名 .sha256 文件。在两文件所在目录执行以下命令，后续命令均在本次新建的解包目录中同一个 Bash 会话执行。不要覆盖旧安装目录。备份目录需另选有足够空间的私有磁盘。

```bash
set -euo pipefail
umask 077
unset DSH_NAMESPACE DSH_RELEASE
sha256sum -c dsh-pg-fix-60e-linux-amd64.tar.sha256
KIT=$(mktemp -d /var/tmp/dsh-pg-fix.XXXXXXXX)
echo "$KIT"
tar -xf dsh-pg-fix-60e-linux-amd64.tar -C "$KIT"
cd "$KIT"
python3 -c 'import yaml'
/usr/local/bin/juicefs version
bash helm/offline/build.sh
```

构建脚本在缺少所需镜像时校验并加载 base-images，遇到同名不同 ID 的底包会停止。若新应用标签已另作他用，先在独立构建机完成构建并给新镜像指定唯一标签，使用 docker save/load 转运并相应修改下面的镜像配置。旧档案中的 pg-test-v3 和 chrome75-pg-test-v4 不是此次发布的成品。构建后检查两个新镜像，原应用要保留旧镜像供回退。

## A. 现有 Helm + PostgreSQL 17 原地更新

暂停外部入口和后台写入，等所有回合完成。先导出 /tmp 中仍需保留的文件。**保留旧用户 Pod 运行直到备份和主目录补存结束**，提前删除、重启或缩到零会丢掉容器层文件。不要运行 --migrate、--upgrade-from-docker 或卸载 release。

```bash
read -rp '备份目录的绝对路径（父目录已存在，末级须为新目录） ' BK
[[ "$BK" = /* ]]
bash helm/offline/backup-pg.sh "$NS" "$BK" "$REL"
(cd "$BK" && sha256sum -c SHA256SUMS)
cat "$BK/counts.txt"
cat "$BK/pg-server.yaml"
cat > fix.yaml <<'EOF'
portalImage: dsh-portal:pg-test-v4
userImage: dsh-web:chrome75-pg-test-v5
EOF
helm lint helm/dsh -f "$BK/site.yaml" -f fix.yaml
helm template "$REL" helm/dsh -n "$NS" -f "$BK/site.yaml" -f fix.yaml > "$BK/rendered.yaml"
```

备份脚本只读访问站点，导出原 Helm values、历史版本、相关 Secret、volume.env、角色、完整 dsh 数据库（含 JuiceFS）、workspaces 和检测到的未挂载主目录。目录含敏感数据，限制权限并异机留存。在独立库演练恢复。检查账号、会话、事件计数和每个活跃用户的工作区及旧主目录副本。若未找到对应 Pod，检查旧容器或快照。静止的数据库备份和文件副本才能用于同一时间点的恢复。

核对 site.yaml 和 rendered.yaml 的命名空间、主机、原路径、PVC、nodePort、publicOrigin、模型、slots 和 TLS。确认 pg-server 与 helm/pg-server/values.yaml 及原站配置相符，尤其是 maxConnections、secret、数据库镜像和节点。部署脚本也会更新 pg-server，定制过的数据库配置请先合并到 chart，不能用示例值替换。若原站通过 DSH_NAMESPACE 覆盖命名空间而备份脚本报错，应先核实原 values 和实际存储路径，禁止猜测后重试。

确认备份完整再执行下面这条命令。使用导出的原站配置，最后一份文件只覆盖两个应用镜像。不要直接使用默认的 helm/values-kxy.yaml。

```bash
DSH_NAMESPACE="$NS" DSH_RELEASE="$REL" bash helm/deploy.sh "$BK/site.yaml" fix.yaml
```

脚本会先对旧 Pod 未挂载的 /home/node 做补存。主目录冲突时暂停，离线比较两份数据，不能清空其中一份后强行重试。此更新不会自动找回已删除的旧容器内容。

## B. Helm 文件版迁移到新的 PostgreSQL 站点

先在新的空命名空间规划新端口，保留原站以便切回。用下列命令定位真实 PVC。即使名称中有 pg，也可能仍指向 files 目录。

```bash
kubectl -n "$NS" get deploy "$REL-portal" -o jsonpath='{.spec.template.spec.volumes[?(@.name=="data")].persistentVolumeClaim.claimName}'; echo
kubectl -n "$NS" get pvc -o wide
kubectl get pv -o wide
helm get values "$REL" -n "$NS" -a -o yaml > old-site.yaml
cp helm/values-kxy.yaml new-site.yaml
```

按 old-site.yaml 和实际环境编辑 new-site.yaml，确认新 namespace、空闲 nodePort、新 publicOrigin、TLS Secret 名、原模型和运行资源、节点、postgres.dataParent 及 slots。槽位数至少覆盖最高已用槽位。不要将旧 PVC 设为新站的 existingClaim。新库、新工作区均须为空。确认新地址与证书匹配。

停写并保留源 Pod，从实际挂载点制作快照。以下 SITE 应是含 gateway/users.json 的文件站根目录。检查每个工作台的 /var/lib/dsh、/workspace、/home/node 对应挂载，将独立工作区、未挂载主目录及仍需的临时文件补入快照。若有外置归档，也要单独备份并核对。合并前先对比已有文件，禁止覆盖冲突项。

```bash
read -rp '旧站文件根目录 ' SITE
test -f "$SITE/gateway/users.json"
read -rp '新快照的绝对路径（位于站点之外） ' SNAP
[[ "$SNAP" = /* ]]
mkdir -m 700 "$SNAP"
rsync -aH "$SITE/" "$SNAP/"
kubectl -n "$NS" get pods -l dsh-role=user -o custom-columns='POD:.metadata.name,CONTAINER:.status.containerStatuses[*].containerID'
# 对每个旧工作台检查挂载，CID 为去掉 docker:// 的完整 ID
# docker inspect --format '{{range .Mounts}}{{println .Source .Destination}}{{end}}' "$CID"
# OWNER 取 /var/lib/dsh 对应 subPath 中的账号 UUID，逐个核对
# test ! -e "$SNAP/users/$OWNER/user-home" && docker cp -a "$CID:/home/node" "$SNAP/users/$OWNER/user-home"
# 独立工作区须复制到 "$SNAP/users/$OWNER/workspace/"，保留原 UID/GID
python3 postgres/check-snapshot.py "$SNAP"
```

快照检查只能确认目录结构，请人工核对技能、附件和项目文件清单。完成后创建新命名空间和证书，再导入一次。

```bash
read -rp 'new-site.yaml 中的新命名空间 ' NEW
read -rp '新站 tlsSecret 名 ' TLS
kubectl create namespace "$NEW"
kubectl -n "$NEW" create secret tls "$TLS" --cert=server.crt --key=server.key
helm lint helm/dsh -f new-site.yaml
DSH_NAMESPACE="$NEW" bash helm/deploy.sh --migrate "$SNAP" new-site.yaml
NS="$NEW"
```

## C. 原版 Docker / Compose

在旧 Docker 站所在节点先准备 Kubernetes 和上面的所有依赖。复制 helm/values-kxy.yaml 为 new-site.yaml，按 B 配置独立空目标、证书、空闲端口和槽位。先备份旧数据、外置归档、容器层与部署配置，并验证能由旧包重建。自动迁移流程会停旧容器，成功后移除已识别的旧容器，保留旧数据、镜像、卷和快照。如需保留旧容器，按 B 手工做快照并迁往新站。

```bash
bash helm/deploy.sh --upgrade-from-docker new-site.yaml
```

中断后按 helm/README.md 中的迁移说明检查状态，使用同一配置续跑，不能重复创建站点。验收时 NS 使用 new-site.yaml 的命名空间。

## 3. 验收与回退

```bash
helm list -n "$NS"
kubectl -n "$NS" get pods,svc -o wide
systemctl is-active "$NS-volume"
DB=$(docker ps -q --filter "label=io.kubernetes.pod.namespace=$NS" --filter label=io.kubernetes.container.name=postgres)
docker exec "$DB" psql -X -U postgres -d dsh -Atc 'select (select count(*) from dsh.accounts), (select count(*) from dsh.chat_sessions), (select count(*) from dsh.chat_events)'
```

先比对账号、会话和事件数，再从客户端访问站点的 /_dsh/health 和 /login。测试旧对话技能列表、附件和项目文件，使用测试账号上传技能，让 AI 在 /workspace 项目中生成文件，重启该账号工作台后验证 SHA-256。确认旧站停写后再切换入口。项目文件和工作区里的技能仍需单独备份，/tmp 会随 Pod 删除。

原地升级遇到问题先继续停写并保留现场。A 路径仅在确认数据库和挂载向后兼容时，按备份中应用的历史修订号执行 `helm rollback "$REL" 原修订号 -n "$NS" --wait`。它只回退应用，不能恢复数据库、工作区、Secret、旧容器层和 pg-server 设置；数据异常时先在隔离环境恢复同一时点的完整备份。B 路径可在新站未开放写入时切回旧入口。C 路径按旧配置重建容器。如果新站已有写入，先备份并核对增量再切回。
