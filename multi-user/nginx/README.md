# Nginx 容器部署与运维

Nginx 以独立容器 `dsh-nginx` 运行，负责平台 HTTPS 入口、登录鉴权子请求和按用户转发。宿主机不需要安装 Nginx。

日常只有三个操作入口，按场景选用：

| 场景 | 命令 |
|---|---|
| 首次部署；修改域名、代理参数、镜像版本、账号上限 | `sudo bash multi-user/deploy/deploy.sh` |
| 账号新增、停用、启用、删除之后 | `sudo bash multi-user/scripts/apply-routes.sh` |
| 更换证书 | `sudo bash multi-user/scripts/update-tls.sh <证书> <私钥>` |

部署后的功能验收按 [`deploy/TESTING.md`](../deploy/TESTING.md) 执行。

## 1. 运行形态

```
浏览器 ──HTTPS 443──▶ dsh-nginx（host 网络，占用宿主机 80/443）
                        ├─ /、/login、/_dsh/*   → 127.0.0.1:3100（dsh-portal）
                        └─ /u/<用户名>/*        → 127.0.0.1:(31100+槽位)（该用户的 DSH 实例）
```

- `dsh-nginx` 与 `dsh-portal` 都使用 host 网络，Nginx 直接访问宿主机回环端口。DSH 实例仍只发布到 `127.0.0.1`，对外只有 80、443 可达。
- 镜像为官方稳定版 `nginx`，默认 `nginx:1.30.8`，版本不能低于 1.25.1（配置使用了 `http2 on`）。
- 配置放在宿主机 `$DSH_DATA_ROOT/nginx/`（默认 `/local_data/dsh/nginx`），只读挂载进容器。修改后做校验和 reload 即可生效，不需要重建容器。

| 宿主机路径（`/local_data/dsh/nginx/` 下） | 容器内路径 | 来源 |
|---|---|---|
| `nginx.conf` | `/etc/nginx/nginx.conf` | 仓库 `multi-user/nginx/nginx.conf` |
| `conf.d/dsh-http.conf` | `/etc/nginx/conf.d/dsh-http.conf` | 仓库 `multi-user/nginx/dsh-http.conf` |
| `conf.d/dsh.conf` | `/etc/nginx/conf.d/dsh.conf` | 仓库 `multi-user/nginx/dsh.conf`，部署时填入平台域名 |
| `snippets/dsh-proxy.conf` | `/etc/nginx/snippets/dsh-proxy.conf` | 仓库 `multi-user/nginx/snippets/dsh-proxy.conf` |
| `snippets/dsh-security-headers.conf` | `/etc/nginx/snippets/dsh-security-headers.conf` | 仓库 `multi-user/nginx/snippets/dsh-security-headers.conf` |
| `snippets/dsh-routes.conf` | `/etc/nginx/snippets/dsh-routes.conf` | 按账号生成，不要手工修改 |
| `tls/server.crt`、`tls/server.key` | `/etc/nginx/tls/` | 首次部署时从证书来源路径复制，之后用 `update-tls.sh` 更换 |

- 访问日志和错误日志都写入容器标准输出，用 `docker logs dsh-nginx` 查看，Docker 按 20 MB × 3 个文件轮转。访问日志只记录路径，不记录 query。
- `tls/` 以外的配置每次部署都会按仓库文件和账号数据重新生成。需要调整代理参数时改仓库里的 `multi-user/nginx/`，不要直接改 `/local_data/dsh/nginx/`。
- 证书首次部署后以 `/local_data/dsh/nginx/tls/` 为准，重跑 `deploy.sh` 不会覆盖。更换证书只用 `update-tls.sh`，直接替换其他路径上的证书文件不会生效。

## 2. 部署前准备

1. 宿主机为 Linux x86_64，已安装 Docker 和 compose 插件，80、443 端口空闲：

   ```bash
   ss -ltn | grep -E ':(80|443)\s'    # 无输出即空闲
   ```

2. 三个离线镜像包拷贝到部署机：

   | 镜像 | 用途 |
   |---|---|
   | `dsh-zhongyou:<版本>` | 用户实例 |
   | `dsh-portal:0.1.0` | 门户 |
   | `nginx:1.30.8` | 入口反向代理 |

   Nginx 镜像包在能联网的机器上导出：

   ```bash
   docker pull nginx:1.30.8
   docker save nginx:1.30.8 -o nginx-1.30.8.tar
   ```

3. 证书：正式证书和私钥（PEM 格式）放到部署机任意路径。没有正式证书时，`ALLOW_SELF_SIGNED=1` 会自动生成自签证书，仅用于测试。

## 3. 首次部署

```bash
# 1) 修改脚本顶部「需要填写」区块
vim multi-user/deploy/deploy.sh

# 2) 部署，可重复执行
sudo bash multi-user/deploy/deploy.sh
```

与 Nginx 相关的配置项：

| 配置 | 说明 |
|---|---|
| `PLATFORM_DOMAIN` | 浏览器访问的域名或 IP，写入 Nginx 的 `server_name` |
| `TLS_CERT`、`TLS_KEY` | 首次部署时证书、私钥在宿主机上的来源路径。留空时直接使用 `/local_data/dsh/nginx/tls/server.crt` 和 `server.key`，可以把正式证书事先放到这两个路径 |
| `ALLOW_SELF_SIGNED` | `1` 表示证书不存在时生成自签证书；正式环境改为 `0` |
| `DSH_NGINX_IMAGE` | 默认 `nginx:1.30.8` |
| `DSH_NGINX_IMAGE_TAR` | Nginx 离线镜像包路径，内网必填 |

脚本固定按以下顺序执行，任何一步失败都会停止并说明原因：

1. 检查 Docker、compose 和镜像包，初始化 `/local_data/dsh` 与备份目录。
2. 导入镜像，生成或沿用模型密钥，首次部署时安装证书（已有证书沿用）。
3. 启动门户 `dsh-portal` 并等待健康检查通过。
4. 确认 80、443 没有被其他进程占用。
5. 把 Nginx 配置写入暂存目录，用 Nginx 镜像执行 `nginx -t`。不通过则停止，线上配置保持不变。
6. 覆盖 `/local_data/dsh/nginx/`，启动 `dsh-nginx`。
7. 经 HTTPS 访问 `/_dsh/health`，确认返回 200，并确认 HTTP 会跳转到 HTTPS。
8. 创建测试账号 `testuser` 并发布路由。

部署完成后确认：

```bash
docker ps --filter name=dsh-                 # dsh-portal、dsh-nginx 都在运行
docker exec dsh-nginx nginx -t               # syntax is ok / test is successful
curl -k https://<域名>/_dsh/health            # {"ok":true,...}
docker logs --tail 50 dsh-nginx
```

浏览器打开 `https://<域名>/`，用 `testuser` 登录并进入 `/u/testuser/`。

## 4. 日常操作

```bash
# 状态与镜像版本
docker ps --filter name=dsh-
docker inspect -f '{{.State.Status}} {{.Config.Image}}' dsh-nginx

# 日志
docker logs -f dsh-nginx
docker logs --since 30m dsh-nginx 2>&1 | grep -E '" 5[0-9][0-9] '    # 最近 30 分钟的 5xx

# 配置校验与平滑重载
docker exec dsh-nginx nginx -t
docker exec dsh-nginx nginx -s reload

# 启动、停止、重启
docker start dsh-nginx
docker stop dsh-nginx
docker restart dsh-nginx
```

- `reload` 不断开在线用户的连接。
- `restart` 会断开所有 WebSocket，用户刷新页面即可恢复，不需要重新登录。
- `dsh-nginx` 停止期间平台无法访问，门户和用户实例不受影响。

不要直接执行 `docker compose down` 或 `docker rm dsh-nginx`，除非按第 9 节排障。

## 5. 账号变更后发布路由

用户路由是静态文件。账号新增、停用、启用、删除后都必须发布一次，否则新账号登录后 404。

```bash
docker exec -it dsh-portal node /app/scripts/userctl.mjs add <用户名> --display 姓名
sudo bash multi-user/scripts/apply-routes.sh
```

停用、启用、删除账号后同样执行 `apply-routes.sh`。脚本固定执行：生成新路由，`nginx -t`，通过后 reload；不通过则恢复上一版路由并以非零状态退出，在线服务不受影响。

发布后确认：

```bash
# 已生效的账号数，应等于启用中的账号数
docker exec dsh-nginx nginx -T | grep -oE 'location = /u/[a-z0-9_-]+ \{' | wc -l

# 路由文件与账号数据一致
docker exec dsh-portal node /app/scripts/routes.mjs \
  --data-root /local_data/dsh --out /local_data/dsh/nginx/snippets/dsh-routes.conf --check
```

## 6. 更换证书

首次部署之后，证书以 `/local_data/dsh/nginx/tls/` 为准，更换统一用下面的命令。测试环境从自签证书切换到正式证书也是同一流程。

```bash
# 1) 新证书和私钥放到部署机，例如 /root/cert/ 下
# 2) 更换并平滑重载
sudo bash multi-user/scripts/update-tls.sh /root/cert/<域名>.crt /root/cert/<域名>.key

# 3) 脚本末尾会打印当前证书的主题和到期时间；也可以直接确认 Nginx 返回的证书
echo | openssl s_client -connect 127.0.0.1:443 -servername <域名> 2>/dev/null \
  | openssl x509 -noout -enddate
```

脚本固定执行：备份旧证书，安装新证书，`nginx -t`，通过后 reload；不通过（常见原因是证书与私钥不配对）则恢复旧证书，在线服务不受影响。已过期的证书在安装前就会被拒绝。

## 7. 修改域名与代理参数

### 7.1 修改访问域名

1. 新域名的证书和私钥放到部署机。
2. 修改 `deploy.sh` 顶部的 `PLATFORM_DOMAIN`，确认 DNS 已指向本机。
3. 先安装新域名的证书，再部署：

   ```bash
   sudo bash multi-user/scripts/update-tls.sh /root/cert/<新域名>.crt /root/cert/<新域名>.key
   sudo bash multi-user/deploy/deploy.sh
   ```

域名变更后浏览器需要重新登录，用户数据不受影响。

### 7.2 调整代理参数

超时、上传上限、安全响应头、WebSocket 映射等参数都在仓库的 `multi-user/nginx/` 下：

| 要调整的内容 | 修改的文件 |
|---|---|
| 上传上限、HTTP 跳转 HTTPS | `dsh.conf` |
| 安全响应头（HSTS、nosniff、X-Frame-Options、Referrer-Policy） | `snippets/dsh-security-headers.conf` |
| 代理超时、缓冲、转发头 | `snippets/dsh-proxy.conf` |
| WebSocket 连接头映射、访问日志格式 | `dsh-http.conf` |
| worker 数量、最大连接数 | `nginx.conf` |

修改后执行 `sudo bash multi-user/deploy/deploy.sh`。脚本先在暂存目录校验，通过后才覆盖线上配置。

## 8. 升级与回滚

### 8.1 升级 Nginx 镜像

```bash
# 1) 导入新镜像
docker load -i nginx-<新版本>.tar

# 2) 修改 deploy.sh 顶部
#    DSH_NGINX_IMAGE="nginx:<新版本>"
#    DSH_NGINX_IMAGE_TAR=""        # 已手动导入时留空，避免重复加载

# 3) 重新部署，配置校验通过后重建 dsh-nginx
sudo bash multi-user/deploy/deploy.sh

# 4) 确认
docker inspect -f '{{.Config.Image}}' dsh-nginx
curl -k https://<域名>/_dsh/health
```

重建期间入口中断数秒，门户和用户实例不受影响，用户刷新页面即可。

### 8.2 回滚

- 镜像：把 `DSH_NGINX_IMAGE` 改回上一版后重跑 `deploy.sh`。旧镜像还在本机时不需要重新导入。
- 配置：`deploy.sh` 校验不通过时不会覆盖线上配置，修正仓库文件后重跑即可。
- 路由：`apply-routes.sh` 校验不通过时自动恢复上一版。
- 证书：`update-tls.sh` 校验不通过时自动恢复旧证书。

## 9. 从宿主机 Nginx 迁移

已有部署如果使用宿主机 Nginx：

```bash
# 1) 备份旧配置
sudo mkdir -p /root/nginx-backup
sudo cp -a /etc/nginx/conf.d/dsh*.conf /etc/nginx/snippets/dsh-*.conf /root/nginx-backup/

# 2) 修改 deploy.sh：TLS_CERT、TLS_KEY 指向现有证书
#    （旧版默认在 /etc/nginx/tls/<域名>.crt 和 .key）

# 3) 停用宿主机 Nginx，释放 80/443
sudo systemctl disable --now nginx

# 4) 部署
sudo bash multi-user/deploy/deploy.sh
```

迁移只替换入口。域名和证书不变时，账号、会话、用户实例和数据都不受影响，用户无感知。

迁移成功后，旧的 `/etc/nginx/snippets/dsh-*.conf` 和 `/local_data/dsh/gateway/dsh-routes.conf` 可以删除。

## 10. 常见问题

| 现象 | 原因与处理 |
|---|---|
| 部署提示「80/443 端口已被占用」 | 用 `ss -ltnp \| grep -E ':(80\|443)\s'` 找出占用进程。显示为 nginx 时，用 `docker ps --filter name=dsh-nginx` 判断是宿主机 Nginx 还是容器；宿主机 Nginx 按第 9 节停用后重跑 |
| 部署提示「Nginx 配置校验未通过」 | 提示上方有 `nginx -t` 的具体错误，常见原因是证书与私钥不配对、域名或路径填写错误。修正后重跑，线上配置未被改动 |
| 部署提示「目标路径被目录占用」 | 容器先于配置启动，Docker 把挂载源建成了目录。执行 `docker rm -f dsh-nginx`，删除提示中的目录，再重跑 `deploy.sh` |
| 整站访问 502 | `dsh-portal` 未运行或正在重启：`docker ps --filter name=dsh-portal`、`docker logs --tail 100 dsh-portal` |
| 某个用户停在启动页或错误页 | 该用户的实例启动失败，不是 Nginx 问题：`docker logs dsh-u-<槽位>` |
| 新账号登录后 404 | 账号变更后没有执行 `apply-routes.sh` |
| 直接访问不存在的路径返回 404 | 预期行为。平台只为门户路径和已启用账号的 `/u/<用户名>/` 提供路由 |
| 更换证书后浏览器仍提示旧证书 | 只替换了来源路径上的证书文件，或 reload 没有执行。证书以 `/local_data/dsh/nginx/tls/` 为准，用 `update-tls.sh` 重新安装；手动安装过文件时先 `docker exec dsh-nginx nginx -t`，再 `docker exec dsh-nginx nginx -s reload` |
| 日志出现 `worker_connections are not enough` | 并发超过上限。调大 `multi-user/nginx/nginx.conf` 的 `worker_connections` 后重跑 `deploy.sh` |
| 日志出现 `worker_connections exceed open file resource limit` | 宿主机给容器的文件句柄上限偏低。在 `multi-user/docker/compose.yaml` 的 `nginx` 服务中加 `ulimits`（`nofile` 的 soft、hard 均为 65536）后重跑 `deploy.sh` |
| WebSocket 连不上 | 平台前面还有一层代理或负载均衡且没有透传 `Upgrade`、`Connection` 头。`dsh-proxy.conf` 已包含这两项，前置代理需要同样放行 |
| `dsh-nginx` 反复重启 | `docker logs --tail 100 dsh-nginx`。常见原因是证书文件被删除或替换成了不配对的一对，按第 6 节重新安装证书 |

## 11. 操作后检查清单

- [ ] `docker ps --filter name=dsh-` 中 `dsh-nginx`、`dsh-portal` 都是 `Up`
- [ ] `docker exec dsh-nginx nginx -t` 输出 `test is successful`
- [ ] `curl -k https://<域名>/_dsh/health` 返回 `"ok":true`
- [ ] 浏览器能打开登录页，测试账号能进入 `/u/<用户名>/` 并正常对话
- [ ] 账号变更后，已生效账号数与启用中的账号数一致
