# DSH 内网 PostgreSQL 站点增量更新

基线为 `60e47e90ed2360bf10b0097dac5bda8048e15387` 对应的 Helm PostgreSQL 离线发布版。整合技能上传与旧 profile 兼容、工作台主目录持久化、文件预览和工作台入口 CSRF 修复。无需另装热补丁。本包只更新现有应用，不创建站点、不更新 pg-server、不重导历史数据。

## 执行

将压缩包和同名 .sha256 文件放在原数据节点的一个新目录。使用能访问目标集群的 root 环境。把下方路径换成内网实际文件。也可直接在已有 `values-import.yml` 的目录内运行解压后的脚本并省略路径。

```bash
sha256sum -c dsh-update-60e47e90ed.tar.gz.sha256 &&
tar -xzf dsh-update-60e47e90ed.tar.gz &&
sudo bash dsh-update-60e47e90ed/update.sh --check /path/to/values-import.yml
```

确认预检输出的集群、命名空间、应用和站点目录。安排维护窗口，暂停入口写入并等待所有模型任务结束。提前导出仍需保留的 /tmp 文件。**保留旧用户 Pod 运行**，提前删除、重启或缩容会丢失可补存的主目录。确认备份空间足够容纳数据库、工作区和旧容器主目录后执行一次。

```bash
sudo bash dsh-update-60e47e90ed/update.sh /path/to/values-import.yml
```

默认备份在 `<postgres.dataParent>/.dsh-backups/<namespace>/<时间及随机串>/backup`。可追加 `--backup-dir /mnt/private-backups` 指定其他受保护的父目录。备份含数据库、密钥和用户文件，限管理员访问。请另存一份到独立介质。

## 适用条件和行为

- 已有单节点 Linux amd64、Kubernetes 与本机 Docker 共享镜像库、Helm 3、kubectl、Python 3.9+ 和 PyYAML、rsync、系统标准工具、PG 17 和原 JuiceFS 挂载。文件版、独立 Docker、外部数据库或 containerd 部署需另行适配。
- 从原离线包保留的 `dsh-portal:k8s-v5`、`dsh-web:chrome75-layout-v7-k8s` 离线构建，也可使用与原包 ID 一致的 PG v3 门户和 PG v4 工作台镜像。若预检提示缺镜像，请从原离线包补齐。保留原站镜像供回退。无需连接外网、npm 或镜像仓库。
- 配置需明确给出 namespace、postgres.dataParent、nodeSelector.kubernetes.io/hostname。脚本从该命名空间唯一门户识别 release。优先使用指定路径，省略时在执行目录、包目录、包内 helm 和包的父目录查找唯一的 values-import.yml。不会修改原文件。以当前 Helm 值为基础，叠加内网配置，最后覆盖两个应用镜像。
- 预检会列出变更字段。允许增加 slots、调整模型、工作台 CPU 和内存、HTTPS 入口与 NodePort、TLS Secret、Nginx 镜像及离线拉取策略。确认集群配额、入口可达性、证书和本地镜像。扩容只新增槽位 Service，验收后再启用新槽位。缩容、节点和存储迁移、PostgreSQL 配置或自定义 Nginx 等变更需单独处理。
- 先备份并核验数据库、工作区，再补存未挂载的 /home/node。有冲突时保留两份并停止。应用更新会短暂中断门户及工作台。成功后核对账号、会话、事件数量，检查工作台状态。后续如手动执行 Helm 部署，请使用本包的 helm/dsh 并将备份下 images.yaml 作为最后一个 -f，防止切回旧镜像。
- 恢复入口前，强制刷新浏览器，用原账号验证旧对话、技能和已有文件，测试新建文件、预览以及此前报 403 的操作。容器中已经消失且没有备份的文件无法恢复。/tmp 仍为临时目录。

## 失败处理

预检、构建、备份或补存失败时不会执行 Helm 更新。修正原因后可重跑，已部署相同版本会跳过更新并重新验收。Helm 使用 --atomic，升级阶段失败会尝试回滚。

看到“Helm 已部署，验收未通过”表示部署已经生效，独立验收未完成或发现异常，脚本返回非零退出码且不会自动回滚。门户健康检查使用节点本地 Docker 在就绪的门户容器内访问 /_dsh/health。保留现场，继续停写并核对脚本显示的 helm history、Pod 事件与备份。需回退时使用升级前输出的 helm rollback 命令，确认工作台镜像、挂载和健康状态后再恢复访问。Helm 回退仅涉及应用资源，不能还原数据库、工作区及用户目录。不要在活跃 JuiceFS 上直接覆盖数据库。
