# 4090 服务器内网离线迁移部署包

目标:把盅友定制 DeepSeek Harness 从源码直启(127.0.0.1:8082)迁移到 4090 GPU 服务器内网离线运行，
并在后续**代码持续迭代**时不需要重新构建、重新传输 1.9G 镜像。

## 已核实的前提

- txcloude(构建机): linux/amd64、Docker 29.x、2 核约 3.6G 内存、有外网(npm registry + Docker Hub 可达)。
- 4090(运行机): 无需外网; `docker load` + 数据落位即可运行。
- 镜像以 `node`(uid 1000)运行; Web UI 强制绑 `127.0.0.1`,远程访问需 SSH 隧道。
- 客户端构建档: 盅友,version 0.2.2-rc.4,commit c7e7f66。

## 一、镜像结构(本次改造重点)

两个关键机制，决定了后续更新方式:

**1. pnpm store 随镜像分发**

构建阶段用 `pnpm config set store-dir /opt/pnpm-store --global` 把 store 固定到 `/opt/pnpm-store`，
安装完依赖后该目录(约 2G)随镜像进入 runtime 层。容器首次启动时，入口脚本把 store 播种到
持久卷 `/var/lib/dsh/pnpm-store`;此后内网装插件新增的依赖都落在这个卷上，容器重建不丢。

> 重要: pnpm 11 **不再读取** `npm_config_store_dir` 环境变量，只认配置文件(pnpm rc)。
> 这是上一版 store 实际没生成、内网装不了插件的根因。现在 build 阶段写全局配置，
> runtime 阶段由入口脚本每次启动时重写一次配置，双保险。

**2. 源码树 + 产物 + 工具链都在镜像里，支持容器内增量重建**

runtime 镜像带完整源码树、`node_modules`、`packages/**/lib`、`apps/web/dist`，以及 TS/vite 工具链
和 `g++/make/python3`(插件原生模块编译用)。因此容器内可以自行重建产物。

## 二、外网:首次构建

```bash
# 1) 开发机(Mac)把源码同步到构建机
bash deploy/4090-migration/sync-to-txcloude.sh

# 2) 构建机上执行(约 6-10 分钟 + 导出)
ssh txcloude
cd ~/dsh-build/src
bash deploy/4090-migration/build-on-txcloude.sh
```

脚本依次做:预检 → 临时 4G swap → `docker build` → 预热启动生成数据种子 →
`docker save` 镜像 + 打包种子 + 生成 sha256 → 清理构建缓存 → 关闭临时 swap。

产物在 `~/dsh-build/out/`:

| 文件 | 用途 |
| --- | --- |
| `dsh-zhongyou-amd64.tar` | 镜像包(约 1.9G) |
| `dsh-zhongyou-amd64.tar.sha256` | 镜像校验 |
| `dsh-data-seed.tar.gz` | 数据种子(约 2K，不含 store) |
| `dsh-data-seed.tar.gz.sha256` | 种子校验 |
| `install-on-4090.sh` | 内网安装脚本 |
| `make-app-patch.sh` | 开发机打增量补丁用 |
| `env.4090` | API Key 环境文件模板 |
| `README.md` / `BUILD_COMMIT.txt` | 说明与构建记录 |

### 想把某些插件预置进 store(可选)

内网装插件默认只能命中 store 里**已有**的包。要在内网装某个新插件，有两种做法:

**做法 A(推荐，无需重建镜像)**: 找一台联网机器跑一次该插件，把 store 与 cache 增量拷进内网。

```bash
# 联网机器，用同一个 pnpm 版本
docker run --rm -v /tmp/pw:/opt/pnpm-store node:26.13.1-bookworm-slim \
  sh -c 'npm i -g pnpm@11.28.5 && pnpm config set store-dir /opt/pnpm-store --global && \
         mkdir -p /opt/plugin-prewarm && cd /opt/plugin-prewarm && \
         printf "{\"name\":\"p\",\"private\":true}\n" > package.json && pnpm add <插件包名>'
# 把 /tmp/pw 合并进内网 /opt/dsh/data/pnpm-store
```

**做法 B(重建镜像)**: 构建时用 build-arg 预拉插件。

```bash
DSH_OFFLINE_PLUGINS="@scope/plugin-a@1.0.0 @scope/plugin-b" \
  docker build --build-arg DSH_OFFLINE_PLUGINS="$DSH_OFFLINE_PLUGINS" \
  -f deploy/4090-migration/Dockerfile -t dsh-zhongyou:0.2.2-rc.4-c7e7f66 .
```

> 实测边界: `--offline` 安装**必须**同时命中 store 里的 tarball 和 pnpm 的 metadata 缓存。
> 只播种 store、不播种 metadata，会报 `ERR_PNPM_NO_OFFLINE_META`。已在联网镜像里验证:
> 先联网 `pnpm add pkg@ver` 一次，再清空 node_modules 后 `pnpm add pkg@ver --offline` 可以成功。

## 三、传输到内网

把 `out/` 整个目录(约 1.9G)拷到 4090，例如 `/data/zhongyouAI/`。文件名不要改。

## 四、内网:首次部署

```bash
cd /data/zhongyouAI
sudo bash install-on-4090.sh
```

脚本会:校验 sha256 → `docker load` → 检查内置 store 是否非空 → 解压种子到 `/opt/dsh/data` →
`chown -R 1000:1000 /opt/dsh` → 建 `/opt/dsh/env` → 启动容器 → 等 20 秒检查 `dsh web:`。

启动命令的挂载与关键参数:

```bash
docker run -d --name dsh \
  --restart unless-stopped --network host \
  --security-opt no-new-privileges:true --pids-limit 512 \
  --env-file /opt/dsh/env \
  -v /opt/dsh/data:/var/lib/dsh \        # 数据卷 + pnpm store + pnpm cache
  -v /opt/dsh/workspace:/workspace \
  -v /opt/dsh/app-patch:/opt/dsh/app-patch \  # 增量代码补丁入口
  dsh-zhongyou:0.2.2-rc.4-c7e7f66
```

## 五、接内网模型(必做)

```bash
sudo vi /opt/dsh/data/profiles/web/cordis.patch.yml
```

把 `llm-pi-ai` 下 `providers.hz-vibecoding.baseURL` 改为内网实际地址(如 `http://127.0.0.1:8000/v1`)，
`models` 改为 vLLM/网关真实模型 id，并确认 `agent-default-model.model` 在该列表内。

```bash
sudo vi /opt/dsh/env      # HZ_VIBECODING_API_KEY=实际密钥;无认证可留占位
sudo docker restart dsh
```

## 六、访问

```bash
ssh -N -L 8082:127.0.0.1:8082 用户@4090服务器IP
```

浏览器打开 `docker logs dsh` 里打印的带 token 的完整 URL。

## 七、后续代码更新(核心:不再重建镜像)

镜像已内置源码树与构建工具链，**改代码只需传增量包**。

**1) 开发机上打增量包**

```bash
bash deploy/4090-migration/make-app-patch.sh out/            # git 模式,自动收集改动
# 或指定文件
bash deploy/4090-migration/make-app-patch.sh out/ packages/foo/src/a.ts
```

产物为 `dsh-app-patch-<时间戳>.tar.gz`，包内路径保持相对仓库根的结构(如 `packages/foo/src/a.ts`)，
这一点必须保持，否则覆盖位置会错。

**2) 内网应用补丁**

```bash
sudo rm -rf /opt/dsh/app-patch/*          # 可选:清掉旧补丁,只保留最新一批
sudo tar xzf dsh-app-patch-*.tar.gz -C /opt/dsh/app-patch
sudo chown -R 1000:1000 /opt/dsh/app-patch
sudo docker restart dsh
sudo docker logs -f dsh
```

入口脚本检测到 `app-patch` 内容变化后会:覆盖源码 → 在容器内 `tsx scripts/build.ts --scope artifacts --serial`
重建产物 → 写入 `.app-patch.applied` 标记 → 启动服务。整个重建实测约 60-90 秒(有缓存)。

**幂等性**: 补丁内容哈希未变时重启会打印 `patch unchanged, skipping rebuild` 并直接启动，不会重复构建。

**关闭补丁机制**(如需回到镜像原版代码):

```bash
docker run 时加 -e DSH_PATCH_ENABLED=0
# 或运行时 /opt/dsh/app-patch 清空即可
```

### 已知限制

- **补丁是覆盖，不处理删除**。若删除了源文件，需在容器/镜像里手工删掉对应 `packages/xxx/lib` 产物，
  或直接重建镜像。
- **新增依赖仍需处理 store**(见第二节做法 A/B)，补丁包里不含 `node_modules`。
- 重建会短暂阻塞启动(约 1-2 分钟)，期间 `docker restart` 表现为容器 Up 但 8082 未监听。

## 八、运维速查

```bash
docker logs --tail 100 dsh                       # 日志
docker restart dsh                               # 重启(补丁未变则秒起)
du -sh /opt/dsh/data                             # 数据用量
docker exec dsh pnpm store path                  # 应为 /var/lib/dsh/pnpm-store/v11
docker exec dsh printenv DSH_TELEMETRY_DISABLED  # 应为 1
docker exec -it dsh dsh plugin --profile web add <包名>   # 装插件
docker exec dsh du -sh /var/lib/dsh/pnpm-store   # store 占用(约 1.5-2G)
```

## 九、排障备忘

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `EACCES /var/lib/dsh/profiles/web/package.json` | 宿主目录属主与容器 uid 1000 不一致 | `chown -R 1000:1000 /opt/dsh` |
| `ERR_PNPM_NO_OFFLINE_META` | store 有 tarball 但缺 metadata 缓存 | 按第二节做法 A 补 metadata |
| `git rev-parse HEAD` 失败 | 容器内无 `.git`，缺 `DSH_CLIENT_COMMIT_HASH` | 已在 Dockerfile 配好该 ENV，若自建请勿删 |
| `desktop-product-telemetry: serviceVersion missing` | 遥测插件缺配置 | 无害;镜像已设 `DSH_TELEMETRY_DISABLED=1` |
| 构建中磁盘 100% | 镜像层 + 缓存约需 25G | 构建前后 `docker builder prune -af` |
