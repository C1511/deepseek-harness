# Helm 部署

已有 PostgreSQL 内网站点从 `60e47e90ed` 基线更新时，请按[内网运维与开发交接手册](offline/OPERATIONS.md)使用单文件脚本。手册包含预检、备份、验收、回退和开发打包流程。该脚本只读取现场配置，完成后无需再执行下方安装命令。

PostgreSQL 示例配置使用端口 31876。升级前阅读 [文件与技能持久化修复](../postgres/README.md#文件与技能持久化修复)，确认挂载位置和备份范围。增量源码包需要先构建新镜像。

首次升级已有 PostgreSQL 站点时，暂停业务写入并留住旧用户 Pod，在原节点通过 `bash helm/deploy.sh` 备份旧容器的 `/home/node` 并升级。脚本发现节点、工作区、卷或主目录冲突时会中止。旧文件站请迁入新的空命名空间。工作区使用单节点 hostPath，迁移节点时必须同步复制。仅恢复数据库会漏掉项目文件和门户上传到工作区的技能。

一个门户 Pod 运行账号管理和 HTTPS 反向代理。每个槽位有独立的 ClusterIP Service，首次启动账号时门户才创建对应的 Deployment。停止账号将副本数设为零。用户容器仅挂载自己的 home、工作区、启动凭据交接文件和只读共享资源。管理接口只在门户 Pod 的回环地址监听。

## 安装和更新

在目标 Linux 节点上以 root 身份使用可管理集群的 kubeconfig。从 `multi-user` 或解开的部署包根目录执行以下命令，默认读取脚本旁的 `helm/values-kxy.yaml`。在 kxy 节点上已准备好镜像、TLS Secret 和挂载工具。

```sh
# 空站首次安装，或更新已有站点
./helm/deploy.sh

# 在旧 Docker 站所在的节点就地迁移并切换为 Helm
./helm/deploy.sh --upgrade-from-docker

# 从旧平台首次迁移到一个新的 PostgreSQL 站点
./helm/deploy.sh --migrate /path/to/legacy-snapshot
```

`namespace` 是站点配置的第一项。当前值为 `dsh-pg-test`，入口是 `https://192.168.10.4:31876/login`。改为新命名空间会创建独立的数据库、工作区和门户。若两个站点同时运行，请为新站选空闲的 `nodePort`，同步修改 `publicOrigin` 的端口。在新命名空间预置与该地址匹配的证书，例如在配置中使用 `namespace: my-dsh` 时执行：

```sh
kubectl create namespace my-dsh
kubectl -n my-dsh create secret tls dsh-web-tls --cert=server.crt --key=server.key
```

可以复制站点配置，通过 `./helm/deploy.sh helm/values-site.yaml` 使用副本。`DSH_NAMESPACE` 可显式覆盖文件中的命名空间，`DSH_RELEASE` 和 `DSH_DEPLOY_TIMEOUT` 可覆盖应用发行名称和等待时长。原文件存储站的配置为 `helm/values-kxy-legacy.yaml`，对应端口 31875。

新节点需要 Kubernetes、Helm 3、kubectl、集群 DNS、支持 NetworkPolicy 的 CNI、Docker 运行时，以及 PostgreSQL 站点使用的 JuiceFS、FUSE、systemd、Python 3/PyYAML、openssl 和 rsync。将应用及基础镜像加载到节点，或配置可访问的仓库。镜像构建与旧平台快照的准备步骤见 [PostgreSQL 部署说明](../postgres/README.md)。

发布新版本时，先提供新镜像，再修改站点文件中的 `portalImage` 或 `userImage`，重新运行部署脚本。门户会更新存量工作台 Deployment 并保留各账号的副本数。运行中的工作台在容器重建期间会短暂断开。

## 内网离线安装

### 从旧 Docker 站升级

在旧站宿主机解开新版包，检查 `helm/values-kxy.yaml` 中的新站入口、命名空间、节点名和模型配置，然后运行 `./helm/deploy.sh --upgrade-from-docker`。首次切换需要独立且空的目标站点。新站使用配置中的 `publicOrigin` 和 `nodePort`，如果原域名通过外部代理接入，请将该代理的上游切向新端口。

脚本读取旧 `dsh-portal` 的环境及 Docker 挂载定位数据目录，核对 Nginx 配置挂载、账号槽位和工作台的 home/workspace 挂载。已停止的容器也能识别。门户已移除时，会尝试通过残留容器的挂载或默认 `/local_data/dsh` 查找；若只剩自定义路径的数据，可设置 `DSH_DATA_ROOT` 和 `DSH_BACKUP_DIR`。目标命名空间缺少 TLS Secret 时，脚本从旧站的 `nginx/tls/server.crt` 和 `server.key` 创建。

数据库和镜像就绪后进入停写窗口：停止已识别的旧容器，将站点及旧备份目录中的 `deleted/` 归档复制到私有快照，校验后导入，部署新门户并恢复原先在运行的启用账号。新站 HTTPS 健康检查和工作台启动成功后，按记录的容器 ID 清理旧容器。原数据、原备份、镜像和 Docker 卷保留。快照与进度记录位于 `<postgres.dataParent>/<namespace>/docker-upgrade/`。

快照阶段失败会尝试恢复原先运行的容器。完成快照后如遇中断，保留旧容器并维持停写，修复错误后用相同的站点配置重跑原命令。数据库导入凭据随事务提交，重试可以跳过已完成的导入。迁移完成后的常规更新可直接运行 `./helm/deploy.sh`。

### 安装离线包

`dsh-kxy-linux-amd64-offline.tar` 包含部署文件、PostgreSQL JS 驱动和压缩的 Docker 镜像。适用于已装好上述依赖、Kubernetes 使用 Docker 镜像存储的单节点 Linux/amd64 集群。首次安装时先准备好目标命名空间的 TLS Secret。以下命令在节点上以 root 执行：

```sh
sha256sum -c dsh-kxy-linux-amd64-offline.tar.sha256
mkdir -p dsh-offline
tar -xf dsh-kxy-linux-amd64-offline.tar -C dsh-offline
cd dsh-offline
./helm/deploy.sh
```

脚本检查 `images/tags.tsv` 中的镜像 ID，缺少镜像或 ID 不一致时先校验并加载 `images/images.tar.gz`。当前站点的 `pullPolicy: Never` 同时用于门户、Nginx、工作台和 PostgreSQL。工作台和门户的成品与重建所用的基础镜像均在包内，交付的 PostgreSQL 版本可以在完全离线时重建。查看镜像清单用 `cat images/tags.tsv`。

在发布机上为新版导出镜像时，可执行以下命令，其中最后两个参数为 kxy 集群的 Pod 沙箱镜像与旧 Docker 站点使用的 Nginx。将新生成的 `images/` 与匹配版本的 `helm/`、`postgres/`、构建上下文和 `driver/` 一起交付。

```sh
./helm/export-images.sh ./images helm/values-kxy.yaml sealos.hub:5000/pause:3.9 nginx:1.30.8
```

首次部署会在 `namespace` 指定的命名空间安装 `pg-server`，创建数据库、角色及连接 Secret，并将 Secret 引用注入门户。后续部署复用该站点的数据库。原 Docker/Compose 站点可与 Helm 站并行运行，需分配不同入口端口、数据目录。原 Docker 更新包的 `scripts/update.sh` 会进入旧站的镜像重建流程。

## 数据和账号

`slots: 50` 分配 1 到 50 号账号槽位，每个账号占一个，停止工作台后仍占用。Chart 按槽位预建 Service，工作台 Pod 按需启动。可调大后重新部署，迁移时应覆盖旧账号已用的最大槽位号。

`storage.size: 100Gi` 是 PV/PVC 的声明容量。当前单节点 hostPath 使用宿主机磁盘，Kubernetes 不会在写到 100Gi 时限写。保留这个值即可使用所在文件系统的可用空间。外部存储驱动的配额策略由相应存储系统决定。

PostgreSQL 模式下，账号、聊天和审计存入关系表，附件等文件通过 JuiceFS 存入同一数据库。工作区位于 `<postgres.dataParent>/<namespace>/workspaces`。备份应同时覆盖数据库、角色、站点凭据和工作区。旧文件存储站仍使用 `storage.localPath`。

可将模型网关密钥存入卷内的 `secrets/vllm.key`，设为 UID 1000 可读、权限 0400。首次启动实例时门户会将其只读挂载给该账号。使用不校验密钥的内网网关时，可在文件中设置普通占位值以满足客户端的凭据字段。

```sh
kubectl -n dsh-pg-test exec deploy/dsh-portal -c portal -- node scripts/userctl.mjs add adminuser --role admin
kubectl -n dsh-pg-test exec deploy/dsh-portal -c portal -- node scripts/userctl.mjs list
```

在本次测试节点 `192.168.10.4` 上，API Server 访问 kubelet 的日志及 exec 接口返回 Unauthorized。可通过 SSH 登录该节点，在门户容器内使用同一个账号管理工具。

```sh
PORTAL=$(sudo docker ps -q --filter label=io.kubernetes.pod.namespace=dsh-pg-test --filter label=io.kubernetes.container.name=portal)
sudo docker exec "$PORTAL" node scripts/userctl.mjs list
```

## 并发验收

在独立测试命名空间预留 50 个空闲账号槽位。每个实例的 2Gi 是调度请求，6Gi 是容器硬上限。50 个用户实例合计请求 100Gi 内存和 25 核 CPU。所有实例同时用到内存上限时需 300Gi，节点还需容纳门户、系统组件和其他服务。

```sh
kubectl -n dsh-pg-test exec deploy/dsh-portal -c portal -- node test/kubernetes-load.mjs
```

压测会创建随机命名的账号，通过门户同时启动真实实例，逐实例换取凭据并验证首页，再执行 60 轮 50 路已认证的会话列表 RPC。脚本校验每次响应的请求 ID 和业务结果，输出冷启动与 RPC 的 P50、P95 和最大耗时，完成后清理该轮临时账号。`COUNT` 和 `ROUNDS` 可在门户容器内设置。模型推理吞吐量需要独立测量。
