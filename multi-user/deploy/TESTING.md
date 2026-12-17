# 智能体平台 · 部署后测试步骤

> 适用镜像：`dsh-zhongyou:20261204`、`dsh-portal:0.1.0`、`nginx:1.30.8`
> 所有命令都在**部署机（宿主机）**上执行；`<域名>` 换成 `deploy.sh` 里填的 `PLATFORM_DOMAIN`。
> Nginx 以独立容器 `dsh-nginx` 运行，宿主机没有安装 Nginx；日常操作见 [`../nginx/README.md`](../nginx/README.md)。

## 0. 前置条件

- 已执行 `sudo bash multi-user/deploy/deploy.sh`
- `deploy.sh` 末尾输出了测试账号 `testuser` 的初始口令
- 三个镜像已导入：`docker images | grep -E 'dsh-zhongyou|dsh-portal|nginx'`

如果初始口令丢失，可以重置：

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs passwd testuser
```

---

## 1. 服务端自检

```bash
# 门户与 Nginx 容器在运行
docker ps --filter name=dsh-

# Nginx 配置校验，期望输出 test is successful
docker exec dsh-nginx nginx -t

# 门户健康检查（经 Nginx 容器）
curl -k https://<域名>/_dsh/health

# HTTP 自动跳转 HTTPS，期望 301
curl -k -s -o /dev/null -w '%{http_code}\n' http://<域名>/
```

期望返回类似：

```json
{"ok":true,"users":1,"sessions":0,"ready":0}
```

再确认账号与路由：

```bash
docker exec dsh-portal node /app/scripts/userctl.mjs list
docker exec dsh-portal node /app/scripts/routes.mjs \
  --data-root /local_data/dsh \
  --out /local_data/dsh/nginx/snippets/dsh-routes.conf --check

# Nginx 中已生效的账号数，应等于启用中的账号数
docker exec dsh-nginx nginx -T | grep -oE 'location = /u/[a-z0-9_-]+ \{' | wc -l
```

`list` 里应能看到 `testuser`，槽位为 1，实例状态 `stopped`。

---

## 2. 网页端登录

1. 浏览器打开 `https://<域名>/`
   - 使用自签证书时，浏览器会提示“不受信任”，测试阶段选择继续访问
   - 登录页背景是循环播放的深蓝基调视频；视频不可用时显示静态深蓝背景，不影响登录
2. 输入用户名 `testuser`、初始口令、验证码
3. 首次登录会强制修改口令，规则：
   - 至少 10 位
   - 大写字母、小写字母、数字、符号至少三类
   - 不能包含用户名，不能是常见弱口令
4. 改密成功后进入“正在为您准备工作环境”
5. 首次启动通常在一分钟内完成，随后自动跳转到 `/u/testuser/`

如果一直停在启动页，先看第 9 节。

---

## 3. 验证模型调用

在工作台发一条简单消息，例如“你好，请用一句话介绍自己”。

- 能正常回复：模型地址、模型 id、密钥都正确
- 报错或一直转圈：按顺序检查

```bash
# 1) 实例日志
docker logs --tail 200 dsh-u-1

# 2) 容器里的模型配置
docker exec dsh-u-1 env | grep -E 'HZ_VIBECODING|DSH_PUBLIC_URL|DSH_TRUSTED_HOST'

# 3) 密钥文件
ls -l /local_data/dsh/secrets/vllm.key

# 4) 从实例容器访问 vLLM
docker exec dsh-u-1 node -e \
  "fetch(process.env.HZ_VIBECODING_BASE_URL + '/models').then(r=>console.log('status', r.status)).catch(e=>console.log('error', e.message))"
```

---

---

## 3.1 远程浏览器与人工接管

1. 在右侧栏打开“远程浏览器”，确认显示 Chromium 画面；首次启动需要几秒。
2. 让智能体“用浏览器打开 https://example.com 并读取标题”，确认对话调用 `browser_open`，侧栏与工具结果指向同一页面。
3. 打开一个需要登录的测试站点，让智能体请求人工接管；侧栏应出现“智能体需要你接管浏览器”。
4. 点击“接管浏览器”，完成登录后点击“完成并交还”。智能体应继续执行，且对话中不应出现输入的口令。
5. 刷新工作台并重新打开页签，确认 `/u/testuser/api/dsh-browser/ws` 能穿过账号前缀重连，登录状态仍在。
6. 执行 `docker exec dsh-u-1 test -d /var/lib/dsh/browser-profiles` 确认 Profile 落在账号 home；再检查 `docker exec dsh-u-1 /usr/bin/chromium --version`。
7. 让智能体打开百度并截图，确认 `browser_screenshot` 结果包含工作区 PNG 的绝对路径，且文件能通过工作区文件树打开；侧栏中的中文应正常显示，不应是方框或乱码。
8. 在 Linux 实例执行 `fc-list :lang=zh`，确认至少存在 Noto CJK 字体；若为空，说明离线 Chromium 清单缺少字体，不应继续发布该镜像。
9. 先让智能体打开网站，再手动打开“远程浏览器”，确认首帧能够显示。在百度首页点击热榜链接，确认新标签页出现在地址栏下方的标签栏里、侧栏随即切到新页面；点击标签栏里原来的标签页，确认画面切回去；再关闭新标签页，确认侧栏回到原标签页。点击标签栏末尾的加号新建标签页，确认可以在其中输入网址。让智能体再打开一个标签页并切回较早的标签页，确认画面跟随切换而不是黑屏。随后用地址栏访问另一个网站，确认侧栏显示最新网站而不是旧页面。刷新工作台并重连后，画面仍应恢复。

---

## 4. 会话保持与实例重启

**刷新页面**：应直接回到工作台，不需要重新登录。

**重启实例**：

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs instance testuser restart
```

然后刷新浏览器。预期：

- 旧 DSH Cookie 失效
- 门户自动重新交接 Cookie
- 页面恢复，不需要重新输入账号密码

---

## 5. 跨用户隔离

创建第二个测试账号：

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs add testuser2 --display 测试2
```

用无痕窗口登录 `testuser2`，然后分别验证：

| 操作 | 预期结果 |
|---|---|
| 以 `testuser` 登录，访问 `https://<域名>/u/testuser2/` | 显示“无权访问该页面”（AUTH-403） |
| 以 `testuser2` 登录，访问 `https://<域名>/u/testuser/` | 显示“无权访问该页面”（AUTH-403） |
| 未登录直接访问 `/u/testuser/` | 跳转登录页或提示登录失效 |

对应的拒绝记录可以在审计里看到：

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs audit --limit 20
```

---

## 6. 登出

浏览器访问：

```
https://<域名>/logout
```

点击“确认退出”，应回到登录页。再次访问 `/u/testuser/` 应要求重新登录。

直接关闭浏览器不会立即注销会话；公用终端请使用 `/logout`。

---

## 7. 账号管理

### 7.1 重置口令

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs passwd testuser
```

会输出新的初始口令，并吊销该账号已有会话。

### 7.2 停用 / 启用

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs disable testuser
docker exec -it dsh-portal node /app/scripts/userctl.mjs enable testuser
```

停用会停止实例并吊销会话，数据保留。

### 7.3 删除测试账号

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs delete testuser --yes
```

执行内容：

1. 停止并删除 `dsh-u-<槽位>` 容器
2. 吊销该账号全部会话
3. 归档数据到 `/baoyu_ss_data/dsh-backups/deleted/testuser-<时间>/data`
4. 删除 `/local_data/dsh/users/<uuid>` 和账号记录
5. 释放槽位

如果确认数据不需要保留：

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs delete testuser --yes --no-archive
```

删除后验证：

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs list
docker ps -a --filter name=dsh-u-
ls -lt /baoyu_ss_data/dsh-backups/deleted | head
```

预期：账号列表里没有 `testuser`，对应容器不存在，归档目录存在（使用 `--no-archive` 时无归档）。

删除账号后同样需要更新 nginx 路由：

```bash
bash multi-user/scripts/apply-routes.sh
```

> 建议先删除 `testuser2`，再删除 `testuser`，避免遗漏测试账号。

---

## 8. 滚动升级（可选）

后续更新 DSH 镜像时：

```bash
# 1) 部署机导入新镜像
docker load -i dsh-zhongyou-<新版本>.tar

# 2) 逐个账号重建容器
docker exec -it dsh-portal node /app/scripts/userctl.mjs \
  upgrade --all --image dsh-zhongyou:<新版本>
```

输出中每个账号应为 `ok  ready:<端口>`。某个账号失败不会影响其他账号；修复镜像后可单独重跑：

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs upgrade testuser --image dsh-zhongyou:<新版本>
```

---

## 9. 后续新增账号与扩容

### 9.1 新增账号（50 个以内）

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs add zhangsan --display 张三
bash multi-user/scripts/apply-routes.sh
```

`apply-routes.sh` 会重新生成 `/u/<用户名>/` 的路由，校验后让 `dsh-nginx` 平滑 reload，不影响在线用户；校验不通过时自动恢复上一版路由。

### 9.2 扩容到 50 个以上

1. 修改 `multi-user/deploy/deploy.sh` 顶部：

```bash
DSH_SLOT_MAX=200
```

2. 重新执行部署脚本（会更新门户环境变量，已有用户和实例数据不受影响）：

```bash
sudo bash multi-user/deploy/deploy.sh
```

3. 继续创建账号，并按上面的方式执行 `apply-routes.sh`。

扩容参考（按实测约 0.5 GB/实例、0.25 核峰值）：

| 账号数 | 容器内存估算 | 磁盘（按 20 GB/人） | 端口范围 |
|---|---|---|---|
| 50 | 约 25 GB | 约 1 TB | 31101–31150 |
| 100 | 约 50 GB | 约 2 TB | 31101–31200 |
| 200 | 约 100 GB | 约 4 TB | 31101–31300 |

当前宿主 128 核 / 503.76 GiB、`/local_data` 12 TB，扩容到 200 个账号余量充足；实际以监控为准。

### 9.3 不建议直接改的地方

- 不要手工改 `users.json` 里的 `slot`，槽位冲突会被门户修复或导致端口冲突
- 不要只改 `DSH_SLOT_MAX` 而不重跑部署脚本，门户读不到新上限
- 不要忘记 `apply-routes.sh`，否则新账号登录后会 404

---

## 10. 50 账号 / 50 实例测试

### 10.1 本地自动化（不需要 Docker）

在任意装有 Node 22 的机器上：

```bash
cd multi-user/portal
node test/load-50.mjs
```

预期输出：

```text
[1/5] 创建账号 50 个，用时 1824 ms
[2/5] 启动实例 50 个，用时 7480 ms
[3/5] 登录并访问实例 50 个，用时 1501 ms
[4/5] 跨用户隔离通过：u01 访问 u03 被拒绝
[5/5] 删除 50 个账号（归档 25 个），用时 793 ms

压测通过：50 账号 / 50 实例，总耗时 11705 ms
```

覆盖内容：

- 50 个账号创建、槽位唯一
- 50 个实例启动
- 每个账号登录、launch、换 DSH Cookie、访问实例
- 跨用户访问被拒绝
- 删除账号（一半归档、一半直接删）
- 数据目录清理、槽位释放、原会话失效

说明：使用 `spawn` 驱动 + `test/fake-dsh.mjs` 模拟实例，占用 `31101` 起的端口，不需要 Docker。
可通过环境变量调整：

```bash
LOAD_TOTAL=100 LOAD_CONCURRENCY=10 DSH_PORT_BASE=32100 node test/load-50.mjs
```

### 10.2 真实环境（部署机）

```bash
sudo bash multi-user/scripts/test-50-real.sh
```

脚本只操作前缀为 `t` 的测试账号（`t01`–`t50`），不会碰真实用户：

1. 创建 `t01`–`t50`
2. 更新 nginx 路由
3. 逐个启动实例
4. 校验每个实例端口返回 `401`
5. 打印当前运行容器数与内存
6. 删除全部 `t*` 账号并再次更新路由

可调参数：

```bash
COUNT=100 PREFIX=lt TEST_PASSWORD='Gov@2026pass' \
  sudo -E bash multi-user/scripts/test-50-real.sh
```

注意：真实环境脚本不模拟网页登录（门户有验证码），完整登录/launch 流程由 10.1 覆盖；
真实环境建议用浏览器抽查 2–3 个测试账号，确认页面和模型可用。

### 10.3 真实 Docker 端到端（开发机可选）

用于验证 Docker 驱动、DSH 镜像、profile 渲染和 Cookie 交接：

```bash
cd multi-user/portal
node test/docker-e2e.mjs
```

前置条件：

- Docker 已启动，`dsh-zhongyou:20261204` 已导入
- 端口 `31101`、`31102`、`32900`、`32901` 空闲

脚本会创建 2 个真实 DSH 容器，校验：

- 容器用构建版启动并打印 `dsh web:` URL
- profile 中的 `baseURL`、模型列表、`documentsDirectory` 已按环境变量渲染
- 登录 → launch → 换 DSH Cookie → 访问实例首页返回 200
- 跨用户访问被拒绝
- 删除账号后容器和数据目录被清理

---

## 11. 常见问题排查

| 现象 | 检查项 |
|---|---|
| 登录页打不开 / 502 | `docker ps --filter name=dsh-`、`docker logs dsh-portal`、`docker exec dsh-nginx nginx -t`、`docker logs --tail 100 dsh-nginx` |
| 验证码不显示 | 浏览器访问 `https://<域名>/captcha.svg`；检查 Nginx 是否把 `/captcha.svg` 转发到 3100 |
| 登录页只有静态深蓝背景 | `curl -k -s -o /dev/null -w '%{http_code}\n' https://<域名>/assets/login_bg.mp4` 应返回 `200`。`404` 说明门户镜像未重建或 Nginx 配置未更新；`502` 查看 `docker logs dsh-portal` |
| 登录提示用户名或密码错误 | 重置口令：`userctl passwd testuser` |
| 启动页长时间不结束 | `docker logs dsh-u-<槽位>`；常见原因是镜像不存在、密钥缺失、端口占用 |
| 启动页提示失败 | 页面上的“重新尝试”会重新调度；仍失败则看实例日志 |
| 跨用户访问返回 403 | 这是预期行为，说明隔离生效 |
| 模型调用失败 | 检查 `HZ_VIBECODING_BASE_URL`、`HZ_VIBECODING_MODELS`、`vllm.key`，以及容器到 vLLM 的网络 |
| 证书告警 | 自签证书仅测试用；正式环境用 `sudo bash multi-user/scripts/update-tls.sh <证书> <私钥>` 安装正式证书 |
| 会话过期 | 默认空闲 2 小时、绝对 12 小时；重新登录即可 |

查看日志：

```bash
docker logs -f dsh-portal
docker logs -f dsh-u-1
docker logs -f dsh-nginx        # Nginx 访问日志与错误日志
```

---

## 12. 验收清单

- [ ] `docker ps --filter name=dsh-` 中 `dsh-nginx`、`dsh-portal` 都在运行，宿主机只有 `dsh-nginx` 监听 80/443
- [ ] `docker exec dsh-nginx nginx -t` 输出 `test is successful`
- [ ] `http://<域名>/` 跳转到 HTTPS
- [ ] `/_dsh/health` 返回 `ok: true`
- [ ] 登录页背景视频循环播放，表单文字清晰可读
- [ ] `testuser` 能登录，首次登录强制改密
- [ ] 改密后能进入 `/u/testuser/`
- [ ] 工作台能正常调用内网模型
- [ ] 刷新页面不需要重新登录
- [ ] 重启实例后能自动恢复，不需要重新登录
- [ ] `testuser` 访问 `/u/testuser2/` 被拒绝
- [ ] `testuser2` 访问 `/u/testuser/` 被拒绝
- [ ] `/logout` 能正常退出
- [ ] 审计日志包含登录、launch、跨用户拒绝、改密、删除记录
- [ ] `userctl delete testuser --yes` 后账号、容器、数据目录均清理，槽位释放
