# 版本管理与发包规范

本规范适用于本仓库根目录（`src/`、`multi-user/`、`design/` 统一由一个 Git 仓库管理）。
任何 agent 在执行提交、合并、导出 bundle、打标签、构建镜像、生成发布包之前，必须先读本文件。
与 `project_rules.md` 冲突时，镜像重建、测试范围、危险操作以 `project_rules.md` 为准。

## 1. 仓库边界

### 1.1 纳入版本控制

- `src/`：DSH 源码（上游 fork + 盅友定制）。
- `multi-user/`：门户、调度、Nginx、Docker、脚本、部署文档。
- `design/`：登录、启动、错误页静态稿。
- `.trae/rules/`：团队规则。

### 1.2 不入库

- `dist/`、`release/`：镜像 tar 与发布包，属于构建产物。
- `.screenshots/`：测试截图。
- `node_modules/`、`lib/`、`dist/`、`.build/` 等依赖与构建输出。
- `multi-user/deploy/deploy.sh`：部署机本地配置；仓库只保留 `deploy.sh.template`。
- `.env`、密钥、证书、token、真实域名与内网地址。

判断标准：能由源码或命令重新生成的，不入库；只对某台机器有效的配置，不入库。

## 2. 分支模型

- `main`：集成分支，只接受合并，不直接提交。
- `dev/<name>`：个人开发分支，日常提交在这里。
- `feature/<topic>`：跨人协作的功能分支（可选）。
- `upstream`：上游源码 vendor 分支，目录结构同样是 `src/...`。
- `hotfix/<topic>`：从发布 tag 拉出的紧急修复分支。

## 3. 提交规则

- 一个提交只做一件事；提交信息使用 `feat|fix|docs|refactor|test|chore|build: 摘要`。
- 提交前必须查看 `git status` 与 `git diff --staged`。
- 禁止 `git add -A` / `git add .` 盲加；按文件或目录添加（首次建立基线时除外，必须先确认 `.gitignore` 与 `git status`）。
- 禁止提交生成物、依赖、密钥、部署机本地配置。
- 禁止强制推送、`git reset --hard` 清理他人改动、改写已共享历史。
- 只有用户明确要求时才执行 commit / merge / bundle / tag；agent 不自动提交。
- 提交后确认 `git status` 干净，未跟踪文件符合预期。

## 4. 离线交换（bundle）

### 4.1 前置条件

所有参与者必须从同一个基线提交开始。禁止各自 `git init` 后提交同一批文件，否则根提交不同，历史无法合并。

### 4.2 基线

```bash
git bundle create dist/dsh-baseline.bundle --all
git bundle verify dist/dsh-baseline.bundle
sha256sum dist/dsh-baseline.bundle
```

对方接入：

```bash
git clone dsh-baseline.bundle dsh-src-20261204
cd dsh-src-20261204
git remote remove origin
```

### 4.3 个人增量

```bash
git bundle create dist/dsh-<name>-<yyyymmdd>-<n>.bundle main..dev/<name>
git bundle verify dist/dsh-<name>-<yyyymmdd>-<n>.bundle
```

### 4.4 集成者收编并回发

```bash
git fetch dist/dsh-<name>-<yyyymmdd>-<n>.bundle dev/<name>:dev/<name>
git log --oneline --graph --all
git diff main...dev/<name>
git merge --no-ff dev/<name>
git bundle create dist/dsh-main-<yyyymmdd>.bundle main
```

其他人同步新基线：

```bash
git fetch dist/dsh-main-<yyyymmdd>.bundle main:refs/remotes/integrator/main
git merge integrator/main
```

### 4.5 交换纪律

- 只交换 bundle，不用目录 zip 覆盖对方工作区来“合并”。
- 收到 bundle 后先 `git bundle verify`，传输后核对 SHA256。
- 通过 IM 或网盘传输前先加密（例如 7z AES-256），并确认该通道被允许。
- 每个功能完成或至少每周交换一次；不要积压超过一周。
- 命名固定：个人包 `dsh-<name>-<yyyymmdd>-<n>.bundle`，集成包 `dsh-main-<yyyymmdd>.bundle`。
- 同一时间只设一名集成者，负责 `main` 与回发基线。

## 5. 合并与冲突

- 合并前查看 `git log --graph --oneline --all` 与 `git diff main...dev/<name>`。
- 冲突逐处确认，禁止整文件 `--ours` / `--theirs` 全选。
- 合并后按改动面运行相关测试。
- 合并保留 `--no-ff`，保留分支历史。
- 合并完成后立即回发新的 `dsh-main-<日期>.bundle`。

## 6. 版本号、标签与镜像

- 客户版本跟随上游，例如 `0.2.2-rc.4`。
- Git tag：`v<客户版本>-<短提交>`，例如 `v0.2.2-rc.4-c7e7f66`。
- 镜像 tag：`dsh-zhongyou:<客户版本>-<短提交>`。
- 每个交付镜像必须有对应 tag；tag 指向的提交必须已经合并到 `main`。
- `src/deploy/4090-migration/BUILD_COMMIT.txt` 记录 fork、upstream base、client version、client commit、image tag、built on。
- 上游升级沿用上游版本；仅定制改动递增 `rc.N` 或次版本，不随意跳号。

## 7. 发包节奏

版本迭代与发包是同一条链：

```text
开发 → bundle 交换 → 合并 main → 打 tag → 构建镜像 → 生成发布包 → 校验 → 交付 → 部署验收
```

### 7.1 日常迭代

- 频率：按功能或每天/每周。
- 只交换 bundle，不构建镜像、不出发布包。
- 集成者保持 `main` 可构建、可测试。

### 7.2 里程碑发布

1. 冻结：所有 `dev/*` 合并到 `main`，`git status` 干净。
2. 测试：按改动面运行必要测试（见第 8 节）。
3. 打 tag：`git tag -a v<客户版本>-<短提交> -m "<说明>"`。
4. 构建镜像：一批改动只构建一次；构建前确认是否确实需要重建。
5. 更新 `BUILD_COMMIT.txt`。
6. 生成发布包（标签建议直接使用 tag 名）：
   - 完整包：`bash multi-user/scripts/make-full-release.sh <标签>`
     产物：`release/dsh-platform-release-<标签>/`、`dist/dsh-platform-release-<标签>.tar`、`.sha256`。
   - 更新包：`bash multi-user/scripts/make-release.sh <标签>`
     产物：`dist/dsh-update-<标签>.tar.gz`、`.sha256`。
   - `dist/` 下必须存在三个镜像 tar：`dsh-zhongyou-*.tar`、`dsh-portal-*.tar`、`nginx-*.tar`。
7. 校验：核对 SHA256、检查 `images.txt`、确认发布包内已剥离 `deploy.sh` 且 `deploy.sh.template` 只含占位值。
8. 交付：发布 tar + SHA256 + 镜像 tar + 版本说明。
9. 记录：tag、镜像 tag、包 SHA256、部署结果。

### 7.3 热修复

- 从发布 tag 拉 `hotfix/<topic>`。
- 修复后合并 `main`，打新 tag，只重建受影响的镜像并重新出包。
- 只改 `multi-user/portal/src` 或 `assets`：只重建门户镜像。
- 改 `src/`、DSH entrypoint、DSH profile 模板：重建 DSH 镜像。
- 只改 `multi-user/` 脚本、文档、测试：不重建镜像。

## 8. 测试

按改动面选择，不默认跑全套：

- JS/ESM：`node --check <file>`。
- 门户登录、会话、CSRF、验证码、账号：`node multi-user/portal/test/smoke.mjs`。
- 调度、实例生命周期、多用户规模：`node multi-user/portal/test/load-50.mjs`。
- Docker 驱动、entrypoint、镜像内行为：`node multi-user/portal/test/docker-e2e.mjs`。
- Shell：`bash -n <file>`。

同一改动未再变更时，不重复跑已通过的测试。全套测试与真实镜像构建只在用户明确要求或发版评审时执行。

## 9. 镜像重建

- 默认不重建；任何 `docker build`、`docker save`、重新导出 `dist/*.tar` 前必须先询问用户。
- 多轮开发把改动攒起来，全部完成后统一重建一次。
- 版本管理初始化、`.gitignore`、`.gitattributes`、rules 改动：不需要重建镜像。

## 10. 安全与合规

- 代码只通过 bundle、移动介质或加密压缩包交换；不上传 GitHub、公网网盘或未批准的云服务。
- IM 传输前加密并核对 SHA256。
- 仓库内不出现真实域名、内网 IP、密钥、证书、token；模板只保留占位值。
- 不执行会删除用户数据的清理命令。

## 11. 新同事接入

1. 拿到 `dsh-baseline.bundle` 与 SHA256，核对一致。
2. `git clone dsh-baseline.bundle dsh-src-20261204`。
3. `git remote remove origin`。
4. 配置身份与 Windows 兼容项：

   ```bash
   git config user.name "姓名"
   git config user.email "邮箱"
   git config core.longpaths true
   git config core.autocrlf false
   ```

5. 创建个人分支：`git checkout -b dev/<name>`。
6. 只复制自己改过的文件，用 `git status` 确认差异范围。
7. 按功能拆分提交，导出 bundle。
8. 收到他人 bundle 后先 `git bundle verify`，再 fetch / merge。

## 12. Agent 禁止事项

- 不自动 commit、push、bundle、tag，除非用户明确要求。
- 不提交 `dist/`、`release/`、`.build/`、`node_modules/`。
- 不整树覆盖他人工作区来“合并”。
- 不改写已共享历史，不强制推送。
- 不擅自重建镜像，不擅自重跑全套测试。
- 不把真实部署值写入 `deploy.sh.template`。
