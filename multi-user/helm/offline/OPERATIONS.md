# DSH 内网运维与开发交接手册

适用于基线 `60e47e90ed2360bf10b0097dac5bda8048e15387` 对应的 **已有 Helm + PostgreSQL 站点**。本次更新涵盖 Skills 与旧对话兼容、主目录持久化、文件预览和 CSRF 修复。只升级应用 release，不执行首次部署、数据库初始化、数据导入或 pg-server 升级。

## 1. 值班人员快速操作

发布人交付以下文件。原始 `values-import.yml` 留在内网，不随版本分发。

| 文件 | 用途 |
| --- | --- |
| `dsh-update-60e47e90ed.sh` | 一键更新脚本，内含应用增量、Helm Chart 和 PostgreSQL 驱动 |
| `dsh-update-60e47e90ed.sh.sha256` | 外层脚本校验值，与发布记录比对 |
| `OPERATIONS.md` | 本手册 |
| `verify-events.py` 和 `verify-events.py.sha256` | 独立只读核对工具与校验值，也适用于已解压的旧增量包 |

在**原数据节点**进入脚本目录。下文假设配置也在这里。若配置在其他位置，将每条命令中的 `./values-import.yml` 替换为实际绝对路径。先校验来源和完整性，再执行脚本。

```bash
sha256sum -c dsh-update-60e47e90ed.sh.sha256 &&
bash ./dsh-update-60e47e90ed.sh --version &&
sudo bash ./dsh-update-60e47e90ed.sh --check ./values-import.yml
```

校验应显示 `OK`。将预检输出的集群、命名空间、应用、修订号、节点、目录和版本与变更单核对。若显示已部署，脚本只重新验收。检查第 2 节的容量和备份条件，确认维护窗口已开始再更新。

**暂停新请求和后台写入，等待模型任务结束。将仍有用的 /tmp 文件移到项目目录。保留旧工作台 Pod 运行，切勿提前删除、重启或缩容。** 脚本需要读取尚未挂载的旧主目录。更新期间门户和工作台会短暂中断。

```bash
sudo bash ./dsh-update-60e47e90ed.sh ./values-import.yml
```

如果脚本和配置同目录，可直接执行 `sudo bash ./dsh-update-60e47e90ed.sh`。脚本检查当前目录和脚本目录，两处有不同配置时要求显式传入路径。无需手动解压、构建、导入或执行其他部署脚本。**记录脚本输出的备份目录和回滚命令**。完成第 4 节验收后恢复入口。

## 2. 升级前确认

- 节点为 Linux amd64，单节点 Kubernetes 使用本机 Docker 镜像库。应用和 `pg-server` 均为已部署的 Helm release，原 PostgreSQL 17、JuiceFS、工作区和 TLS Secret 正常。文件版、外部数据库、containerd 和多节点迁移需另行制定方案。
- 使用有目标集群权限的 sudo 环境。需要 Bash、GNU coreutils、tar、gzip、Helm 3、kubectl、Docker、Python 3.9+、PyYAML、rsync 和 mountpoint。脚本不联网安装依赖。
- 保留当前门户、工作台和 Nginx 镜像供回退。构建优先复用 `dsh-portal:k8s-v5` 与 `dsh-web:chrome75-layout-v7-k8s`，也支持与原包 ID 匹配的 PG v3 门户和 PG v4 工作台。镜像缺失时从可信原离线包补齐，不能只给其他镜像改标签。
- 正式配置参照仓库的 `multi-user/helm/values-kxy.yaml`。文件中需明确给出 `namespace`、`postgres.dataParent` 和 `nodeSelector.kubernetes.io/hostname`。核对 `nodePort`、`publicOrigin`、`tlsSecret`、模型、资源、`postgres.portalSecret` 和 Cookie 前缀。配置合并顺序为当前 Helm 完整值、内网文件、脚本生成的镜像覆盖。脚本不会修改内网文件。
- 预检不能判断用户是否已停写，也不能保证磁盘空间充足。按数据库大小、独立工作区、未挂载主目录及 Docker 构建空间预留容量。默认备份父目录为 `<postgres.dataParent>/.dsh-backups/<namespace>`。如需独立磁盘，预检和更新都追加同一参数，例如 `--backup-dir /mnt/private-backups`。每次更新会创建新的私有子目录，禁止放在站点目录内。

### 随增量包调整站点配置

先用 `--check` 核对站点和变更字段。即使应用版本相同，配置改变也会执行备份和 Helm 更新。仅在应用与配置都已部署时跳过更新。

| 配置 | 升级前核对 |
|---|---|
| `slots` | 只允许保持或增加。从 1 调至 50 会新增 49 个 Service，不会创建账号或预启动 49 个工作台。同名 Service 已存在时停止。确认集群有足够的 Service IP 和配额 |
| `model` | 使用 HTTP(S) 接口和逗号分隔的模型名。默认模型应在列表内。上下文长度和最大输出使用非负整数，0 表示未指定。另行确认接口可达、凭据有效 |
| `userResources.requests/limits` | CPU 用核数或 m，内存用字节、Mi、Gi 等。请求不得大于上限。确认节点可容纳升级后运行的工作台 |
| `nodePort`、`publicOrigin` | 使用集群允许且空闲的端口。直连时同步修改 HTTPS 入口的端口。预检需能列出全集群 Service。使用代理时核对上游、证书和防火墙，升级后验证登录 |
| `tlsSecret`、`nginxImage`、`pullPolicy` | 先在目标命名空间准备 TLS Secret，在节点导入兼容的 Nginx 镜像。保留原证书及镜像供回退。拉取策略限 Never、IfNotPresent |

`portalImage` 和 `userImage` 由包内版本覆盖。命名空间选择已有站点。修改节点、集群域名、存储、PostgreSQL 或 Cookie 配置需单独处理。升级成功后再开放新增槽位，避免回退时新账号失去对应 Service。

可在数据节点运行以下只读检查。用预检结果填写变量，后续命令沿用同一 Bash 会话。

```bash
read -rp '命名空间 ' NS
read -rp '应用 release ' REL
read -rp '站点目录（含命名空间） ' ROOT
sudo kubectl config current-context
sudo helm history "$REL" -n "$NS"
sudo helm status pg-server -n "$NS" | grep '^STATUS'
sudo kubectl -n "$NS" get deploy,pods,pvc,svc
sudo mountpoint "$ROOT/pgdata-mount"
sudo df -h "$ROOT" "$ROOT/workspaces" /tmp
sudo docker system df
```

## 3. 数据位置和备份边界

`ROOT` 为 `<postgres.dataParent>/<namespace>`。JuiceFS 文件根目录为 `$ROOT/pgdata-mount/site`。排查时用账号 UUID 对应文件，槽位号可能被重新分配。

| 数据 | 实际位置 | 核查要点 |
| --- | --- | --- |
| 账号、会话、事件 | PostgreSQL 的 `dsh.accounts`、`dsh.chat_sessions`、`dsh.chat_events` | 记录数保存在 `counts.txt`，顺序为账号、会话、事件 |
| 配置、附件、个人技能 | JuiceFS 的 `users/<UUID>/home`，挂载到 `/var/lib/dsh` | 旧 profile 及文件插件配置 |
| 用户主目录 | JuiceFS 的 `users/<UUID>/user-home`，挂载到 `/home/node` | 包含 `.agents/skills` 和 `.dsh/skills` |
| 共享技能 | JuiceFS 的 `platform/shared/skills` | 工作台只读挂载到 `/opt/dsh/shared/skills` |
| 项目、生成文件、门户上传的技能 | 节点 `$ROOT/workspaces/<UUID>/workspace`，挂载到 `/workspace` | 项目相对路径和 `.dsh/skills`，必须独立备份 |
| 临时文件 | Pod 的 `/tmp` | 重建后清空，不在备份范围 |

旧对话保留文件路径。能加载会话并不保证该路径的文件仍然存在。JuiceFS 的元数据与对象保存在本部署的 PostgreSQL 中。**仅恢复数据库会漏掉节点工作区**。已随旧容器销毁且无备份的文件无法自动找回。

脚本先离线构建并检查驱动，然后备份，再将仍可读取的旧 `/home/node` 补存到 JuiceFS。备份包含 `dsh.dump`、`roles.sql`、工作区、已发现的未挂载主目录归档、Helm 值和历史、Secret、`volume.env` 等。备份完成后另存新镜像配置 `images.yaml`。目录含敏感信息，限管理员访问，并按内网备份策略保存独立副本。

备份内的 `SHA256SUMS` 只覆盖数据库转储、角色、卷环境、Secret 和原站点值。脚本另用 rsync 校验工作区。数据库转储可读性检查不能代替隔离恢复演练。

## 4. 验收与交接

1. 脚本退出码为 0。确认门户健康、工作台镜像和挂载正确、原副本数保留，账号、会话和事件数与升级前一致。发生差异时先保持停写。
2. 对照备份记录核验资源。已停止的工作台允许副本为 0。已部署相同版本时使用上次备份目录。

```bash
read -rp '脚本输出的 backup 目录 ' BK
sudo sh -c 'cd "$1" && sha256sum -c SHA256SUMS && cat counts.txt' sh "$BK"
sudo helm history "$REL" -n "$NS"
sudo kubectl -n "$NS" get deploy -l "app.kubernetes.io/instance=$REL" \
  -o 'custom-columns=NAME:.metadata.name,READY:.status.readyReplicas,WANTED:.spec.replicas,IMAGE:.spec.template.spec.containers[*].image'
sudo kubectl -n "$NS" get pods,pvc
```

3. 在受控入口使用验收账号强制刷新浏览器。打开旧对话、调用既有技能、查看旧附件，复测曾出现 403 的知识库操作。再上传测试技能，新建对话生成项目文件，验证预览和下载。此时开始产生新的事件，勿再以升级前的数量为准。
4. 在演练环境重建测试账号工作台后，核对技能仍可用、下载文件 SHA-256 一致，另一账号无法访问。生产环境避免为测试重启其他用户的 Pod。
5. 验收通过后恢复入口，记录实际版本、Helm 修订号、受控备份位置和验收结果。后续手工部署时核对 `images.yaml`，避免旧配置将镜像切回。不要将原部署脚本与本次增量脚本连续执行。

## 5. 故障定位与回滚

| 现象 | 处理 |
| --- | --- |
| 找不到站点、PV 或挂载不匹配 | 核对 sudo 下的集群、命名空间、原数据节点及 JuiceFS。先恢复原挂载，禁止用空目录代替 |
| 检出配置漂移或自定义 Nginx | 对比实际 ConfigMap、原 Helm 清单和内网值。由维护者合并定制后重新发包，保留差异检查 |
| 镜像缺失或驱动加载失败 | 比对原发布包镜像 ID、构建日志和容器运行身份。工作台 UID 1000 必须能读 PostgreSQL 驱动 |
| 备份失败或两份主目录冲突 | 不替换旧 Pod。核对空间、权限、工作区写入和两份文件，保存副本并人工合并后重试 |
| 旧对话看不到技能或文件 | 查原项目工作目录、UUID、工作区与主目录挂载，再核对 profile 搜索路径及文件插件 |
| 工作台请求返回 403 | 强制刷新，核对入口域名、协议、Cookie 前缀及入口 HTML 中的 `dsh-portal-csrf-cookie`。不要关闭 CSRF 校验 |
| Helm 升级未成功返回 | 保持停写，用 `helm history` 核对是否回退和当前修订号 |
| Helm 已部署，验收未通过 | 部署已经生效，独立验收不会触发回滚。保持停写，按具体报错核对门户、工作台和备份，再决定是否回退 |
| 旧包在门户就绪后提示 `unable to upgrade connection: Unauthorized` | `kubectl exec` 建立容器连接时鉴权失败。核对 kubelet 日志和 API Server 客户端证书信任链。新版从就绪 Pod 取得门户容器 ID，通过节点本地 Docker 检查同一个健康接口 |

```bash
sudo helm history "$REL" -n "$NS"
sudo kubectl -n "$NS" get events --sort-by=.lastTimestamp | tail -30
sudo kubectl -n "$NS" logs "deployment/$REL-portal" -c portal --tail=100
sudo kubectl -n "$NS" logs "deployment/$REL-portal" -c nginx --tail=60
```

仅在受控终端查看日志，分享前移除身份信息、令牌和业务数据。应用升级采用 `--atomic --wait --timeout 10m`。Helm 阶段失败会尝试自动回退，独立验收失败不会触发自动回退。先看历史，若已回退成功，无需重复执行。

### 滚动更新完成后事件数增加

保持停写，保留现场和本次备份。先确认最新修订是本次升级且状态为 `deployed`。核对第 4 节的工作台、镜像和挂载。用**本次升级打印的原始 backup 路径**填写 `BK`。切勿删除新增事件、修改 `counts.txt` 或用重新执行时的计数代替原始基线。

```bash
sha256sum -c verify-events.py.sha256 &&
sudo python3 -IBu ./verify-events.py --namespace "$NS" "$BK"
```

工具检查备份校验值，通过 `pg_restore -f -` 读取转储，通过一次只读 `pg_dump` 读取现库三张表。不会将转储 SQL 发给数据库。每次复查都会重新读取数据，需预留磁盘读取带宽及内存。核对范围不含工作区、技能或其他表。

- 退出码 0 表示三张表与备份一致。如果之前曾看到更多事件，仍需查明为何减少。
- 退出码 2 表示原账号、会话头及历史事件保持一致，且出现连续追加。保持停写，间隔一分钟重复检查，核对新增数量和摘要。用工作台任务记录、维护窗口及入口日志确认来源。恢复中断的会话可能补写 `tool/result`、`step/end`、`turn/end (interrupted)`，这些类型本身不能证明写入来源。
- 其他错误、摘要变化、持续写入、来源不明或发现原记录变化时，保持停写，保留原备份，转入隔离排查。不要覆盖现库。

确认追加符合预期并记录人工复核结论后，使用**原版本**脚本加 `--check`。应看到“该版本已部署”和“已核对”。仅显示“预检通过”意味着尚未完成验收。该检查只比较本次检查期间的计数。完成第 4 节业务验证再恢复访问。

### 应用回退

确认需要手工回退时，优先使用脚本升级前输出的命令。目标为**本次升级前记录的健康修订号**，不要直接用当前修订号减一。

```bash
read -rp '升级前健康修订号 ' REV
sudo helm rollback "$REL" "$REV" -n "$NS" --wait --timeout 10m
sudo kubectl -n "$NS" rollout status "deployment/$REL-portal" --timeout=10m
```

回退后重复第 4 节核查，特别确认门户动态管理的工作台镜像和目录。Helm 回退不恢复数据库、文件或用户配置。怀疑数据损坏时保留现场和新增数据，在隔离环境恢复同一备份批次的数据库、JuiceFS 与工作区，验证后再安排切换。禁止对挂载中的生产库直接覆盖恢复。

## 6. 开发协作与下一次发版

### 分工及代码入口

以下路径均相对仓库的 `multi-user/`。每次变更指定一名发布负责人，避免多人同时操作同一命名空间。

| 角色 | 主要入口 | 交付和复核 |
| --- | --- | --- |
| 门户与工作台开发 | `portal/src/{main,platform,profile,scheduler}.mjs`、`portal/src/drivers/kubernetes.mjs`、`portal/assets/profile-base.yml` | 旧配置迁移、资源搜索路径、目录隔离、重建后可用性 |
| 存储开发 | `portal/src/postgres.mjs`、`postgres/session.mjs`、`helm/preserve-homes.py` | 会话读写、账号隔离、挂载和旧主目录补存。涉及表结构时另交迁移和恢复方案 |
| 部署维护 | `helm/dsh/templates/`、`postgres/Dockerfile.*`、`helm/offline/` | Chart 差异、备份边界、构建依赖、脚本和故障演练 |
| 发布及验收 | 本手册第 1 至 5 节 | 固定源码提交、复核摘要、维护窗口、验收结果和回退决定 |

### 一键生成增量包

1. 构建机准备 Git、Python 3.9+ 和包含 `dec6e7bdf7` 的完整仓库。首次使用时将上次可信的 `dsh-update-60e47e90ed.sh` 放在仓库根目录的 `.dsh-build/`。已有原始驱动包或本机已有 `release/dsh-*/` 交付目录时可直接复用。内网配置、备份和凭据请留在部署机。
2. 拉取并检查同事的改动。脚本读取当前工作树，包含已跟踪文件尚未提交的修改和删除。新文件先用 `git add 文件路径` 纳入版本管理。发布范围内有未跟踪文件时会提示并停止。
3. 在仓库根目录运行 `bash ./make-update.sh`，也可以在 Windows 双击 **make-update.cmd**。两个入口都支持 `--source` 和 `--dest`，相对路径以仓库根目录为准。打包机不会连接集群或执行部署。
4. 打开输出的 `release/dsh-<应用版本>-<交付摘要>/`。用 `release.json` 核对提交、工作树状态、与基线的文件差异、工作台产物数量和脚本摘要。重复生成相同交付物会复用该目录。按第 1 节交付并预检，手工解压版 `.tar.gz` 和单文件脚本任选一种执行。

增量包基于固定的离线基础镜像，包含自首版 PostgreSQL 发布以来的累计应用更新。门户代码目录会整目录替换，未变的登录视频等资源沿用基础镜像。仅门户变化时无需编译工作台。

工作台的 `src/apps/web`、`src/apps/cli`、`src/packages`、`src/vendor` 或构建代码变化时，构建机还需要 Node.js 24.9+、pnpm 11.28.5 和本地依赖缓存或可用的依赖源。脚本在临时目录按锁文件安装并串行构建 gov 版。仅 Web 变化时附带 Web 静态产物。公共模块可能被其他包内联，因此模块变化时一起交付编译后的运行库和 Web 产物。内网服务器仍使用离线 Docker 构建。安装或编译失败时不发布新包。

工作台的 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml` 或 `src/patches/` 变化时会触发重建。修改依赖后请同步更新锁文件，构建机仍使用 `pnpm install --frozen-lockfile`。

每次更新都从固定镜像构建。脚本对比 `dec6e7bdf7` 和当前 pnpm 锁文件，只附带新增或升级的工作台生产依赖及所需的传递依赖。已有版本通过镜像内的链接复用，开发依赖和已编入前端的开发库不另行复制。即使与上一次交付相同，只要基础镜像缺少该包，本次仍会携带。查看 `release.json` 的 `runtime_dependency_files` 可核对额外依赖文件数，零表示无额外依赖文件。固定 PostgreSQL 驱动单独校验，不计入该数。

门户增加运行时依赖时构建机还需要 npm。建议一并提交 `multi-user/portal/package-lock.json`，有锁文件时使用 `npm ci`，否则按清单安装生产依赖。构建机按 Linux x64 glibc 收集运行时包，禁用安装脚本。需要安装脚本编译或下载二进制文件的模块需另行适配。现场构建镜像无需访问 npm。

此流程仅面向第 2 节的部署环境。原生代码、部署脚本或数据库结构变化时需要单独适配。桌面端、独立 Docker 部署和数据库迁移不在此包范围内。

### Chromium 浏览器和人工接管

含浏览器的版本在构建机还需要 `.dsh-build/chromium-bookworm-amd64/` 中固定清单包含的 Debian 包。本次使用 Debian 12 amd64 的 Chromium 156.0.8078.149。固定清单 `.dsh-build/chromium-bookworm-amd64.SHA256SUMS` 随仓库分发，软件包不进 Git：目录缺少清单内的包时，打包脚本在固定基础镜像 `dsh-web:chrome75-layout-v7-k8s` 中用 apt 按名称和版本下载。首次打包因此要求构建机装有 Docker 和该镜像、能访问 Debian 12 软件源，并以 root 或 sudo 运行；软件包下载完成后以仓库所属用户打包即可。

清单必须同时包含 `fontconfig`、`fonts-noto-cjk`、`fonts-dejavu-core` 和 `fonts-liberation`，缺字体的镜像会在打包时直接失败。打包脚本核对固定清单摘要和各包内容，仅接受已适配的两个部署文件，额外部署改动仍会中止打包。Debian 软件源只保留各包的当前版本，固定版本下架后无法再下载，此时从同版交付目录的 `dsh-update-60e47e90ed.tar.gz` 提取 `chromium/` 下的包放入该目录，或重新选择 Chromium 版本：在固定基础镜像上重新解析并下载依赖、审核清单、更新摘要并重新完成断网镜像测试。

Linux x86_64 构建机可将匹配的 Node.js（含开发头文件）和 pnpm 放在 `.dsh-build/toolchain-linux-amd64/bin/`，入口优先使用这两个工具。请以仓库所属用户运行打包。部署机无需另行安装浏览器，更新包随工作台镜像安装 Chromium，构建时 Docker 禁止联网。

升级后用测试账号打开“远程浏览器”，确认页面可以加载、中文正常渲染、人工接管期间智能体暂停操作、交还后可以继续。创建、切换和关闭活动标签，并刷新工作台，确认侧栏始终跟随活动标签且不会黑屏。让智能体截图，确认工具结果包含工作区 PNG 的绝对路径且文件可直接打开。现有账号的配置在门户迁移时补充，已有自定义设置保留。浏览器按本分支的无头模式运行，使用 `--no-sandbox`，依赖账号容器隔离，仅面向受信任用户。浏览器登录状态保存在账号主目录，备份需妥善保护。升级不会自动提高现网站点的资源限制，需按实际并发核查内存。

### 发布前测试和指定交付目录

以下测试在 Linux 构建机运行，另需 PyYAML、rsync、Node.js 和 Helm 3。冒烟测试需本机 32100、32101 及测试工作台端口空闲。

```bash
git status --short
git rev-parse HEAD
python3 -B multi-user/helm/offline/test_package_update.py
python3 -B multi-user/helm/offline/test_upgrade_values.py
node --test multi-user/portal/test/persistence.mjs
node multi-user/portal/test/smoke.mjs
python3 -B multi-user/postgres/test-migration.py
helm lint multi-user/helm/dsh -f multi-user/helm/values-kxy.yaml
```

测试通过后如需指定上一版路径和独立输出目录，可执行下列命令。示例配置仅用于本地渲染测试。

```bash
read -rp '上一版可信交付目录 ' PREV
OUT=$(mktemp -d)
(cd "$PREV" && sha256sum -c dsh-update-60e47e90ed.sh.sha256) &&
bash ./make-update.sh \
  --source "$PREV/dsh-update-60e47e90ed.sh" --dest "$OUT" &&
(cd "$OUT" && sha256sum -c dsh-update-60e47e90ed.sh.sha256 verify-events.py.sha256 &&
 bash dsh-update-60e47e90ed.sh --version &&
 bash dsh-update-60e47e90ed.sh --extract inspected) &&
printf '新交付目录 %s\n' "$OUT"
```

- `--source` 还支持上版增量 `.tar.gz` 和最初的 `dsh-pg-fix-60e-incremental.tgz`。只复用摘要匹配的驱动、镜像清单与 Nginx 基线。新应用代码来自当前工作树。无需复制发布人的整个 `.dsh-build` 目录。
- `one-click.sh.in` 负责单文件外层，解包后的 `update.sh` 校验内部文件，`update.py` 负责预检和升级，`backup-pg.sh` 负责备份。`OPERATIONS.md` 随发布单独分发。改动外层或手册可不改变应用版本，发布时同时记录外层 SHA-256 和 `--version` 的应用版本。文件名中的提交前缀只表示兼容基线。
- 在独立测试站验证新包。覆盖错误端口、自定义 Nginx、备份失败时不更新、成功后重复执行跳过部署、工作台重建和应用回退。修改数据库结构、存储路径或拓扑需要单独评审，现有增量流程不会执行这些迁移。
- 研发与运维交接时发布第 1 节的文件。按版本分别归档，不覆盖上一版，并保留原基础镜像。发布记录可使用下方模板。

```text
变更单 / 负责人 / 复核人 / 维护时间
源码提交 / 工作树差异 / 兼容基线
应用版本 / 脚本 SHA-256 / 测试结果
目标集群标识 / 命名空间 / 应用 release / 升级前后修订号
备份受控位置 / 账号、会话、事件核对结果
旧对话 / 技能 / 文件校验 / 知识库 / 回退演练
放行或回退决定 / 未解决问题 / 后续责任人
```
