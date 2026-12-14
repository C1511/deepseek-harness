# kxy 单节点 PostgreSQL 测试站点

示例配置使用 `dsh-pg-test` 命名空间和 31876 端口。部署前核对实际命名空间、节点、站点目录和端口。文件版站点迁移到新的空命名空间，两个站点从快照时间起独立写入。保留原账号的口令摘要、账号 UUID 和工作区目录。

## 文件与技能持久化修复

| 工作台路径 | 数据位置 | 用途 |
| --- | --- | --- |
| `/var/lib/dsh` | JuiceFS 的 `users/<UUID>/home` | DSH 配置、附件和个人技能 |
| `/home/node` | JuiceFS 的 `users/<UUID>/user-home` | 操作系统主目录，包括 `.agents/skills` 和 `.dsh/skills` |
| `/opt/dsh/shared/skills` | JuiceFS 的 `platform/shared/skills` | 只读共享技能 |
| `/workspace` | 节点的 `<dataParent>/<namespace>/workspaces/<UUID>/workspace` | 项目、交付文件、门户上传的 `.dsh/skills` |
| `/tmp` | 临时卷 | 重建工作台后清空 |

旧对话按原工作目录加载项目技能。门户上传的技能在工作区顶层，平台受管配置显式加入这些搜索路径。文件预览需要 `workspace-files`，升级会补齐缺失的插件配置。交付文件应放在当前项目中，例如 `/workspace/platform/default-workspace/`。保存对话不会自动备份对话里引用的路径。

已有 PostgreSQL 站点首次升级时，先暂停入口和后台写入，等待任务结束，保留原工作台 Pod。备份数据库、独立工作区及旧容器中有价值的文件，尤其要先将临时文件移出 `/tmp`。在原节点用匹配的 values 执行 `bash helm/deploy.sh`。脚本会校验节点、目录、卷和旧 Pod 挂载，在替换 Pod 前通过 Docker 将尚未持久化的 `/home/node` 复制到对应账号。运行此步骤需要节点上的 Docker 运行时和访问权限。两份主目录有差异时升级会停止，请先离线核对两份副本。不要跳过脚本直接执行 Helm 更新、删除旧 Pod 或缩容到零。

旧 Docker 站使用 `--upgrade-from-docker` 时会在停写后补存未挂载的主目录。手工制作文件版快照时，需把每个账号的独立工作区和旧容器主目录分别合并到 `users/<UUID>/workspace` 和 `users/<UUID>/user-home`。清点没有私有目录的账号是否从未启动过。已删除的容器可写层只能从留存副本或其他备份恢复。

## 安装与更新

在 kxy 节点以 root 操作，使用可管理此测试命名空间的 kubeconfig。依赖 Helm 3、kubectl、Docker 容器运行时、rsync、Python 3 和 PyYAML、openssl、systemd、FUSE 和 `/usr/local/bin/juicefs` 1.1。数据库及门户绑定 kxy。此配置使用节点本地磁盘和单个 PostgreSQL 17 实例。

从离线包根目录执行以下命令可以重建 PostgreSQL 版门户和工作台。先用 `./helm/load-images.sh ./images` 导入基础镜像。包内 `driver/` 来自 `postgres@3.4.7`，npm 压缩包 SHA-256 为 `0e861c8b40520c729f79c5d316bd97a4b639c03e3c9fc3c5006001ff1feb4c4e`。请使用能访问本地 Docker 镜像的 builder，新版本使用新标签并同步修改站点配置。

```bash
docker build --pull=false --network=none -f postgres/Dockerfile.portal -t dsh-portal:pg-test-v4 .
docker build --pull=false --network=none -f postgres/Dockerfile.user -t dsh-web:chrome75-pg-test-v5 .
```

增量包 `dsh-pg-persistence-fix.tgz` 含驱动和构建文件，基础镜像沿用原 PostgreSQL 离线包的 `dsh-portal:k8s-v5` 与 `dsh-web:chrome75-layout-v7-k8s`。在独立目录解压增量包，在该目录执行上面的两条构建命令。若基础镜像尚未加载，先用 `bash helm/load-images.sh /path/to/old-pg-package/images` 导入。构建完成后确认站点 values 引用这两个新标签。

Linux 下可以用以下命令执行本地回归测试。验收时再从旧对话打开已有附件和个人技能，上传一个新技能，让模型在项目中生成文件。重建用户工作台后核对新旧对话的技能列表、文件的 SHA-256 和事件数，确认无误再恢复写入。

```bash
python3 -B postgres/test-migration.py
node --test portal/test/persistence.mjs
DSH_PORT_BASE=35600 node portal/test/smoke.mjs
helm lint helm/dsh -f helm/values-kxy.yaml
```

首次安装前，在 `dsh-pg-test` 创建名为 `dsh-web-tls` 的 TLS Secret，使用此服务器地址的证书和私钥。已有站点沿用现有 Secret。准备好只读源快照后，首次迁移安装传入快照路径。后续更新不传参数。

```bash
# 首次迁移安装，快照根目录下应有 gateway/users.json
./helm/deploy.sh --migrate /path/to/legacy-snapshot
# 空站安装或更新已有站点
./helm/deploy.sh
```

脚本安装或更新 `pg-server`，应用数据库结构，准备 PostgreSQL 文件卷，从统一的 `helm/values-kxy.yaml` 读取 `namespace` 并在其中部署 `dsh`。两个 release 共用该命名空间。宿主机上的挂载服务在开机时启动，数据库和卷凭据保存在 Kubernetes Secret 和 root 私有的 `volume.env`。站点应用需要的镜像更新要使用新标签，同时更新对应 values。

## 数据与用户边界

| 内容 | 位置 |
| --- | --- |
| 账号、登录、设置、偏好、审计 | `dsh.accounts`、`login_sessions`、`settings`、`preferences`、`audit` |
| 聊天头、逐条事件 | `dsh.chat_sessions`、`dsh.chat_events`，通过 `owner_id` 和 `session_id` 关联，事件按 `seq` 排序 |
| 删除时选择归档的业务数据 | `dsh.account_archives`、`archived_sessions`、`archived_events`。按原 UUID 保留，工作区归档位于工作区磁盘 |
| 简档、附件、平台资源、凭据等需文件语义的数据 | 同一个 `dsh` 数据库的 `public.jfs_*` 表，文件对象存放在 `jfs_blob`；应用通过 JuiceFS 访问 |
| 工作区 | `/data/chenqy/dsh-pg-test/workspaces/<UUID>/workspace` |

每个用户容器只拿到本账号的数据库登录角色，以及自己的 home 和工作区挂载。PostgreSQL 强制聊天行级安全，策略检查建立连接的身份。用户角色能读取自己的聊天、`dsh.my_account` 和 `dsh.my_audit`，没有账号、凭据、全站审计、归档和 JuiceFS 底表的读权限。管理员和能够管理节点或数据库的人有跨账号管理能力。门户使用单写入实例。浏览器本地缓存、Kubernetes 部署状态和启动所需的 TLS / 数据库 Secret 通过各自的机制管理。

有数据库管理员权限时，可按名称和 UUID 查询。聊天内容可能包含附件或工具结果，按需选择列。

```sql
SELECT owner_id, name, record->>'status' AS status
FROM dsh.accounts WHERE name = 'helmtest';

SELECT e.session_id, e.seq, e.event_type, e.event
FROM dsh.chat_events e JOIN dsh.accounts a USING (owner_id)
WHERE a.name = 'helmtest' ORDER BY e.session_id, e.seq;

SELECT t.logged_at, t.action, t.record->>'result' AS result
FROM dsh.audit t JOIN dsh.accounts a USING (owner_id)
WHERE a.name = 'helmtest' ORDER BY t.logged_at DESC;
```

旧站审计只记录用户名。历史上已删除的账号、无法确认身份的操作保留原记录，`owner_id` 留空，由管理员查询 `record->>'user'`、`record->>'actor'` 与时间。用户视图不向后来注册的同名账号开放这些记录。

## 迁移与恢复

源快照包含旧站 `gateway/`、`users/`、`platform/`、`secrets/` 等完整站点目录。平台仍在写入时，普通文件复制不能保证跨文件同一时点。本次演练在复制后用 rsync 校验了内容；正式切换时应安排停写窗口或使用一致性存储快照，再做最后一次校验和导入。两套入口没有增量同步。

例如旧文件站位于 `/data/chenqy/dsh-helm-test/data`，在门户和工作台均已停写后，复制到一个新建的私有目录：

```bash
snapshot=$(mktemp -d /var/tmp/dsh-legacy.XXXXXXXX)
mkdir "$snapshot/site"
rsync -a /data/chenqy/dsh-helm-test/data/ "$snapshot/site/"
./helm/deploy.sh --migrate "$snapshot/site" helm/values-site.yaml
```

迁移脚本是 `postgres/migrate-snapshot.sh`。通常由部署入口自动调用。若已单独运行 `postgres/prepare-site.sh helm/values-site.yaml`，可在启动门户之前执行 `postgres/migrate-snapshot.sh /path/to/legacy-snapshot helm/values-site.yaml`，完成后运行 `./helm/deploy.sh helm/values-site.yaml`。

`migrate-snapshot.sh` 将工作区和其余文件分开复制，校验副本，保留会话目录中的附属文件，再用原会话读取器打开旧聊天。导入器按账号识别 JSONL 或 Zstandard，检查会话数量并在同一事务逐条核对事件。数据不一致或单账号混用两种压缩格式时回滚。已启用的目标门户和已有业务数据的目标库会阻止重复导入。复制完成后保留源快照直到验收。

数据库备份使用 `pg_dump -Fc -d dsh`，覆盖关系表和 JuiceFS 文件数据。完整异机恢复还需要数据库角色及授权（可用管理员运行 `pg_dumpall --roles-only`）、站点 Secret、挂载配置和独立的工作区备份。备份包含凭据和聊天，请存入私有备份位置。恢复前在独立库检查账号数、聊天事件数、审计和 `jfs_blob`，再核对工作区。演练环境已在同一 PostgreSQL 集群的独立临时库执行过一次 `pg_restore --single-transaction --exit-on-error`。
