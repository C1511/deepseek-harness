# 智能体平台多用户部署方案（评审稿）

> 状态：方案评审稿，尚未修改 `src/` 下的 DSH 代码。
> 说明：当前工作区没有 `.git`，无法按“先建分支”的流程操作。接上仓库后建议分支名：`feat/multi-user-portal`。本文件位于 `multi-user/`，与 DSH 源码隔离。

## 1. 目标与边界

### 1.1 目标

- 50 个固定用户，每人一个独立 DSH 实例，独立 `DSH_HOME` 与工作目录。
- 统一入口：浏览器访问 `https://<平台域名>/`，登录后进入 `/u/<用户名>/`。
- 登录页、账号体系、会话、审计由我们实现；DSH 保持单用户进程模型，不做多租户改造。
- 模型使用内网 vLLM，共享服务端 Key，不做用户计量。
- 部署在公安政务内网，x86_64，离线环境，无外网 CDN/字体/遥测。

### 1.2 非目标

- 不做 DSH 内部多用户改造。
- 不做用户计费/配额计量。
- 不在第一期做管理员 Web 后台（先 CLI）。
- 不在第一期做空闲回收（先常驻）。

## 2. 已确认的决策

| 决策 | 取值 |
|---|---|
| 路由形态 | 路径前缀 `/u/<用户名>/` |
| 实例数量 | 50 个固定槽位 |
| 实例策略 | 50 常驻（已实测，内存充足） |
| 登录方式 | 自建账号口令 + 验证码，无 SSO |
| 模型 Key | 内网 vLLM 共享 Key，服务端注入 |
| CPU 架构 | x86_64 |
| 品牌名称 | 智能体平台 |
| 登录页风格 | 政务深蓝 + 灰白，中性占位稿 |

## 3. 总体架构

```
浏览器
  │ HTTPS
  ▼
dsh-nginx（独立容器，host 网络，TLS、静态路由、auth_request）
  ├─ /                → dsh-portal:3100（登录页/会话/启动页/错误页）
  ├─ /_dsh/*          → dsh-portal:3100（launch/auth/status/error）
  └─ /u/<用户名>/*    → 127.0.0.1:(31100+槽位)（该用户的 DSH 实例）

dsh-portal（控制面容器，host 网络，仅监听 127.0.0.1:3100）
  ├─ 账号、口令、会话、CSRF、验证码、限流、审计（JSON + JSONL）
  ├─ 槽位/容器生命周期（Docker API）
  ├─ 从容器日志读取 DSH 进程 token
  ├─ 服务端换取 DSH Cookie（token 不进浏览器 URL）
  └─ 生成 nginx 用户路由文件

DSH 容器（数据面，每用户一个）
  ├─ 独立 DSH_HOME：/local_data/dsh/users/<uuid>/home
  ├─ 独立工作目录：/local_data/dsh/users/<uuid>/workspace
  └─ 绑定容器 IP:8082，宿主 127.0.0.1:(31100+槽位) 发布
```

关键点：

- **nginx 只做转发，不拉起容器**；拉起、健康检查、token 换取由 `dsh-portal` 完成。
- **固定槽位 + 静态 nginx 路由**，不引入 Redis/动态 upstream/OpenResty。
- **DSH 仍保留自己的 token/cookie 认证**，作为第二道门；门户会话是第一道门。

### 3.1 nginx 放哪里，与 DSH 隔离无关

无论 nginx 在宿主还是容器里，**DSH 永远是“每个用户一个容器”**，不需要改 DSH 做多租户隔离。nginx 的位置只影响它如何找到 DSH 容器：

| nginx 形态 | 上游地址 | DSH 端口 | 说明 |
|---|---|---|---|
| 宿主 nginx | `127.0.0.1:311xx` | 发布到宿主回环 | 需要宿主机安装 nginx |
| 容器 nginx + host 网络 | `127.0.0.1:311xx` | 同上 | 行为等同宿主 nginx，**已采用** |
| 容器 nginx + bridge 网络 | `dsh-u-17:8082`（同一 `dsh-net`） | 不发布，绑容器 IP | 需要 Docker DNS/静态 IP，耦合更高 |

**已定：Nginx 作为独立容器 `dsh-nginx` 部署，使用 host 网络**，与 `dsh-portal` 在同一个 compose 文件中管理。DSH 端口仍只发布到宿主回环，宿主机不需要安装 nginx。配置放在 `/local_data/dsh/nginx/` 下并只读挂载进容器；部署、路由发布、证书更换、升级与排障的固定流程见 [`nginx/README.md`](nginx/README.md)。

如果 nginx 团队只能用 bridge 容器，就加入 `dsh-net`、按容器名访问，DSH 侧只是启动参数不同，隔离模型不变。

## 4. 槽位与数据布局

### 4.1 槽位

| 项 | 规则 |
|---|---|
| 槽位号 | 1–50（可扩展） |
| 宿主端口 | `31100 + 槽位`（31101–31150） |
| 容器名 | `dsh-u-<槽位>` |
| 网络 | `dsh-net`（bridge，仅 DSH 容器） |
| 标签 | `dsh.managed=true`、`dsh.user=<用户名>`、`dsh.slot=<槽位>` |

用户名使用 `[a-z0-9_-]{3,32}`，小写，路径安全；URL 和 nginx location 都用它。槽位与用户名解耦，改用户名不影响槽位。

### 4.2 数据目录

| 宿主路径 | 容器路径 | 用途 | 权限 |
|---|---|---|---|
| `/local_data/dsh/users/<uuid>/home` | `/var/lib/dsh` | 会话、设置、凭据、技能、运行时 | `0700`，uid/gid 1000 |
| `/local_data/dsh/users/<uuid>/workspace` | `/workspace` | 用户工作文件 | `0700`，uid/gid 1000 |
| `/local_data/dsh/gateway` | — | 账号/会话文件、密钥、审计 | `0700`，portal 用户 |
| `/local_data/dsh/secrets` | 按需挂载 | vLLM Key 等 | `0400`，uid 1000 |
| `/local_data/dsh/pnpm-store` | `/opt/pnpm-shared` | 共享 pnpm store（可选） | 可读写 |

- 用 **bind mount** 而不是 Docker named volume：便于备份、配额、排障，也避免 named volume 首次创建为 root 导致 `node` 用户不可写。
- 卷按用户 UUID 命名，不按槽位；槽位复用不会串数据。
- 每个用户目录做磁盘配额（xfs project quota 或独立卷），防止单个用户打满磁盘。

### 4.3 数据文件（JSON + JSONL）

MVP 用零依赖 JSON 存储，避免 SQLite 原生依赖，50 人规模足够：

| 文件 | 内容 |
|---|---|
| `gateway/users.json` | 账号、口令哈希、角色、槽位、状态 |
| `gateway/sessions.json` | 会话、过期时间、IP/UA、吊销状态 |
| `gateway/audit.jsonl` | 追加写审计日志 |
| `gateway/secret` | 会话/Captcha 签名密钥（0600） |
| `gateway/admin.token` | 管理 API 令牌（0600） |

- 原子写：临时文件 + `fsync` + `rename`；portal 单进程内串行写。
- CLI 不直接改文件，统一走 portal 的管理 API（127.0.0.1:3101），避免文件竞态。
- `instances` 状态以 Docker 为准，portal 内存缓存 + 启动时对账。
- DSH 进程 token **不落盘**，只放内存；portal 重启后从容器日志重新读取。

## 5. 账号与登录

### 5.1 账号

- 角色：`user`、`admin`。
- 账号由管理员通过 CLI 创建：`userctl add <name> --display "张三"`。
- 首次登录强制改密；口令策略：≥10 位，至少 3 类字符，拒绝常见弱口令。
- 口令哈希：`crypto.scrypt`（N=2^15, r=8, p=1，64 字节），随机盐，timing-safe 比较。
- 禁用账号：停止容器、吊销全部会话、保留数据。
- 删除账号：先禁用，归档数据，再删除容器与目录，最后释放槽位。

### 5.2 会话

- Cookie：`dsh_portal_session`，值为 `sessionId.hmac`，`HttpOnly; Secure; SameSite=Lax; Path=/`。
- 服务端 `sessions` 表保存会话；支持管理员强制下线、空闲超时、绝对超时。
- 默认：空闲 2 小时、绝对 12 小时（可配置）。若等保要求 30 分钟空闲，需要增加客户端心跳（见 15 节待确认）。
- 改密/禁用时 `pwd_ver` 递增并吊销全部会话。
- CSRF：`dsh_csrf` Cookie + 表单隐藏字段，双提交校验；登出仅接受 POST。
- 验证码：服务端生成 SVG（建议 `svg-captcha`，纯 JS），5 分钟有效，失败后刷新；验证码不是主要防线，账号/IP 锁定才是。
- 登录限流：账号 5 次/15 分钟锁定；IP 20 次/15 分钟；失败提示统一为“用户名或密码错误”。

### 5.3 登录流程

```
GET /login
  → 登录页（CSRF、验证码）
POST /login
  → 校验口令 + 验证码 + 限流
  → 建会话，Set-Cookie
  → 302 /_dsh/launch?next=/u/<user>/
GET /_dsh/launch
  → 校验会话；next 的用户必须等于会话用户
  → 确保实例 READY（未启动则启动，渲染启动页）
  → 服务端用 DSH token 换取 DSH Cookie（见 7.3）
  → 302 /u/<user>/，同时下发 DSH Cookie
```

## 6. 访问鉴权（关键安全设计）

### 6.1 nginx auth_request

每个 `/u/<user>/` 请求先走 `/_dsh/auth`：

- 无门户会话 → 401（nginx 跳登录）。
- 会话用户 ≠ 路径中的用户 → 403（nginx 跳无权限页）。
- 会话有效且用户匹配 → 204。

`/_dsh/auth` 必须拿到原始 URI 才能做路径用户校验：

```nginx
proxy_set_header X-Original-URI $request_uri;
```

**这一条不能省。** 否则任何已登录用户只要拿到别人的 `/u/alice/` URL（或 token），就能访问别人的实例。

### 6.2 DSH 自己的认证

- 门户会话通过后，DSH 仍校验自己的签名 Cookie。
- DSH Cookie 绑定公网 Host（nginx 保留 `Host`），实例之间签名密钥不同，互相拒绝。
- DSH 的 token 只在容器日志里出现，portal 读取后**服务端**换取 Cookie，不把 token 放进浏览器 URL。

### 6.3 防止跨用户

- `/u/<user>/` 路径用户必须等于会话用户（6.1）。
- `/_dsh/launch?next=` 的 `next` 必须等于会话用户自己的 `/u/<user>/`。
- 容器之间默认不允许互访（见 12.3）；即使能访问，DSH 无有效 Cookie 也会 401。

## 7. 实例生命周期与 token 交接

### 7.1 状态机

```
STOPPED → CREATING → STARTING → READY
                    ↘ FAILED（重试/人工介入）
READY → STOPPING → STOPPED
READY → UNHEALTHY → STARTING（自动重启，指数退避）
```

### 7.2 启动与就绪

1. portal 调 Docker API 创建/启动容器（固定槽位、固定端口、挂载该用户目录）。
2. 轮询容器日志，匹配 `dsh web: <url>` 行；该行由 DSH 在 Loader 就绪后打印。
3. 从 URL 中取出 `token`，缓存到内存（按用户）。
4. 用 `GET http://127.0.0.1:<port>/` 做健康探测，期望 401（说明服务已监听）。
5. 标记 READY，更新 `instances`。

超时（默认 120 秒）未出现 token 行 → 标记 FAILED，展示错误页，保留日志供排障。

### 7.3 服务端换取 DSH Cookie（推荐）

不把 token 交给浏览器，避免 URL/历史/日志泄露：

```
portal → GET http://127.0.0.1:<port>/?token=<token>
         Host: <公网 authority>
       ← 303 + Set-Cookie: dsh-auth-...
portal → 302 /u/<user>/
         Set-Cookie: <原样转发，追加 Secure>
浏览器 → GET /u/<user>/（携带 DSH Cookie）
```

要点：

- 请求路径必须是 `/`（DSH 的 token 交换只接受根路径）。
- `Host` 必须是公网 authority，DSH 才能把 Cookie 绑定到公网域名。
- portal 不跟随 303，只取 `Set-Cookie`；丢弃响应体。
- token 交换只在服务端发生，不会出现在浏览器地址栏。
- 如果 portal 与 DSH 容器不在同一网络命名空间，把 `127.0.0.1:<port>` 换成容器 IP:8082；本方案 MVP 的 portal 使用 host 网络，因此可直接走宿主回环端口。
- 如果 DSH 返回 401/无 Cookie：重新读日志；仍失败则重启容器并重试一次。

### 7.4 容器重启/崩溃

- 容器重启后 DSH 进程 token 变化，旧 Cookie 失效。
- portal 监听 Docker events（`start`/`die`），重新读日志、更新 token。
- 用户下一次请求：DSH 401 → nginx `error_page 401` → `/_dsh/launch` → portal 重新换 Cookie → 302 回原路径。
- 不要求用户重新输入账号密码（门户会话仍有效）。

### 7.5 健康检查与对账

- 每 30 秒：Docker 状态 + HTTP 探测；连续 3 次失败标记 UNHEALTHY 并重启（退避）。
- portal 启动时按 `dsh.managed=true` 标签对账：缺失的容器重建，多余的标记；重新读取运行中容器的 token。
- 常驻模式下不做空闲回收；保留管理员手动 stop/start。

## 8. HTTP 接口契约

### 8.1 浏览器接口（经 nginx）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/` | 已登录 → 302 到 `/_dsh/launch`；未登录 → 登录页 |
| GET | `/login` | 登录页（已登录则跳转） |
| POST | `/login` | 表单登录；成功 302 到 launch |
| POST | `/logout` | CSRF 校验；吊销会话；302 到 `/login` |
| GET | `/captcha.svg` | 生成验证码，设置短期 Cookie，`no-store` |
| GET | `/_dsh/launch?next=/u/<user>/` | 确保实例、换 Cookie、302 到实例 |
| GET | `/_dsh/status?next=/u/<user>/` | 启动页轮询：`{state, retryAfterMs}` |
| GET | `/_dsh/error?type=expired\|denied\|server` | 错误页 |
| GET | `/_dsh/ping` | 可选：会话心跳（严格空闲超时需要） |

### 8.2 内部接口（仅 127.0.0.1，nginx internal）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/_dsh/auth` | nginx auth_request；204/401/403 |
| GET | `/_dsh/health` | 存活探针；不对外 |

### 8.3 错误码

| 错误码 | 场景 | 页面 |
|---|---|---|
| `AUTH-401` | 会话失效/过期 | 登录失效 |
| `AUTH-403` | 账号无权限/跨用户访问 | 无权限 |
| `AUTH-423` | 账号锁定 | 登录页提示 |
| `SVC-503` | 实例启动失败/服务不可用 | 服务异常 |
| `SYS-500` | 未预期错误 | 通用错误 |

## 9. 容器规范

### 9.1 启动命令（portal 生成）

```bash
docker run -d \
  --name dsh-u-17 \
  --restart unless-stopped \
  --stop-timeout 30 \
  --network dsh-net \
  -p 127.0.0.1:31117:8082 \
  -v /local_data/dsh/users/<uuid>/home:/var/lib/dsh \
  -v /local_data/dsh/users/<uuid>/workspace:/workspace \
  -v /local_data/dsh/secrets/vllm.key:/run/secrets/vllm.key:ro \
  --workdir /workspace \
  --memory 1.5g --cpus 1.5 --pids-limit 512 \
  --security-opt no-new-privileges:true \
  --cap-drop ALL \
  --tmpfs /tmp:rw,exec,size=512m \
  --log-driver local --log-opt max-size=20m --log-opt max-file=3 \
  -e DSH_HOME=/var/lib/dsh \
  -e DSH_PATCH_ENABLED=0 \
  -e DSH_TELEMETRY_DISABLED=1 \
  -e DSH_PRODUCT_TELEMETRY_DISABLED=true \
  -e DSH_BROWSER_TABS_DISABLED=true \
  -e DSH_PLUGIN_MARKET_DISABLED=true \
  -e DSH_PUBLIC_URL=https://<平台域名>/u/<user>/ \
  -e DSH_TRUSTED_HOST=<平台域名> \
  -e NODE_OPTIONS=--max-old-space-size=1024 \
  --label dsh.managed=true --label dsh.user=<user> --label dsh.slot=17 \
  dsh-zhongyou:<version>
```

- 端口固定：`31100 + 槽位`；只发布到宿主 `127.0.0.1`。
- 容器内 DSH 绑定容器 IP，不是 `0.0.0.0`，也不是容器内 `127.0.0.1`。
- 资源限制按实测调整；`--memory` 略高于 `--max-old-space-size`，留出原生内存。
- `--cap-drop ALL` 需实测 shell 工具是否依赖 capability；如异常改为只 drop 高危项。

### 9.2 镜像入口脚本改动

当前镜像以 `tsx` 源码直启，且 `--host` 写死。改为：

```sh
#!/usr/bin/env bash
set -euo pipefail

# 1. 绑定地址：容器 IP（DSH 拒绝 0.0.0.0）
if [ -z "${DSH_BIND_HOST:-}" ]; then
  DSH_BIND_HOST="$(hostname -i 2>/dev/null | awk '{print $1}')"
fi
if [ -z "${DSH_BIND_HOST}" ]; then
  echo "[entrypoint] cannot resolve container IP" >&2
  exit 1
fi

# 2. 密钥从只读文件注入，避免 docker inspect 泄露
if [ -r /run/secrets/vllm.key ]; then
  export HZ_VIBECODING_API_KEY="$(cat /run/secrets/vllm.key)"
fi

# 3. 共享 pnpm store（可选）
if [ -d /opt/pnpm-shared ]; then
  pnpm config set store-dir /opt/pnpm-shared --global >/dev/null 2>&1 || true
fi

# 4. 用构建产物启动，工作目录由 docker --workdir 指定
exec node /opt/dsh-src/apps/cli/lib/bin.js web \
  --no-open \
  --host "${DSH_BIND_HOST}" \
  --port "${DSH_PORT:-8082}" \
  --public-url "${DSH_PUBLIC_URL}" \
  --trusted-host "${DSH_TRUSTED_HOST}"
```

- 去掉运行期 app-patch 重建；补丁在镜像构建时打进去。
- 去掉 pnpm store 播种（多用户会各复制一份几 GB）；改用共享 store 卷。
- 保留 `exec`，确保 SIGTERM 能优雅停机。

### 9.3 DSH profile 配置（镜像内烤入）

```yaml
# 工作区默认目录：容器内 /workspace
# 新建 Workspace 会落在 /workspace/deepseek-harness/<默认目录> 下
- id: workspace-controller
  config:
    documentsDirectory: /workspace

# 内网模型
- id: llm-pi-ai
  config:
    providers:
      hz-vibecoding:
        apiKeyEnv: HZ_VIBECODING_API_KEY
        api: openai-completions
        baseURL: http://<vllm 网关>/v1
        models: [...]

# 关闭公网/账号相关能力
- id: deepseek-account
  disabled: true
- id: llm-deepseek-account
  disabled: true
- id: ui-settings-account
  disabled: true
- id: ui-account-notifications
  disabled: true
- id: plugin-market
  disabled: true
- id: ui-plugin-market
  disabled: true
- id: session-log-deepseek
  config:
    enabled: false
```

### 9.4 portal 运行方式（MVP）

控制面本身也做成容器，使用 host 网络，只监听回环，便于直接访问 DSH 的宿主回环端口：

```bash
docker run -d \
  --name dsh-portal \
  --restart unless-stopped \
  --network host \
  -v /local_data/dsh:/local_data/dsh \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e HOST=127.0.0.1 -e PORT=3100 \
  -e DSH_DATA_ROOT=/local_data/dsh \
  -e DSH_IMAGE=dsh-zhongyou:<version> \
  -e PUBLIC_ORIGIN=https://<平台域名> \
  dsh-portal:<version>
```

- host 网络 + docker.sock 权限很高，仅限专用宿主、仅本机可达；生产加固时把 docker.sock 换成 docker-socket-proxy，并限制到容器创建/启动/停止/日志/事件。
- 若坚持不挂 docker.sock，portal 改为宿主 systemd 服务，使用专用账号加入 docker 组，其余逻辑不变。
- 镜像基础用 `node:26-bookworm-slim`，零原生依赖，便于离线分发。

### 9.4.1 Nginx 运行方式

Nginx 是同一 compose 文件里的 `nginx` 服务，容器名 `dsh-nginx`：

- 官方稳定版镜像 `nginx:1.30.8`（版本 ≥ 1.25.1，配置使用 `http2 on`），`network_mode: host`，占用宿主机 80/443。
- 只读挂载 `/local_data/dsh/nginx/` 下的 `nginx.conf`、`conf.d/`、`snippets/`、`tls/`。`conf.d` 整目录覆盖，镜像自带的默认站点不生效。
- 访问日志和错误日志写入容器标准输出，用 `docker logs dsh-nginx` 查看。
- `deploy.sh` 负责启动：配置先写入暂存目录并用 Nginx 镜像执行 `nginx -t`，通过后才覆盖线上文件，再启动或 reload。
- 操作入口：首次部署与修改配置用 `deploy/deploy.sh`，账号变更用 `scripts/apply-routes.sh`，更换证书用 `scripts/update-tls.sh`。

### 9.5 镜像构建检查项

- 确认构建产物包含 `apps/cli/lib/bin.js`（入口脚本用它启动，不再走 tsx）。
- 确认 `apps/web/dist` 存在且品牌档为 gov。
- 确认镜像内 `/opt/dsh-src` 属主为 `node`，但用户改坏只影响自己的容器层。
- 确认 `--cap-drop ALL` 后 shell 工具、git、ssh、python 等仍可用；若不可用，退回只 drop 高危 capability。

## 10. 品牌“智能体平台”落地

| 位置 | 改动 |
|---|---|
| 浏览器标题 | 新增构建档，`DSH_CLIENT_TITLE=智能体平台` |
| 侧栏标志/名称 | 新增 `gov` 品牌档或独立品牌包；不复用“盅友”档 |
| PWA 名称/图标 | `apps/web/vite.config.ts` 中新增 gov 分支，替换图标 |
| 首页动画 | 去掉点击鲸鱼动画；首页标语改为正式文案 |
| 登录页/启动页/错误页 | 使用 `design/` 下的静态稿，由 portal 渲染 |
| 登录页背景 | `portal/assets/login_bg.mp4` 循环播放作全页背景，经 `/assets/` 同源下发；画面压成深蓝基调，静态稿 `design/login-preview.html` 同步 |
| 账号/充值入口 | 关闭（见 9.3） |

实现路径（建议）：

1. 在 `scripts/client-build-environment.ts` 增加 `gov` 档：
   `{ DSH_CLIENT_BUILD_PROFILE: 'gov', DSH_CLIENT_TITLE: '智能体平台' }`。
2. 在 `packages/client/ui-brand-official` 增加 `gov` 的 mark/name 组件（正式 Logo 预留），不注册鲸鱼动画。
3. 在 `apps/web/vite.config.ts` 的 manifest 改写里增加 gov 的名称/图标。
4. 在 `ui-conversation` 的 `is盅友` 判断中增加 gov，或去掉首屏标语。
5. 构建镜像时使用 `DSH_BUILD_CLIENT_PROFILE=gov`。

## 11. nginx 契约（给负责 nginx 的同学）

nginx 以容器 `dsh-nginx` 运行。本节路径均为容器内路径，对应宿主机 `/local_data/dsh/nginx/`；实际的配置文件是 `nginx/` 目录下的 `dsh.conf`、`dsh-http.conf`、`snippets/dsh-proxy.conf` 和 `scripts/routes.mjs` 生成的路由。

### 11.1 路由

- `/`、`/login`、`/logout`、`/captcha.svg`、`/_dsh/*` → `127.0.0.1:3100`
- `/assets/*` → `127.0.0.1:3100`（门户素材，目前只有登录页背景视频；缓存策略由门户按内容版本下发）
- `/u/<user>/*` → `127.0.0.1:(31100+槽位)`，**剥掉前缀**
- 未定义的用户 → 404

### 11.2 每个用户的 location（由脚本生成）

```nginx
location = /u/alice { return 301 /u/alice/$is_args$args; }

location = /u/alice/ {
    auth_request /_dsh/auth;
    proxy_pass http://127.0.0.1:31101/;
    include /etc/nginx/snippets/dsh-proxy.conf;
    proxy_intercept_errors on;
    add_header Cache-Control "no-store" always;
    error_page 401 = @dsh_relaunch;
    error_page 403 = @dsh_forbidden;
    error_page 502 503 504 = @dsh_starting;
}

location = /u/alice/index.html {
    auth_request /_dsh/auth;
    proxy_pass http://127.0.0.1:31101/index.html;
    include /etc/nginx/snippets/dsh-proxy.conf;
    proxy_intercept_errors on;
    add_header Cache-Control "no-store" always;
    error_page 401 = @dsh_relaunch;
    error_page 403 = @dsh_forbidden;
    error_page 502 503 504 = @dsh_starting;
}

location /u/alice/ {
    auth_request /_dsh/auth;
    proxy_pass http://127.0.0.1:31101/;
    include /etc/nginx/snippets/dsh-proxy.conf;
    proxy_intercept_errors on;
    error_page 401 = @dsh_relaunch;
    error_page 403 = @dsh_forbidden;
    error_page 502 503 504 = @dsh_starting;
}

# API / WebSocket：401/502 原样返回，不重定向成 HTML
location ~ ^/u/alice/(api/.*)$ {
    auth_request /_dsh/auth;
    rewrite ^/u/alice/(.*)$ /$1 break;
    proxy_pass http://127.0.0.1:31101;
    include /etc/nginx/snippets/dsh-proxy.conf;
}
```

`proxy_intercept_errors on;` 不能省：没有它，实例返回的 401/403/502 会直接交给浏览器，各 location 里的 `error_page` 跳转不会触发。

### 11.3 公共片段

```nginx
# /etc/nginx/snippets/dsh-proxy.conf
proxy_http_version 1.1;
proxy_set_header Host $http_host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_buffering off;
proxy_request_buffering off;
proxy_read_timeout 3600s;
proxy_send_timeout 3600s;
```

### 11.4 鉴权与错误跳转

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

location = /_dsh/auth {
    internal;
    proxy_pass http://127.0.0.1:3100/_dsh/auth;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header Host $http_host;
    proxy_set_header X-Original-URI $request_uri;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location @dsh_relaunch { return 302 /_dsh/launch?next=$uri; }
location @dsh_forbidden { return 302 /_dsh/error?type=denied; }
location @dsh_starting { return 302 /_dsh/launch?next=$uri; }
```

### 11.5 其他必须项

- `client_max_body_size 300m;`（DSH `/api` 默认上限 300MiB）。
- `proxy_buffering off;`（SSE/流式输出）。
- WebSocket upgrade（`/api/remote.mux`）。
- `auth_request` 对 WebSocket upgrade 的生效范围取决于 nginx 版本，上线前必须用真实 WS 验证；若不生效，改为在 WS 握手时校验门户签发的短期 ticket，或仅依赖 DSH Cookie + 页面加载时的会话校验。
- HTML 响应 `Cache-Control: no-store`（插件 boot manifest 会随重启变化）。
- 覆盖 `X-Forwarded-For`，不要用 `$proxy_add_x_forwarded_for`，防止伪造绕过登录限流。
- 访问日志对 `/u/` 只记录 `$uri`，不记录 query（避免潜在 token/参数泄露）。
- TLS 1.2/1.3、HSTS、`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`。
- 安全响应头统一放在 `snippets/dsh-security-headers.conf`。Nginx 的 `add_header` 不与上层合并：任何定义了 `add_header` 的 location（验证码、`/_dsh/`、`/u/<用户>/` 等）必须显式 include 该文件，否则 HSTS/nosniff/X-Frame-Options/Referrer-Policy 会丢失。

## 12. 安全与合规

### 12.1 账号与会话

- 口令 scrypt，禁止明文/可逆存储。
- 首次登录改密；口令复杂度；登录失败锁定；验证码。
- 会话 HttpOnly + Secure + SameSite=Lax；改密/禁用即吊销。
- 管理员强制下线；审计登录/登出/失败/锁定。

### 12.2 审计

- 记录：登录成功/失败、登出、改密、账号增删禁用、实例启动/停止/重启、launch、跨用户访问拒绝。
- 字段：时间、用户、IP、UA、动作、目标、结果、错误码。
- 不记录口令、验证码、DSH token、完整带 token 的 URL。
- 留存 ≥6 个月；数据库 + JSONL 双写；每日轮转；可送 syslog。

### 12.3 容器与网络

- 仅 `127.0.0.1` 发布端口，公网只经 nginx。
- DSH 容器之间默认禁止互访（DOCKER-USER 链或独立网络），只允许访问 vLLM 网关、DNS、NTP。
- 容器非 root、`no-new-privileges`、`cap-drop ALL`、pids/memory/cpu 限制。
- `/opt/dsh-src` 在每个容器自己的可写层里，用户改坏只影响自己；重建容器后系统级改动丢失。
- Docker socket 风险：portal 需要 Docker API。MVP 让 portal 以 host 网络运行并挂载 docker.sock（仅专用宿主、仅本机可达）；生产加固时换成 docker-socket-proxy，限制到容器创建/启动/停止/日志/事件，并在方案评审中确认接受剩余风险。

### 12.4 数据

- 用户目录 0700，属主 uid 1000；禁止给 portal 加读 ACL。
- 磁盘/卷加密（如等保要求）；备份加密；备份保留策略。
- 共享 vLLM Key 对用户 agent 可见（agent 以同一 uid 运行，能读环境变量/密钥文件）；这是共享 Key 模式的固有限制，需在方案中明确。

### 12.5 等保（MVP 暂不展开）

MVP 目标是“先能用起来”，只保留基础能力：

- 口令哈希、登录失败锁定、会话超时、CSRF、验证码。
- 基础审计：登录/登出/失败、账号变更、实例启停。
- 不做双因子、国密 TLS、严格 30 分钟空闲、集中日志审计，后续按实际要求再补。

后续如要求等保三级，再评估：双因子（UKey/证书/OTP）、国密 TLS、审计留存与集中存储、终端准入/浏览器基线（DSH 需要现代 Chromium，IE/兼容模式不可用）。

## 13. 容量与资源

### 13.1 实测结果（现有单实例，源码 tsx 直启）

宿主：Ubuntu 24.04.4，128 核，503.76 GiB 内存（测试时已用约 61 GiB）。
容器：`dsh`，镜像 `dsh-zhongyou:0.2.2-rc.4-c7e7f66`，未设内存/CPU 上限，pids=512。

| 状态 | 内存峰值 | 平均 | 最低 | Node RSS 峰值 | CPU 峰值 | PIDs |
|---|---|---|---|---|---|---|
| idle | 439.19 MiB | 437.03 MiB | 435.59 MiB | 334.30 MiB | 5.35% | 71 |
| normal | 450.96 MiB | 443.70 MiB | 437.58 MiB | 345.62 MiB | 21.38% | 71 |
| heavy | 485.91 MiB | 460.57 MiB | 444.81 MiB | 379.14 MiB | 14.82% | 71 |

结论：

- 现有源码直启实例重载峰值不到 0.5 GiB；构建版启动通常更低。
- **50 个常驻容器可行**：按每实例 1.5 GiB 限额，最坏 75 GiB，宿主 503.76 GiB 余量充足。
- CPU 峰值不到 0.25 核；`--cpus 1.5` 足够，不用过度分配。
- PIDs 约 71；`--pids-limit 512` 保持。
- 建议限额：`--memory 1.5g`、`NODE_OPTIONS=--max-old-space-size=1024`、`--cpus 1.5`、`--pids-limit 512`。内存紧张时可降到 1g（仍约 2 倍实测峰值）。
- 磁盘仍是待确认项：需 `df -h` 确认数据盘容量；每用户按 10–20GB 工作区 + 5GB home 预留。

### 13.2 磁盘实测与缺口

实测（现有宿主）：

| 磁盘 | 容量 | 挂载点 | 用途 |
|---|---|---|---|
| `/dev/sda` | 446.6G | `/`（sda4 423.6G，可用 255G） | 系统、Docker |
| `/dev/sdb` | 12.7T ext4 | `/local_data` | **用户数据主盘** |
| `/dev/sdc` | 58T ext4 | `/baoyu_ss_data` | **备份盘** |

- `DockerRootDir=/var/lib/docker` 在 `/dev/sda4`；`docker system df`：镜像 91.6GB（可回收 50.13GB）、容器 2.29GB、卷 17MB。
- 50 用户按 10–20GB 工作区 + 5GB home，需要 750GB–1.25TB；`/local_data` 的 12.7T 完全足够。
- 端口段 `31101–31150` 实测空闲。

结论：

- 数据根目录定为 **`/local_data/dsh`**；备份放 **`/baoyu_ss_data/dsh-backups`**，数据与备份分离。
- `/data` 实际在根分区上，不要用于用户数据。
- `/local_data` 和 `/baoyu_ss_data` 都是 ext4；ext4 默认没有按用户硬配额，MVP 先用 portal 定时 `du` 做软配额告警，后续需要硬配额再评估 loop 镜像或项目配额。
- Docker 数据继续放根分区；若后续镜像/日志增长，可把 `data-root` 迁到 `/local_data/docker`。

### 13.3 单实例内存实测方法

已在仓库提供脚本：[`scripts/measure-dsh-memory.sh`](scripts/measure-dsh-memory.sh)，支持 `--container`、`--label`、`--duration`、`--interval`、`--out`，会自动汇总峰值/平均/最低、Node RSS、PIDs、启动方式，并输出可回传的摘要。

在已部署 DSH 的宿主机上执行，容器名默认 `dsh`（按实际修改）：

```bash
C=${1:-dsh}

# 宿主规格
free -h; nproc

# 容器与资源上限
docker ps --filter "name=$C" --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
docker inspect -f 'Memory={{.HostConfig.Memory}} NanoCpus={{.HostConfig.NanoCpus}}' "$C"

# 当前 cgroup 内存（字节）
docker exec "$C" sh -c 'cat /sys/fs/cgroup/memory.current 2>/dev/null || cat /sys/fs/cgroup/memory/memory.usage_in_bytes'

# 进程级 RSS，看 Node 主进程和子进程
docker exec "$C" sh -c 'ps -eo pid,ppid,rss,pcpu,comm,args --sort=-rss | head -15'

# 连续采样（每 5 秒，共 5 分钟）
for i in $(seq 1 60); do
  printf '%s ' "$(date +%H:%M:%S)"
  docker stats --no-stream --format '{{.MemUsage}} cpu={{.CPUPerc}} pids={{.PIDs}}' "$C"
  sleep 5
done | tee dsh-mem.log
```

分别在三种状态下跑一遍并记录峰值：

| 状态 | 操作 | 记录 |
|---|---|---|
| 空载 | 容器重启后等待 2 分钟，不打开页面 | `memory.current` |
| 正常会话 | 登录，进行 10–20 轮带工具调用的对话 | 采样峰值 |
| 重载 | 上传大文件、跑多工具任务、开 3–5 个会话/标签页 | 采样峰值与 Node RSS |

报告时请附：宿主总内存、CPU 核数、容器是否设了内存上限、三种状态的峰值、Node 进程数、启动命令里是否带 `tsx`（现有实例可能是源码直启，内存会比构建版高）。

> 现有实例的测量值是上限参考；P0 镜像改用 `apps/cli/lib/bin.js` 构建版启动后，启动内存和 CPU 通常会低一些，最终以新镜像复测为准。

## 14. 备份、升级与运维

### 14.1 备份

- 每日备份 `/local_data/dsh/users/<uuid>/home` 与 `workspace` 到 `/baoyu_ss_data/dsh-backups`；`gateway/users.json`、`sessions.json` 原子复制。
- 数据盘与备份盘分离；备份目录不要放在 `/local_data` 上。
- 保留策略按等保要求；定期做恢复演练。
- 删除用户前先归档；保留期内可恢复。

### 14.2 镜像升级

- 新版本打新镜像，portal 逐用户重建容器（滚动），核心数据在卷里不丢。
- 升级会改变 DSH 进程 token，用户需要重新 launch（门户会话仍有效，无感）。
- 升级窗口/通知由运维安排；保留上一版镜像回滚。

### 14.3 监控

- portal：`/_dsh/health`、容器状态、启动失败数、登录失败数、磁盘使用。
- nginx：5xx、上游超时、WS 连接数。
- DSH：容器日志、内存/CPU、重启次数。
- 告警：实例连续 UNHEALTHY、磁盘 >80%、登录失败突增、vLLM 排队过长。

## 15. 待确认事项

| # | 事项 | 建议默认 |
|---|---|---|
| 1 | 等保级别与双因子 | MVP 不要求，后续再评估 |
| 2 | 是否国密 TLS | MVP 不要求，后续再评估 |
| 3 | 宿主内存与是否常驻 | 已实测：128 核 / 503.76 GiB，采用 50 常驻 |
| 4 | portal 部署形态 | 推荐容器 + host 网络（无需宿主装 Node）；后续加 socket proxy |
| 5 | nginx 是宿主还是容器 | 已定：独立容器 `dsh-nginx`（host 网络），宿主机不装 nginx；流程见 `nginx/README.md` |
| 6 | 管理员后台 | 第一期 CLI；第二期 Web 后台 |
| 7 | 空闲回收 | 第一期不做；后续加 DSH meta 接口后再做 |
| 8 | 用户是否需要系统级软件 | 如需要，改为每用户可写运行层或预装镜像 |
| 9 | 数据盘容量/配额 | 已确认 `/local_data` 12.7T、`/baoyu_ss_data` 58T；待确认可用空间 |
| 10 | 浏览器基线 | Chrome/Edge 100+；不支持 IE |

## 16. 实施阶段与验收

### P0 镜像与单实例验证

- 入口脚本绑定容器 IP、内置模型配置、关闭外网能力、品牌 gov 档。
- 手工起 2 个容器，验证：登录 → 换 Cookie → 页面 → WebSocket → 大文件上传 → 重启后重新 launch。
- 验收：两个用户互不可见；Host 正确；无 0.0.0.0 绑定；token 不出现在浏览器 URL。

### P1 portal / 调度 MVP

- 账号、登录、会话、验证码、限流、审计。
- 槽位分配、容器创建/启停、日志读 token、服务端换 Cookie、启动页轮询。
- CLI：`userctl add/list/passwd/disable/enable/instance/audit/routes`。
- 验收：2 个用户完整走通；会话过期、锁定、改密、强制下线；审计可查。

### P2 nginx 接入与 50 账号

- 生成 50 个 location + 公共片段；`auth_request` 路径用户校验。
- 导入 50 个账号；分批灰度。
- 验收：50 人并发登录/使用；跨用户访问被拒；WS/SSE/上传正常；nginx reload 不影响在线会话。

### P3 合规与运维

- 等保加固、双因子/国密（如要求）、审计留存、备份恢复、配额、监控告警、镜像升级流程。
- 验收：按等保检查表逐项通过；故障演练（容器崩溃、portal 重启、磁盘满、vLLM 不可用）。

## 17. 代码目录规划

```
multi-user/
  PLAN.md                 # 本方案
  portal/                 # 零依赖 Node 控制面
    package.json
    src/
      main.mjs            # HTTP 路由
      config.mjs
      auth/               # 口令、会话、CSRF、验证码
      pages/              # 登录/启动/错误页模板
      scheduler/          # 槽位、Docker、状态机、token
      store/              # JSON 读写 + 原子写 + 审计
      audit/
    assets/               # 页面素材：登录页背景视频 login_bg.mp4、profile 模板
    test/
  nginx/
    README.md             # Nginx 容器部署与运维流程（操作入口）
    nginx.conf            # 容器主配置
    dsh.conf              # server 块
    dsh-http.conf         # http 级：WebSocket 映射、脱敏日志格式
    dsh-routes.conf       # 占位；真实路由生成到 /local_data/dsh/nginx/snippets/
    snippets/dsh-proxy.conf
  scripts/
    userctl.mjs           # 账号/实例/审计 CLI
    routes.mjs            # 生成 nginx 路由
    apply-routes.sh       # 发布用户路由并 reload
    update-tls.sh         # 更换证书
  docker/
    Dockerfile.portal
    compose.yaml          # portal + nginx 两个服务
  deploy/
    install.sh
    backup.sh
```

`src/` 下 DSH 的改动只限于：

- `deploy/4090-migration/entrypoint.sh`：绑定 IP、密钥注入、构建版启动。
- `deploy/4090-migration/Dockerfile`：gov 构建档、CMD、运行时环境。
- `deploy/4090-migration/seed/profiles-web-cordis.patch.yml`：工作区目录、模型、关闭外网能力。
- `scripts/client-build-environment.ts`、`apps/web/vite.config.ts`、`packages/client/ui-brand-official`、`packages/client/ui-conversation`：gov 品牌。
- （可选，P3）DSH 只读 meta 接口，用于空闲回收前判断是否有运行中的 agent。

## 18. 依据（代码位置）

- 监听地址拒绝通配符：[`packages/host/webserver/src/index.ts`](../src/packages/host/webserver/src/index.ts)
- Host/Origin 围栏与 trustedHosts：[`packages/client/connection/src/api-request-trust.ts`](../src/packages/client/connection/src/api-request-trust.ts)
- token 与签名 Cookie：[`packages/client/connection/src/browser-auth.ts`](../src/packages/client/connection/src/browser-auth.ts)
- 前端相对路径与 `<base href="./">`：[`packages/host/frontend-static/src/index.ts`](../src/packages/host/frontend-static/src/index.ts)
- 新会话默认 cwd：[`packages/api/session-controller/src/index.ts`](../src/packages/api/session-controller/src/index.ts)、[`commands.ts`](../src/packages/api/session-controller/src/commands.ts)
- 首次 Workspace 默认 Documents：[`packages/api/workspace-controller/src/default-directory.ts`](../src/packages/api/workspace-controller/src/default-directory.ts)
- 启动 URL 打印：[`packages/bundle/web-app/src/index.ts`](../src/packages/bundle/web-app/src/index.ts)
- Web 反代部署说明：[`packages/bundle/web-app/README.md`](../src/packages/bundle/web-app/README.md)
