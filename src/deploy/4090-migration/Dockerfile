# syntax=docker/dockerfile:1
# 盅友 fork 离线部署镜像 —— 在 txcloude (linux/amd64, 有外网) 原生构建。
# Build 阶段:安装全部锁定依赖并为 Linux 编译原生模块,产出 lib/ 与 Web 前端构建产物。
#            同时把 pnpm store 固定到 /opt/pnpm-store,随镜像分发,供内网离线安装插件。
# Runtime 阶段:携带源码树 + 依赖 + 构建产物 + pnpm store,以 node 用户源码直启。
#            入口脚本负责把 store 播种到持久目录,并在挂载了 app-patch 时增量重建产物。
FROM node:26.13.1-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates git python3 make g++ pkg-config \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g --silent pnpm@11.28.5
WORKDIR /opt/platform-src
COPY . .
# 盅友 客户端构建档:与本地 8082 实例一致(版本与 commit 取自本地进程环境实测值)
# pnpm 11 不识别 npm_config_store_dir 环境变量,必须写入全局配置才会改变 store 位置。
# 固定到 /opt/pnpm-store,安装结束后即可整目录拷进 runtime。
ENV DSH_BUILD_CLIENT_PROFILE=gov \
    DSH_CLIENT_VERSION=0.2.2-rc.4 \
    DSH_CLIENT_COMMIT_HASH=7ccdb7be \
    NODE_OPTIONS=--max-old-space-size=4096
RUN pnpm config set store-dir /opt/pnpm-store --global \
 && pnpm store path
# 依赖下载与元数据走 BuildKit 缓存:store 先从缓存灌入本层,装完再回填。
# 改源码不再触发 1348 个依赖包重下;store 仍留在本层内,node_modules 与它保持硬链接,
# 镜像体积与改动前一致。首次构建(缓存为空)行为等同于直接从 registry 安装。
# 构建机仅 2 核内存小:串行构建压低峰值内存
RUN --mount=type=cache,id=dsh-pnpm-store,target=/pnpm-cache,sharing=locked \
    --mount=type=cache,id=dsh-pnpm-meta,target=/pnpm-meta,sharing=locked \
    pnpm config set cache-dir /pnpm-meta --global \
 && mkdir -p /opt/pnpm-store \
 && cp -a /pnpm-cache/. /opt/pnpm-store/ \
 && pnpm install --frozen-lockfile --prefer-offline \
 && ./node_modules/.bin/tsx scripts/build.ts --scope artifacts --serial \
 && cp -a /opt/pnpm-store/. /pnpm-cache/
# 源码树只读在这里定稿：运行段直接 COPY 继承权限。若把 chmod 放在运行段，
# 会额外生成一层约 3GB 的全量拷贝（压缩后约 900MB），白白撑大镜像与发布包。
RUN chmod -R a-w /opt/platform-src
# 可选:把额外第三方插件预拉进 store,使内网 pnpm add 能离线命中。
# 用法: docker build --build-arg DSH_OFFLINE_PLUGINS="pkg-a@1.2.3 pkg-b"
ARG DSH_OFFLINE_PLUGINS=""
RUN mkdir -p /opt/plugin-prewarm && cd /opt/plugin-prewarm \
 && printf '{"name":"plugin-prewarm","private":true}\n' > package.json \
 && if [ -n "$DSH_OFFLINE_PLUGINS" ]; then \
      pnpm add $DSH_OFFLINE_PLUGINS; \
    fi \
 && pnpm store path > /opt/pnpm-store-path.txt
FROM node:26.13.1-bookworm-slim AS runtime
# 重建产物(patch 生效时)需要 TS/vite 工具链;插件含原生模块时需要编译工具链。
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates bash git curl jq ripgrep python3 python3-pip make g++ pkg-config procps openssh-client \
      fonts-dejavu-core fonts-liberation fonts-noto-cjk chromium \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --no-cache-dir --break-system-packages python-docx python-pptx openpyxl \
    && npm install -g --silent pnpm@11.28.5
COPY --from=build --chown=node:node /opt/platform-src /opt/platform-src
# 源码树只读：模型的工作目录不应是可写的程序目录，个人技能/产物必须写工作区。
# 只读权限在 build 段已经定稿，COPY 会原样继承，这里不再重复 chmod。
COPY --from=build --chown=node:node /opt/pnpm-store /opt/pnpm-store
COPY --from=build --chown=node:node /opt/plugin-prewarm /opt/plugin-prewarm
COPY --chown=node:node deploy/4090-migration/entrypoint.sh /usr/local/bin/dsh-entrypoint.sh
COPY --chown=node:node deploy/4090-migration/render-profile.py /usr/local/bin/dsh-render-profile.py
COPY --chown=node:node deploy/4090-migration/seed/profiles-web-cordis.patch.yml /opt/dsh/profile-base.yml
# 第三方 WeKnora 知识库插件：内网离线镜像不开放插件市场，构建时烤进镜像；
# profile 用绝对路径 insert 该入口文件（app-boot 会把绝对路径转成 file URL）。
COPY --chown=node:node deploy/4090-migration/weknora /opt/dsh/plugins/dsh-weknora
RUN mkdir -p /var/lib/dsh /workspace /opt/dsh/app-patch \
 && chmod +x /usr/local/bin/dsh-entrypoint.sh /usr/local/bin/dsh-render-profile.py \
 && chown -R node:node /var/lib/dsh /workspace /opt/dsh
# node 用户的 pnpm 全局配置需可写,否则内网装插件时改配置会失败
RUN mkdir -p /home/node/.config/pnpm && chown -R node:node /home/node/.config
# 容器内增量重建产物时,scripts/build.ts 需要这几个公开值;镜像里没有 .git,
# 缺 DSH_CLIENT_COMMIT_HASH 会直接抛 git rev-parse 失败,CLIENT 构建档也必须显式给出。
# 放在 COPY 之后,改动这里不会让上面上千 MB 的 COPY 层缓存失效。
ENV DSH_BUILD_CLIENT_PROFILE=gov \
    DSH_CLIENT_VERSION=0.2.2-rc.4 \
    DSH_CLIENT_COMMIT_HASH=7ccdb7be
# pnpm 11 只认配置文件里的 store-dir,环境变量 npm_config_store_dir 已失效。
# 这里为 node 用户写好全局配置,指向入口脚本播种的持久目录;该目录随数据卷保留,
# 内网新装的插件依赖不会因容器重建而丢失。
RUN pnpm config set store-dir /var/lib/dsh/pnpm-store --global \
 && pnpm config set cache-dir /var/lib/dsh/pnpm-cache --global \
 && pnpm store path
ENV DSH_HOME=/var/lib/dsh \
    DSH_PORT=8082 \
    DSH_BROWSER_EXECUTABLE=/usr/bin/chromium \
    DSH_TELEMETRY_DISABLED=1 \
    DSH_PRODUCT_TELEMETRY_DISABLED=true \
    DSH_PATCH_ENABLED=0 \
    DSH_STORE_SEED=0 \
    NODE_OPTIONS=--max-old-space-size=2048
USER node
WORKDIR /opt/platform-src
EXPOSE 8082
# 入口脚本：解析容器 IP -> 注入模型 Key -> 首次渲染 profile -> 可选补丁 -> 启动 DSH。
# 未传命令时启动 dsh web；docker run <镜像> <命令> 仍可直接执行命令。
ENTRYPOINT ["/usr/local/bin/dsh-entrypoint.sh"]
