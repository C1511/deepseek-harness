# 智能体平台运维手册（Kubernetes 版）

> **适用形态**：Helm + Kubernetes + PostgreSQL 17 + JuiceFS 持久化部署（定制版）
> **变量约定**：
> - 下文以命名空间 `dsh-pg`（测试站配置常见 `dsh-pg-test`）、Helm 应用 Release 名 `dsh` 为例，现场请按实际 `values-*.yaml` 中的 `namespace` 替换。
> - 站点数据根目录记作 `$SITE_ROOT`，对应 `<postgres.dataParent>/<namespace>`（例如 `/data/chenqy/dsh-pg`）。
> - 离线升级交接细则见 [`multi-user/helm/offline/OPERATIONS.md`](multi-user/helm/offline/OPERATIONS.md)；Helm 首次安装与迁移见 [`multi-user/helm/README.md`](multi-user/helm/README.md)；旧版独立 Docker 部署运维手册见 [`multi-user/docs/运维手册.md`](multi-user/docs/运维手册.md)。

---

## 0. 命令速查

以下命令默认在**部署数据节点**上具备集群管理权限的账号下执行（将 `dsh-pg` 替换为实际命名空间）。

| 场景 | 命令 |
|---|---|
| 查看所有 Pod 状态 | `sudo kubectl -n dsh-pg get pods -o wide` |
| 查看容器资源占用 | `sudo kubectl -n dsh-pg top pods --containers` |
| 创建普通账号 | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs add <用户名> --display '<姓名>' --password '<口令>'` |
| 创建管理员账号 | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs add <用户名> --display '<姓名>' --password '<口令>' --role admin` |
| 查看所有账号与工作台状态 | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs list` |
| 查看单个账号详情 | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs show <用户名>` |
| 重置用户口令（随机生成） | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs passwd <用户名>` |
| 停用 / 启用账号 | `... userctl.mjs disable <用户名>` / `... enable <用户名>` |
| 吊销账号全部登录会话 | `... userctl.mjs revoke <用户名>` |
| 删除账号（默认归档） | `... userctl.mjs delete <用户名> --yes` |
| 启停 / 重启工作台实例 | `... userctl.mjs instance <用户名\|--all> start\|stop\|restart\|status` |
| 指定镜像重建工作台实例 | `... userctl.mjs upgrade <用户名\|--all> --image <镜像:tag>` |
| 查看审计流水 | `... userctl.mjs audit --limit 50` |
| 生成离线增量更新包 | 开发/构建机执行 [`make-update.cmd`](make-update.cmd)（Windows）或 `bash ./make-update.sh`（Linux） |
| 增量更新预检 / 正式升级 | `sudo bash ./dsh-update-xxx.sh --check /path/values-xxx.yaml` / 去掉 `--check` 正式执行 |
| 应用版本回滚 | `sudo helm rollback dsh <升级前健康修订号> -n dsh-pg --wait --timeout 10m` |
| 全站离线备份 | `sudo bash multi-user/helm/offline/backup-pg.sh dsh-pg <站点外新建备份目录> dsh` |
| 更换平台统一模型 Key | 见 [3.3 更换模型 Key](#33-更换模型-key) |

- 账号命令均在 `dsh-portal` 的 `portal` 容器内执行，自动读取门户挂载卷内的 `/local_data/dsh/gateway/admin.token` 请求本机 `127.0.0.1:3101` 管理接口，无需手动传令牌。
- **与旧版 Docker 的重要差异**：K8s 版由门户 `/_dsh/auth` 鉴权子请求动态返回 `X-Dsh-Upstream`（按槽位解析至 ClusterIP Service），**账号增删改、启停后立即生效，无需再执行 `apply-routes.sh` 刷新 Nginx 路由**。
- **节点 `kubectl exec/logs` 报 `Unauthorized` 时的兜底方式**：部分内网节点 API Server 访问 kubelet 接口受限时，可 SSH 登录到门户所在宿主机，直接通过 Docker 容器执行同样的命令：
  ```bash
  PORTAL=$(sudo docker ps -q --filter label=io.kubernetes.pod.namespace=dsh-pg --filter label=io.kubernetes.container.name=portal)
  sudo docker exec "$PORTAL" node /app/scripts/userctl.mjs list
  ```

### 0.1 浏览器要求

- 工作台和动态加载插件均以 **Chrome 75** 为最低构建目标。旧内核启动时自动补齐会话连接、取消请求、中文和表情字符分段所需的 API。
- 菜单和弹层使用 CSS Anchor Positioning 定位。Chromium 125 及以上使用原生定位；旧内核按需加载内置兼容脚本，通过 `data-dsh-anchor-name` 和 `data-dsh-anchor-position` 属性定位。
- 现场排查菜单位置异常时，记录浏览器版本并在控制台查看 `window.__dshAnchorPolyfillState`（`native` 为原生定位，`polyfill` 为兼容脚本，`failed` 为脚本运行失败）。
- 若浏览器缺少 `fetch`、`WebSocket`、`TextDecoder`、`AbortController`、`ResizeObserver` 或 `CSS.escape` 等必需能力，启动页会列出缺失项。连接超过 20 秒无进展时，可点击连接指示器立即重连。

### 0.2 登录与登出

- **登录**：`https://<平台入口地址>/login`（如 `https://<节点IP>:<nodePort>/login` 或外部反代域名）；普通账号登录后进入 `/u/<用户名>/` 工作台，管理员跳转至 `/_dsh/admin`。
- **登出**：工作台右上角「退出登录」，或直接访问 `https://<平台入口地址>/logout`；管理页与「申请发布个人技能」页同样提供退出入口。
- **登录设备管理**：工作台左下角设置 →「登录设备」列出当前账号全部在线会话（登录时间、最近活跃、IP、浏览器，本机标“本机”），支持逐台踢出或「退出其它所有设备」。平台默认允许多端同时在线，发现异常时先退出其它设备再修改口令。
- **运维强制下线**：`sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs revoke <用户名>`。

---

## 一、部署形态与数据存储

### 1.1 Kubernetes 拓扑结构

```text
浏览器 ──HTTPS (NodePort，如 31876)──▶ Service/dsh-portal (443 → 8443)
                                         │
                                         ▼
                              Pod: dsh-portal (单实例)
                              ├─ 容器 nginx (:8443 TLS 终止、CSRF 注入、auth_request)
                              │    ├─ /、/login、/_dsh/*  ──▶ 127.0.0.1:3100
                              │    └─ /u/<用户名>/*       ──▶ 按 X-Dsh-Upstream 动态转发
                              └─ 容器 portal (127.0.0.1:3100 业务，127.0.0.1:3101 管理 API)
                                         │
              ┌──────────────────────────┴──────────────────────────┐
              ▼                                                     ▼
   Service/dsh-dsh-u-<槽位> (:8082)                       Service/postgres (:5432)
   └─ Deployment/dsh-dsh-u-<槽位> (按需创建，容器 dsh)      └─ StatefulSet/postgres-0
```

| 组件 | K8s 资源名称（默认 Release=`dsh`） | 容器 / 端口 | 说明 |
|---|---|---|---|
| 外部入口与门户 | `Deployment/dsh-portal`、`Service/dsh-portal` | `nginx`（8443 → NodePort）<br>`portal`（3100 / 3101 仅回环） | 单 Pod 双容器；承载 TLS 终止、登录鉴权、账号管理、K8s 实例调度、平台资源发布；通过 PG 咨询锁保证单写者 |
| 用户工作台 | `Service/dsh-dsh-u-<1..slots>`<br>`Deployment/dsh-dsh-u-<槽位>` | `dsh`（8082，仅集群内可达） | Helm 按 `slots`（默认 50）预建 ClusterIP Service；账号首次启动时门户动态创建 Deployment，停止时缩容至 `replicas=0` |
| 数据库 | `StatefulSet/postgres`（`pg-server` Chart） | `postgres`（5432，含 NetworkPolicy） | PostgreSQL 17，存储账号、会话、聊天事件、审计、偏好设置及 JuiceFS 文件块，启用聊天行级安全（RLS） |
| 宿主机文件卷服务 | `systemd`：`<namespace>-volume.service` | 挂载点 `$SITE_ROOT/pgdata-mount` | 基于本命名空间 PostgreSQL 的 JuiceFS FUSE 挂载，`dsh-data` PV/PVC 指向 `$SITE_ROOT/pgdata-mount/site` |

### 1.2 数据位置与持久化边界

与旧版 Docker 将全部文件散落在宿主机 `/local_data/dsh` 不同，K8s + PostgreSQL 版采用 **PostgreSQL 关系表 + JuiceFS（底层同库持久化） + 宿主机独立工作区** 三层结构。排查文件时请按账号 `UUID` 定位（`userctl.mjs show <用户名>` 可查 `uuid`，槽位号在删号重建后可能复用）。

| 数据类别 | 实际持久化位置 | 容器内挂载路径 | 说明与备份要点 |
|---|---|---|---|
| 账号、登录会话、门户设置 | PostgreSQL：`dsh.accounts`、`dsh.login_sessions`、`dsh.settings` | 不落 JSON 文件 | 替代旧版 `users.json`、`sessions.json`，严禁直接手改 |
| 警用知识库等偏好设置 | PostgreSQL：`dsh.preferences`（如 `kind='weknora.json'`） | 不落 JSON 文件 | 门户保存后自动重写对应用户的 `cordis.patch.yml` 受管区块 |
| 审计流水 | PostgreSQL：`dsh.audit` | — | 记录登录、账号变更、实例启停、资源发布 |
| 聊天会话与事件流 | PostgreSQL：`dsh.chat_sessions`、`dsh.chat_events` | 工作台通过 `/run/secrets/dsh-postgres` 直连自身角色 | 每个账号分配独立 PG 角色 `dshu_<uuid>`，行级安全隔离 |
| 管理令牌与门户密钥 | JuiceFS：`gateway/admin.token`、`gateway/secret`、`gateway/pg-users/<uuid>` | 门户 `/local_data/dsh/gateway/*` | 门户首次启动自动生成；工作台仅只读挂载自身 PG 凭据文件 |
| 账号 `DSH_HOME` | JuiceFS：`users/<uuid>/home` | 工作台 `/var/lib/dsh` | 存放 `profiles/web/cordis.patch.yml`、会话附件、账号级个人技能 |
| 账号操作系统主目录 | JuiceFS：`users/<uuid>/user-home` | 工作台 `/home/node` | 存放 `.agents/skills`、`.dsh/skills` 等主目录配置，重建不丢失 |
| 平台共享资源 | JuiceFS：`platform/profile-base.yml`、`platform/shared/{skills,mcp.json,agents.json}`、`pending`、`history` | 工作台只读挂载 `/opt/dsh/profile-base.yml` 与 `/opt/dsh/shared/skills` | 管理员在 `/_dsh/admin` 维护，普通用户只读 |
| 平台统一模型 Key | JuiceFS：`secrets/vllm.key` | 工作台只读挂载 `/run/secrets/vllm.key` | 属主 `1000:1000`、权限 `0400` |
| **用户工作区（独立落盘）** | **宿主机 `$SITE_ROOT/workspaces/<uuid>/workspace`** | 门户 `/dsh-workspaces`<br>工作台 `/workspace` | 存放项目代码、生成文档、工作区 `.dsh/skills`；**不在 PostgreSQL 库内，备份时必须独立同步** |
| 删除账号归档 | PG：`dsh.account_archives`、`archived_sessions`、`archived_events`<br>JuiceFS：`archives/deleted/`<br>宿主机：`$SITE_ROOT/workspaces/.archive/` | — | `userctl delete --yes` 默认保留归档 |
| 临时目录 | Pod 内存卷 `emptyDir`（上限 512Mi） | 工作台 `/tmp` | **Pod 重建或重启后清空**，重要文件须移入 `/workspace` |

---

## 二、账号管理与密码重置

### 2.1 创建管理员

系统无默认内置账号，首次部署后须手工创建首个管理员：

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs add admin01 \
  --display "平台管理员" --password 'Czga@2026#Ops' --role admin
```

- 管理员登录后自动跳转到 `/_dsh/admin`（平台资源管理页），也可进入个人工作台。
- 管理员同样占用一个槽位、按需拉起独立工作台实例，`--role` 仅支持 `admin` 与默认 `user`。

### 2.2 创建普通账号

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs add zhangsan \
  --display "张三" --password 'Zs@2026#Pw' --role user
```

- 不传 `--password` 时系统自动生成 12 位高强度随机口令并在终端打印，请通过安全渠道转交。
- 新账号首次登录强制修改口令（`mustChangePassword`）。
- **用户名规则**：3–32 位小写字母、数字、下划线或短横线（创建时自动转小写）。
- **口令复杂度规则**（不满足返回 400 拒绝创建）：
  - 长度 10–128 位；
  - 大写字母、小写字母、数字、特殊符号至少包含三类；
  - 不能为单一重复字符或常见弱口令；
  - 不能包含用户名本身。

### 2.3 重置用户密码

#### 1. 查看所有用户

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs list
```

#### 2. 重置指定用户密码（以 `zhangsan` 为例）

**自动生成随机密码（推荐）**

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs passwd zhangsan
```

执行成功后，终端会显示新密码。

**手动指定新密码**

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs passwd zhangsan --password '新密码'
```

> 注意：手动指定的密码需满足 2.2 的复杂度规则，且可能保留在宿主机 Shell 命令历史中。

#### 3. 重置后的效果

- 仅修改指定用户的密码，不影响其他用户。
- 该用户原有登录会话全部立即失效。
- 下次登录时强制要求修改密码。
- 完整保留历史对话、工作空间、文件和个人配置。

### 2.4 账号日常维护

```bash
# 查看单个账号详情（含 uuid、role、slot、实例状态与集群内端口）
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs show zhangsan

# 停用 / 启用账号（停用后无法登录，不释放槽位）
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs disable zhangsan
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs enable zhangsan

# 吊销该账号所有在线会话（强制重新登录）
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs revoke zhangsan

# 删除账号：默认销毁该账号工作台 Deployment，归档数据库会话、home 与 workspace 后释放槽位
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs delete zhangsan --yes

# 彻底删除且不留归档
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs delete zhangsan --yes --no-archive
```

- **无需刷新路由**：K8s 版账号创建、停用、启用、删除均即时生效。
- **角色不可在线修改**：确需将普通账号改为管理员，请备份工作区后 `delete <用户名> --yes` 再重新 `add ... --role admin`，切勿直接篡改 PostgreSQL `dsh.accounts` 表（门户进程持有内存缓存与单写锁）。
- **槽位上限扩容**：槽位总数由站点 `values-*.yaml` 中的 `slots`（默认 `50`）控制。报“槽位已用完”时，可清理已停用账号，或调大 `values-*.yaml` 中的 `slots` 后通过 Helm 更新预建更多槽位 Service。

---

## 三、模型接入与统一 Key

### 3.1 模型参数配置

K8s 版在站点配置文件（如 `values-kxy.yaml` 或现场 `values-*.yaml`）的 `model:` 段统一声明模型参数，Helm 部署时注入门户环境变量，再由门户下发给每个用户工作台 Pod：

```yaml
model:
  baseUrl: http://192.168.10.5:33526/v1   # 对应 HZ_VIBECODING_BASE_URL，内网模型网关地址
  models: qwen36-35B-A3B                  # 对应 HZ_VIBECODING_MODELS，逗号分隔的模型 ID 列表
  defaultModel: qwen36-35B-A3B            # 对应 HZ_VIBECODING_DEFAULT_MODEL，默认选中模型
  contextWindow: 60000                    # 对应 HZ_VIBECODING_CONTEXT_WINDOW（可选，0 为默认）
  maxTokens: 8192                         # 对应 HZ_VIBECODING_MAX_TOKENS（可选，0 为默认）
```

模型默认关闭思考（provider `reasoning: 'off'`），每个模型声明 `reasoningEfforts`（关 / 低 / 中 / 高），用户可在对话模型菜单中用「思考」开关按需开启。思考模式通过 vLLM `chat_template_kwargs.enable_thinking`（`thinkingFormat: qwen-chat-template`、`supportsDeveloperRole: false`）受管下发，门户重启并协调实例后对存量账号自动生效。

### 3.2 统一 Key 的工作方式

- 平台共用一份模型网关密钥，位于门户卷 `/local_data/dsh/secrets/vllm.key`（对应宿主机 JuiceFS 挂载路径 `$SITE_ROOT/pgdata-mount/site/secrets/vllm.key`），属主 `1000:1000`、权限 `0400`。
- 工作台 Pod 启动时通过 PVC `subPath: secrets/vllm.key` 只读挂载到 `/run/secrets/vllm.key`，容器 entrypoint 读取并导出为环境变量 `HZ_VIBECODING_API_KEY`。
- 用户 `cordis.patch.yml` 通过 `apiKeyEnv: HZ_VIBECODING_API_KEY` 引用该变量，**账号登录后无需手工填写 API Key**。
- 内网模型网关不校验密钥时，文件内容写普通占位值（如 `internal`）即可满足客户端凭据检查。

### 3.3 更换模型 Key

密钥通过容器启动环境变量加载，修改文件后**必须重启工作台实例**才生效：

```bash
# 1. 通过门户容器写入新 Key 并修正权限（也可在宿主机直接写 $SITE_ROOT/pgdata-mount/site/secrets/vllm.key）
printf '%s' '<新的模型Key>' | sudo kubectl -n dsh-pg exec -i deploy/dsh-portal -c portal -- \
  sh -c 'cat > /local_data/dsh/secrets/vllm.key && chown 1000:1000 /local_data/dsh/secrets/vllm.key && chmod 400 /local_data/dsh/secrets/vllm.key'

# 2. 重启所有启用账号的工作台实例以重新加载密钥
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs instance --all restart
```

### 3.4 修改模型清单

修改站点 `values-*.yaml` 中的 `model.*` 后，使用 `./helm/deploy.sh <values-xxx.yaml>` 更新门户配置。注意用户 `cordis.patch.yml` 中的模型列表仅在**首次生成**时从模板渲染；若需强制刷新全部存量账号的模型清单，需清理存量账号的 `cordis.patch.yml` 并重启实例（会重置用户在 profile 中的个性化项，平台共享资源区块会在下次启动时自动补回）：

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  sh -c "find /local_data/dsh/users -path '*/home/profiles/web/cordis.patch.yml' -delete"
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs instance --all restart
```

### 3.5 登录后仍提示填 Key 的排查

1. **核查门户卷内密钥文件**：
   `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- ls -ln /local_data/dsh/secrets/vllm.key`（应为 `-r-------- 1000 1000` 且非空）。
2. **核查用户 Pod 是否挂载了 `/run/secrets/vllm.key`**：
   `sudo kubectl -n dsh-pg describe pod -l dsh-instance=dsh-dsh-u-<槽位>`，查看 `Mounts:` 中是否包含 `/run/secrets/vllm.key`。若创建实例时尚未放置 `vllm.key`，补齐文件后执行 `userctl.mjs instance <用户名> restart` 让门户重新协调 Deployment。
3. **核查用户 profile 引用**：
   `sudo kubectl -n dsh-pg exec deploy/dsh-dsh-u-<槽位> -c dsh -- grep -n apiKeyEnv /var/lib/dsh/profiles/web/cordis.patch.yml`。
4. **排查个人残留凭据覆盖**：若该用户曾在设置页手工保存过错误 Key，`/var/lib/dsh/.credentials.yaml` 中的值优先于环境变量；删除对应条目后重启该用户实例即可恢复使用平台统一 Key。

---

## 四、平台资源发布与知识库接入

管理员入口：`https://<平台入口地址>/_dsh/admin`。发布内容写入 JuiceFS `/local_data/dsh/platform/shared` 并自动同步至所有账号的 profile，共享技能目录以只读方式挂入各工作台并开启 `watch: true` 热监听，**发布后无需重启用户工作台**。

### 4.1 技能上传

在管理页「技能」栏支持三种方式：

1. **选择技能目录上传**：支持含子目录及二进制文件的完整技能目录（需 Chromium 内核浏览器），目录名即技能名。
2. **粘贴 `SKILL.md`**：单文件技能可直接填写技能名并粘贴带 front matter 的 `SKILL.md`。
3. **审批用户发布申请**：普通用户在工作台创建个人技能后，打开 `https://<平台入口地址>/_dsh/publish` 提交发布申请；管理员在「发布申请」页审批通过后自动写入平台共享技能库。

限制：技能名须匹配 `^[a-z0-9][a-z0-9-]{1,63}$`；必须包含 `SKILL.md`；单文件 ≤ 256 KB、单技能 ≤ 200 个文件、总体积 ≤ 2 MB；**不支持直接上传 `.zip` 压缩包**（请先在本地解压后选择目录上传）。

### 4.2 MCP 与智能体预设

- **平台 MCP**：最多 20 个，由 `mcp-manager` 托管，发布后出现在所有账号「MCP 中心」，支持查看状态、探测与重启。
- **平台智能体**：最多 8 个，新建会话时出现在预设选择器中；预设 ID 不可与内置 `standard`、`ptc`、`minimal`、`cordis` 冲突。
- 普通用户在工作台内自建的 MCP / 智能体仅对本人可见。

### 4.3 发布历史与回滚

- 平台每次发布（技能、MCP、智能体）均自动保存快照，保留最近 10 次记录。
- 在管理页「发布历史」点击回滚可将三类平台资源一并恢复至该次快照状态，并自动重发所有账号的受管 profile。

### 4.4 警用知识库（WeKnora）接入

左栏「警用知识库」检索能力来自镜像内置插件 `@wxg-prc-cpg/dsh-weknora`（零运行时外部依赖，无需联网或额外配 MCP），提供 `weknora_list_knowledge_bases`、`weknora_search`、`weknora_read_document`、`weknora_ask` 四个工具。

- **按账号独立配置**：由用户本人在工作台左下角设置 →「警用知识库」填写服务地址与 API Key（可选填租户 ID、智能体 ID、逗号分隔的知识库 ID）。
- **存储与热生效**：K8s + PostgreSQL 模式下，配置保存在 PostgreSQL `dsh.preferences` 表（`kind='weknora.json'`），门户保存后立即重写该账号 `home/profiles/web/cordis.patch.yml` 受管区块，工作台通过 HMR 热加载即时生效，**无需重启 Pod**。清空服务地址并保存即可撤销工具。
- **网络地址注意**：服务地址必须是 **Kubernetes 工作台 Pod 可达的内网 IP 或域名**，切勿填写 `127.0.0.1`（Pod 内 `127.0.0.1` 指向工作台容器自身）；插件会自动补齐一次 `/api/v1`。
- **故障排查**：
  - 会话中缺少 `weknora_*` 工具：确认用户已在设置页保存地址，再核查受管配置与插件文件：
    ```bash
    sudo kubectl -n dsh-pg exec deploy/dsh-dsh-u-<槽位> -c dsh -- grep -n weknora /var/lib/dsh/profiles/web/cordis.patch.yml
    sudo kubectl -n dsh-pg exec deploy/dsh-dsh-u-<槽位> -c dsh -- ls /opt/dsh/plugins/dsh-weknora/dist
    ```
  - 工具报 `401/403`：核对 API Key 或租户 ID；报 `404`：核对服务地址路径；报请求 `403`（门户侧）：见第 9 节 CSRF 排查，强刷浏览器页面。

### 4.5 个人技能与持久化路径

K8s 版完整持久化以下三处个人技能目录，Pod 重建后均不会丢失：

| 容器内路径 | 宿主机 / 存储位置 | 作用域 |
|---|---|---|
| `/workspace/.dsh/skills/<技能名>/SKILL.md`（或项目子目录 `.dsh/skills/`） | `$SITE_ROOT/workspaces/<uuid>/workspace/...` | 工作区级个人技能（门户上传的个人技能也落在此处） |
| `/var/lib/dsh/skills/<技能名>/SKILL.md` | JuiceFS `users/<uuid>/home/skills` | 账号级个人技能（切换项目目录仍生效） |
| `/home/node/.dsh/skills/`、`/home/node/.agents/skills/` | JuiceFS `users/<uuid>/user-home/...` | 用户主目录技能，兼容旧会话与 CLI 习惯 |

- 程序目录 `/opt/platform-src` 与 `/opt/dsh` 在镜像内为只读，请勿将个人技能写入该路径。
- 在左栏 **Skills 中心** 可预览自建技能（标有 **自建**），点击右上角「申请发布个人技能」（或访问 `/_dsh/publish`）可提交全员共享审批。

---

## 五、容器与用户实例运维

### 5.1 查看所有容器运行情况

```bash
sudo kubectl -n dsh-pg get pods -o wide
```

示例输出（默认 Release 为 `dsh` 时，用户工作台前缀为 `dsh-dsh-u-<槽位>`）：

```text
NAME                            READY   STATUS    RESTARTS   AGE   IP            NODE
dsh-portal-xxxxxxxxxx-xxxxx     2/2     Running   0          3d    10.244.0.15   kxy
dsh-dsh-u-1-xxxxxxxxxx-xxxxx    1/1     Running   0          2d    10.244.0.21   kxy
dsh-dsh-u-2-xxxxxxxxxx-xxxxx    1/1     Running   1          5h    10.244.0.22   kxy
postgres-0                      1/1     Running   0          7d    10.244.0.10   kxy
```

| 字段 | 含义 |
|---|---|
| `READY` | 已就绪容器数 / Pod 内容器总数（`dsh-portal` 含 `portal` + `nginx` 共 `2/2`） |
| `STATUS` | Pod 当前生命周期状态 |
| `RESTARTS` | 容器累计异常重启次数 |
| `AGE` | Pod 创建至今的运行时长 |
| `IP` | 集群内部 Pod IP |
| `NODE` | 调度所在的宿主机节点 |

每隔 2 秒实时刷新监控（按 `Ctrl+C` 退出）：

```bash
watch -n 2 'sudo kubectl -n dsh-pg get pods -o wide'
```

### 5.2 查看资源占用与配额说明

查看每个容器的实时 CPU 和内存占用（需集群已安装 Metrics Server）：

```bash
sudo kubectl -n dsh-pg top pods --containers
```

查看宿主机节点整体资源占用：

```bash
sudo kubectl top nodes
```

**用户工作台资源模型（`values-*.yaml` 的 `userResources`）**：
- 默认单实例请求（`requests`）：`500m` CPU、`2Gi` 内存；硬上限（`limits`）：`2` 核 CPU、`6Gi` 内存；另附 `512Mi` 内存型 `/tmp` 临时卷。
- 50 个活跃工作台同时在线时，合计调度请求为 `25` 核 CPU、`100Gi` 内存（峰值硬上限 `300Gi`），规划节点容量时需同时预留 `dsh-portal`、`postgres-0`、JuiceFS 与系统组件资源。
- 安全隔离：工作台容器强制以非特权用户 `1000:1000` 运行，`allowPrivilegeEscalation: false`、`capabilities.drop: [ALL]`、禁用 ServiceAccount 令牌自动挂载，并通过 PostgreSQL RLS 与独立 PVC `subPath` 隔离跨账号数据。

### 5.3 用户工作台实例启停与镜像切换

工作台采用**懒启动**机制：用户首次登录或访问时由门户自动创建/扩容 Deployment。平时可手动停止闲置实例释放内存（停止即将对应 Deployment 设为 `replicas: 0`，槽位与数据完整保留）：

```bash
# 查看所有用户及其工作台状态、槽位与最近登录时间
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs list

# 查看指定用户详细状态
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs show zhangsan

# 启停或重启单个用户工作台
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs instance zhangsan start
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs instance zhangsan stop
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs instance zhangsan restart

# 批量重启全部启用账号的工作台
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs instance --all restart

# 指定新镜像重建单个或全部工作台（挂载卷持久化，不丢数据，正在执行的对话回合会中断）
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs upgrade zhangsan --image dsh-web:<目标tag>
```

### 5.4 查看容器运行日志

**门户业务服务（`portal`）**

```bash
sudo kubectl -n dsh-pg logs -f deploy/dsh-portal -c portal --tail=100
```

**入口反向代理（`nginx`）**

```bash
sudo kubectl -n dsh-pg logs -f deploy/dsh-portal -c nginx --tail=100
```

**PostgreSQL 数据库**

```bash
sudo kubectl -n dsh-pg logs -f postgres-0 --tail=100
```

**指定用户工作台（按 Deployment 或 Pod 名称，容器名为 `dsh`）**

```bash
sudo kubectl -n dsh-pg logs -f deploy/dsh-dsh-u-<槽位> -c dsh --tail=100
# 或直接指定 Pod 名：
sudo kubectl -n dsh-pg logs -f <工作台Pod名称> -c dsh --tail=100
```

### 5.5 排查异常容器与日常巡检

查看异常 Pod 事件详情与调度/挂载报错：

```bash
sudo kubectl -n dsh-pg describe pod <Pod名称>
```

查看命名空间内最近的告警事件：

```bash
sudo kubectl -n dsh-pg get events \
  --field-selector type=Warning \
  --sort-by=.lastTimestamp
```

| 常见状态 | 含义与排查方向 |
|---|---|
| `Running` | 正在运行，需同时确认 `READY` 列已全部就绪（如 `2/2`、`1/1`） |
| `Pending` | 等待调度，通常因节点 CPU/内存不足、`nodeSelector` 主机名不匹配或 PVC 未绑定 |
| `ContainerCreating` | 正在挂载卷或创建容器，久卡不进 `Running` 时重点检查 JuiceFS 挂载点与 `describe pod` |
| `ImagePullBackOff` | 离线环境 `pullPolicy: Never` 下本机 Docker 缺少对应镜像 Tag，需导入或离线构建镜像 |
| `CrashLoopBackOff` | 容器启动后反复崩溃退出，结合 `kubectl logs --previous` 查看崩溃堆栈 |
| `OOMKilled` | 容器内存超限（工作台默认上限 `6Gi`）被内核终止，检查是否有超大文件加载或子进程泄漏 |
| `Terminating` | 正在停止清理 |

**日常巡检建议直接执行以下三条命令**（分别核查 Pod 状态、资源水位、用户实例分布）：

```bash
sudo kubectl -n dsh-pg get pods -o wide
sudo kubectl -n dsh-pg top pods --containers
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs list
```

---

## 六、项目部署、增量更新与回滚

### 6.1 项目增量更新（日常发版推荐）

适用于已部署的 **Helm + PostgreSQL 内网站点**，无需手工解压、无需手工 `docker build`、无需分别执行备份与 `helm upgrade`。

#### 1. 在开发/构建机生成增量更新包

确认代码改动已纳入 Git 跟踪（发布范围内不能有未跟踪散落文件），在仓库根目录执行一键打包脚本：

- Windows 版本：双击或命令行执行 [`make-update.cmd`](make-update.cmd)
- Linux 版本：`bash ./make-update.sh`（详见 [`make-update.sh`](make-update.sh)）

构建完成后，交付产物位于项目根目录 `release/dsh-<应用版本>-<交付摘要>/` 下（含 `dsh-update-xxx.sh`、同名 `.sha256`、`verify-events.py`、`OPERATIONS.md` 及 `release.json`）。将产物文件夹拷贝至**内网部署数据节点**（注意：内网现场的 `values-xxx.yaml` 留在服务器上，不随代码包分发）。

#### 2. 升级前准备（维护窗口）

- **暂停外部新请求与后台任务写入**，等待进行中的模型推理结束。
- 提醒用户将 `/tmp` 中仍需保留的临时文件移入 `/workspace` 项目目录。
- **保持现有工作台 Pod 处于原运行状态，切勿提前手动删除、重启或缩容**（脚本会在升级前校验并自动补存历史未挂载主目录及完整备份）。

#### 3. 第一步：完整性校验并只读预检

进入服务器上的产物目录执行：

```bash
sha256sum -c dsh-update-xxx.sh.sha256 &&
sudo bash ./dsh-update-xxx.sh --check /path/values-xxx.yaml
```

核对预检输出的集群上下文、命名空间、Release 名、当前 Helm 修订号、站点目录、目标镜像版本与磁盘余量。

#### 4. 第二步：正式执行升级

```bash
sudo bash ./dsh-update-xxx.sh /path/values-xxx.yaml
```

- 如需将备份写到独立磁盘，可在预检和正式更新命令末尾同时追加 `--backup-dir /mnt/private-backups`。
- 脚本会自动完成：离线构建门户与工作台新镜像 → 驱动自检 → 全量备份（数据库、角色、Secrets、`volume.env`、`workspaces`）→ `helm upgrade --atomic --wait` 升级 → 核对所有工作台挂载与升级前后 `账号|会话|事件` 数量一致。
- **务必记录终端打印的“备份目录路径”与“回退命令”**。

### 6.2 首次离线部署与旧版 Docker 迁移

首次在节点上部署新站点或从旧版独立 Docker 站点迁移时，使用离线全量包中的 `multi-user/helm/deploy.sh`：

```bash
# 1. 首次空站安装前，先在目标命名空间创建 HTTPS 证书 Secret（与 values 中 tlsSecret 一致）
sudo kubectl create namespace dsh-pg
sudo kubectl -n dsh-pg create secret tls dsh-web-tls --cert=server.crt --key=server.key

# 2. 空站首次安装（自动安装 pg-server、格式化并挂载 JuiceFS、部署门户）
sudo bash multi-user/helm/deploy.sh /path/values-xxx.yaml

# 场景 B：在旧版 Docker 部署同节点一键停写迁移至 Helm + PostgreSQL
sudo bash multi-user/helm/deploy.sh --upgrade-from-docker /path/values-xxx.yaml

# 场景 C：使用旧站点停写一致性快照目录导入至全新命名空间
sudo bash multi-user/helm/deploy.sh --migrate /path/to/legacy-snapshot /path/values-xxx.yaml
```

### 6.3 版本回滚

一键增量脚本在 `helm upgrade` 阶段带有 `--atomic`，若容器未就绪会自动触发 Helm 回滚。若升级完成后在业务验收阶段决定手工回滚应用版本：

```bash
# 1. 查看 Helm 历史修订号，确认升级前的健康 REVISION（不要盲目用当前号减 1）
sudo helm history dsh -n dsh-pg

# 2. 回退到升级前记录的健康修订号（假设为 <REV>）
sudo helm rollback dsh <REV> -n dsh-pg --wait --timeout 10m
sudo kubectl -n dsh-pg rollout status deployment/dsh-portal --timeout=10m
```

> **重要提示**：`helm rollback` **仅回退门户与工作台的应用镜像及 K8s 配置，不会回退 PostgreSQL 数据库、JuiceFS 文件与宿主机 `workspaces`**。回滚后请执行第 8 节健康检查，并确认门户协调的工作台镜像已切回目标版本；若怀疑数据层异常，请保持停写并在隔离环境验证备份恢复，严禁对挂载运行中的生产库直接覆盖导入。

---

## 七、备份与恢复

### 7.1 全量一致性备份

K8s + PostgreSQL 站点的数据由 **数据库（含关系表与 JuiceFS 数据块）+ 宿主机独立工作区 `workspaces/` + 站点密钥配置** 共同组成。**仅备份 PostgreSQL 数据库会丢失用户 `/workspace` 下的项目文件与工作区技能！**

建议使用内置备份脚本在低峰停写窗口执行完整备份（输出目录必须位于 `$SITE_ROOT` 之外且尚不存在）：

```bash
sudo bash multi-user/helm/offline/backup-pg.sh dsh-pg /baoyu_ss_data/dsh-backups/dsh-pg-$(date +%Y%m%d-%H%M%S) dsh
```

备份目录（权限 `0700`）产物清单与核验方式：

| 备份文件 | 内容 |
|---|---|
| `dsh.dump` | `pg_dump -Fc -d dsh` 自定义格式全库转储（含 `dsh.*` 业务表与 `public.jfs_*` JuiceFS 文件块） |
| `roles.sql` | `pg_dumpall --roles-only` 数据库角色与权限（含 `dsh_portal`、`dsh_volume`、`dshu_*`） |
| `workspaces/` | `rsync -aH` 同步并二次校验一致性的宿主机 `$SITE_ROOT/workspaces/` 全量副本 |
| `secrets.yaml` | 命名空间内 TLS 证书、门户数据库连接串、`dsh-postgresql` 密码 Secret |
| `volume.env` | 宿主机 JuiceFS 挂载服务密钥环境文件 |
| `site.yaml` / `pg-server.yaml` / `*.history` | 当前 Helm Release 完整生效配置与历史版本 |
| `counts.txt` / `SHA256SUMS` | `账号数|会话数|事件数` 基线与核心备份文件 SHA-256 校验清单 |

备份完成后可执行只读校验：

```bash
sudo sh -c 'cd "$1" && sha256sum -c SHA256SUMS && cat counts.txt' sh /baoyu_ss_data/dsh-backups/<备份目录>
```

### 7.2 恢复与异机迁移原则

1. **禁止在线覆盖**：JuiceFS FUSE 挂载运行期间，严禁直接对正在挂载的 `dsh` 数据库执行 `DROP` 或覆盖式 `pg_restore`，否则会导致 FUSE 元数据错乱。
2. **标准恢复流程**（建议在全新命名空间或隔离节点演练确认后再切换入口）：
   - 在目标节点准备相同目录结构 `$SITE_ROOT`，恢复 `volume.env` 与 `workspaces/`（保留 UID/GID `1000:1000`）；
   - 创建目标命名空间并恢复 `secrets.yaml` 中的 Secret，拉起 `pg-server`（`postgres-0`）；
   - 先导入 `roles.sql` 恢复数据库角色，再使用 `pg_restore --single-transaction --exit-on-error -U postgres -d dsh < dsh.dump` 恢复数据库；
   - 启动宿主机 `<namespace>-volume.service` 挂载 JuiceFS，确认 `mountpoint $SITE_ROOT/pgdata-mount` 正常且存在 `site/.dsh-pg-volume`；
   - 比对数据库中 `dsh.accounts`、`dsh.chat_sessions`、`dsh.chat_events` 记录数与 `counts.txt` 一致后，执行 `helm upgrade --install` 拉起 `dsh-portal`。

---

## 八、健康检查与审计

| 检查项 | 执行命令 | 正常标准 |
|---|---|---|
| 门户容器内健康探针 | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node -e "fetch('http://127.0.0.1:3100/_dsh/health').then(r=>process.exit(r.ok?0:1))"` | 退出码为 `0` |
| 外部 HTTPS 入口 | `curl -sk https://<节点IP>:<nodePort>/_dsh/health` | 返回 `{"ok":true,...}` |
| JuiceFS 宿主机挂载 | `sudo systemctl is-active dsh-pg-volume && sudo mountpoint /data/chenqy/dsh-pg/pgdata-mount` | 输出 `active` 与 `is a mountpoint` |
| 核心业务表计数 | `DB=$(sudo docker ps -q --filter label=io.kubernetes.pod.namespace=dsh-pg --filter label=io.kubernetes.container.name=postgres)`<br>`sudo docker exec "$DB" psql -X -U postgres -d dsh -Atc "select (select count(*) from dsh.accounts), (select count(*) from dsh.chat_sessions), (select count(*) from dsh.chat_events)"` | 输出 `账号数\|会话数\|事件数` |
| 账号与实例总览 | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs list` | 列出所有账号槽位与实例状态 |
| 近期审计流水 | `sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs audit --limit 50` | 按时间输出登录、变更、发布记录 |
| 升级前后数据核对 | `sudo python3 -IBu ./verify-events.py --namespace dsh-pg <升级备份目录>` | 退出码 `0`（完全一致）或 `2`（仅连续追加事件） |

审计事件涵盖登录成功/失败、验证码校验、账号增删改、口令重置、会话吊销、工作台实例启停与升级、平台技能/MCP/智能体发布与回滚；审计表（`dsh.audit`）仅记录操作账号与结果码，不记录任何口令或密钥明文。

---

## 九、常见故障排查

| 故障现象 | 常见原因 | 排查与处理方式 |
|---|---|---|
| 登录后仍提示手动填写模型 Key | `secrets/vllm.key` 缺失/权限不对、创建实例后才补文件未重挂载，或用户手工存过错误 Key | 按 [3.5](#35-登录后仍提示填-key-的排查) 核查文件（`1000:1000`、`0400`）与 Pod 挂载，执行 `userctl.mjs instance <用户名> restart`；必要时清理用户 `home/.credentials.yaml` |
| 工作台接口或知识库操作返回 `403` | 浏览器缓存了旧版页面，或入口协议/域名/`cookiePrefix` 与 Nginx 注入的 `dsh-portal-csrf-cookie` 不匹配 | 先按 `Ctrl+F5` 强制刷新浏览器；核对 `values-*.yaml` 的 `publicOrigin`（须与浏览器地址栏完全一致）及 `postgres.cookiePrefixes`，切勿关闭 CSRF 校验 |
| 账号登录后一直卡在“启动中” | 工作台 Pod 处于 `Pending`、`ImagePullBackOff` 或启动超时 | 执行 `sudo kubectl -n dsh-pg get pods` 与 `describe pod` 查看原因；检查 `kubectl logs deploy/dsh-dsh-u-<槽位> -c dsh` 与门户日志 |
| 门户 Pod 报错退出：`Another portal owns this PostgreSQL database` | 同一 PostgreSQL 库连接了两个门户实例，或旧门户连接尚未释放咨询锁 | 确认未在两个命名空间复用同一数据库；单门户滚动异常时检查 `postgres-0` 中 `pg_locks` 残留连接 |
| 门户日志报 `缺少已有账号的工作区`（`StorageError`） | 已有 `cordis.patch.yml` 的存量账号在宿主机 `$SITE_ROOT/workspaces/<uuid>/workspace` 目录缺失 | 系统为防止空目录静默覆盖而拒绝启动该账号；检查宿主机节点磁盘挂载并从最近备份恢复对应 `workspaces/<uuid>` |
| 旧对话打不开附件、看不到个人技能或项目文件 | JuiceFS 卷掉线、工作区未随库恢复，或文件原本写在 `/tmp` 已被重建清空 | 检查 `systemctl status <namespace>-volume`、`mountpoint` 及 `$SITE_ROOT/workspaces/<uuid>/workspace`；`/tmp` 下未及时迁出的临时文件随 Pod 重建清空 |
| 增量脚本预检报“配置漂移”或“自定义 Nginx 配置” | 线上手工 `kubectl edit` 改过 `dsh-nginx` ConfigMap 或 Deployment，与 Helm 记录不一致 | 对比线上 ConfigMap 与 `values-*.yaml`，将现场定制合并回配置与打包基线后再重新生成增量包 |
| 实例报 `MISSING_CREDENTIAL` | `vllm.key` 未挂载或为空 | 内网网关免鉴权时写入 `internal` 到 `/local_data/dsh/secrets/vllm.key`（`1000:1000`、`0400`），重启工作台实例 |
| `kubectl exec` 或 `kubectl logs` 返回 `Unauthorized` | 节点 API Server 访问 kubelet 证书/鉴权限制 | 登录宿主机用 `sudo docker ps --filter label=io.kubernetes.pod.namespace=dsh-pg` 找到对应容器，改用 `sudo docker exec` / `sudo docker logs` |
| 节点磁盘空间告警 | 旧更新备份、工作区大文件或废弃镜像堆积 | 用 `sudo df -h $SITE_ROOT /tmp` 与 `sudo docker system df` 定位；**严禁执行 `docker system prune`**（离线环境会误删基础镜像与回滚镜像），确认不再需要后按指定备份目录或指定旧镜像 Tag 逐个清理 |

---

## 十、版本记录

| 版本 / 阶段 | 日期 | 主要变更 |
|---|---|---|
| K8s 离线增量一键打包版 | 2026-12-15 | 新增 [`make-update.sh`](make-update.sh) / [`make-update.cmd`](make-update.cmd) 支持从工作树一键生成离线单文件增量包；自动离线构建镜像、升级前全量备份、主目录补存与事件一致性核验；完善 Kubernetes + PostgreSQL 版运维手册 |
| Helm + PostgreSQL 持久化版 | 2026-12 | 部署架构由单机 Docker 升级为 Helm + Kubernetes + PostgreSQL 17 + JuiceFS；账号、会话、聊天事件与审计入库并启用 RLS 行级隔离；Nginx 通过 `/_dsh/auth` 动态路由免手工刷新；补齐 `/home/node`（`user-home`）与独立 `workspaces` 持久化及文件预览、CSRF 修复 |
| `20261207`（Docker 基线版） | 2026-12-07 | 平台统一模型 Key（自动补齐 `apiKeyEnv`）；镜像内置 WeKnora 警用知识库插件（按账号独立配置）；开启个人技能根目录与发布审批；镜像预装 `python-docx` / `python-pptx` / `openpyxl`；内置 CSS Anchor Positioning 兼容层（支持 Chrome 75+） |
