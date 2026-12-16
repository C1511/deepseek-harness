"""Build workbench runtime files on the release machine, never on the offline site."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import runtime_deps

ROOT = Path(__file__).resolve().parents[3]
# This branch's first PG release has the same src tree as 60e47e90ed (minus a zip).
# Each upgrade builds on the pinned base images, so deltas must be cumulative.
BASE = "dec6e7bdf767a6eb3297ab2cc7ed668c24a8ed81"


# Only the reviewed Chromium migration is supported. Ignore an optional
# BuildKit syntax directive on line one (the offline image uses its own recipe).
BROWSER_DOCKERFILE = "src/deploy/4090-migration/Dockerfile"
BROWSER_PROFILE = "src/deploy/4090-migration/seed/profiles-web-cordis.patch.yml"
BROWSER_FILES = {BROWSER_DOCKERFILE, BROWSER_PROFILE}
CHROMIUM_SUMS = "59975cb61be89f7c3b73226c358ca5d105d20dea22451e145d4611ef3819c8e6"
CHROMIUM_REQUIRED_PACKAGES = (
    "chromium_", "fontconfig_", "fonts-dejavu-core_", "fonts-liberation_", "fonts-noto-cjk_",
)
# The reviewed manifest is versioned; the packages it lists are downloaded when absent.
CHROMIUM_MANIFEST = ".dsh-build/chromium-bookworm-amd64.SHA256SUMS"
CHROMIUM_IMAGE = "dsh-web:chrome75-layout-v7-k8s"


def browser_changes(changed):
    if not BROWSER_FILES.intersection(changed):
        return False
    required = BROWSER_FILES | {"src/packages/client/browser/package.json", "src/pnpm-lock.yaml",
                                "src/packages/bundle/web-app/cordis.patch.yml",
                                "src/packages/bundle/web-app/package.json"}
    if not required.issubset(changed):
        raise ValueError(f"浏览器部署改动不完整，请检查 {sorted(required - changed)}")
    docker = (ROOT / BROWSER_DOCKERFILE).read_text(encoding="utf-8-sig")
    docker = docker.removeprefix("# syntax=docker/dockerfile:1\n")
    profile = (ROOT / BROWSER_PROFILE).read_text(encoding="utf-8")
    if (hashlib.sha256(docker.encode()).hexdigest() !=
            "6280dbf614ef11ac3a3fba5362937140dbb17c1287912f4450144f87d96f7fd8" or
            hashlib.sha256(profile.encode()).hexdigest() !=
            "acc5a9574b16fcfb1840c779c6a0298e6ba3294a0897953049a8fe938b2a7709"):
        raise ValueError("浏览器部署文件存在未适配的改动，请核对 Dockerfile 和 profiles-web-cordis.patch.yml。")
    return True


def chromium_manifest():
    """Return the reviewed Chromium packages as {package file: SHA-256}; fail unless the manifest is the pinned one."""
    manifest = (ROOT / CHROMIUM_MANIFEST).read_bytes()
    if hashlib.sha256(manifest).hexdigest() != CHROMIUM_SUMS:
        raise ValueError("Chromium 离线依赖清单与固定版本不符。")
    lines = manifest.decode("ascii").splitlines()
    return {name: expected for expected, name in (line.split("  ", 1) for line in lines)}


def download_chromium(packages):
    """Fetch absent Chromium packages by exact version with apt in the pinned base image.

    A first browser build on a machine needs Docker, that image and the Debian 12 repositories.
    Each file is checked in a staging directory before it enters the dependency directory.
    """
    if not shutil.which("docker"):
        raise ValueError("下载 Chromium 离线依赖需要 Docker，请以 root 或 sudo 运行首次打包。")
    if subprocess.run(["docker", "image", "inspect", CHROMIUM_IMAGE], stdout=subprocess.DEVNULL).returncode:
        raise ValueError(f"无法使用固定基础镜像 {CHROMIUM_IMAGE}，请确认打包用户有 Docker 权限且已导入该镜像。")
    folder = ROOT / ".dsh-build/chromium-bookworm-amd64"
    stage = folder.with_name(folder.name + ".download")
    shutil.rmtree(stage, ignore_errors=True)
    stage.mkdir(parents=True)
    try:
        selectors = [name.removesuffix(".deb").rsplit("_", 1)[0].replace("_", "=", 1).replace("%3a", ":")
                     for name in packages]
        try:
            subprocess.run(["docker", "run", "--rm", "--user", "root", "--entrypoint", "sh", "-v", f"{stage}:/out",
                            CHROMIUM_IMAGE, "-c", 'apt-get update && cd /out && exec apt-get download "$@"',
                            "apt-get", *selectors], check=True)
        except subprocess.CalledProcessError as error:
            raise ValueError("无法下载固定版本的 Chromium 离线依赖，请核对构建机的 Debian 软件源；"
                             "固定版本已下架时按运维手册处理。") from error
        folder.mkdir(exist_ok=True)
        for name, expected in packages.items():
            data = (stage / name).read_bytes()
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError(f"下载的 Chromium 离线依赖与固定清单不符：{name}")
            (stage / name).replace(folder / name)
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def add_chromium(files):
    folder = ROOT / ".dsh-build/chromium-bookworm-amd64"
    packages = chromium_manifest()
    missing = [prefix for prefix in CHROMIUM_REQUIRED_PACKAGES
               if not any(name.startswith(prefix) for name in packages)]
    if missing:
        raise ValueError(f"Chromium 离线依赖缺少浏览器或中文字体软件包：{missing}")
    absent = {name: expected for name, expected in packages.items() if not (folder / name).is_file()}
    if absent:
        download_chromium(absent)
    for name, expected in packages.items():
        data = (folder / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"Chromium 离线依赖校验失败：{name}")
        files["chromium/" + name] = data
    files["chromium/profile-base.yml"] = (ROOT / BROWSER_PROFILE).read_bytes().replace(b"\r\n", b"\n")
    recipe = files["postgres/Dockerfile.user"]
    install = b"""USER root
COPY chromium/ /tmp/dsh-chromium/
RUN cd /tmp/dsh-chromium && \\
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends /tmp/dsh-chromium/*.deb && \\
    install -D -m 644 profile-base.yml /opt/dsh/profile-base.yml && \\
    cd / && rm -rf /tmp/dsh-chromium && /usr/bin/chromium --version
ENV DSH_BROWSER_EXECUTABLE=/usr/bin/chromium
"""
    if recipe.count(b"USER root\n") != 1:
        raise ValueError("请核对工作台用户镜像的 Chromium 安装位置。")
    files["postgres/Dockerfile.user"] = recipe.replace(b"USER root\n", install, 1)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8")


def paths(*args):
    return set(git(*args).split("\0")) - {""}


def changes():
    scope = ["src", "multi-user/portal/src", "multi-user/portal/assets", "multi-user/portal/package.json",
             "multi-user/portal/package-lock.json", "multi-user/postgres", "multi-user/helm/dsh", "multi-user/scripts/userctl.mjs",
             "multi-user/helm/offline/update.py", "multi-user/helm/offline/update.sh",
             "multi-user/helm/offline/backup-pg.sh", "multi-user/helm/offline/UPDATE.md",
             "multi-user/helm/preserve-homes.py", "multi-user/helm/site-config.py",
             "multi-user/docker/preview-fix/repair-preview.cjs"]
    unknown = paths("ls-files", "-z", "--others", "--exclude-standard", "--", *scope)
    if unknown:
        raise ValueError(f"发现未跟踪文件，请先 git add 需要发布的文件或移走无关文件：{sorted(unknown)[:5]}")
    if git("ls-files", "-u", "--", *scope):
        raise ValueError("请先解决 Git 合并冲突。")
    if subprocess.run(["git", "cat-file", "-e", BASE + "^{commit}"], cwd=ROOT).returncode:
        raise ValueError(f"缺少发布基线 {BASE}，请使用包含该提交的完整 Git 仓库。")
    changed = paths("diff", "-z", "--name-only", "--no-renames", BASE, "--", *scope)
    unsupported = {name for name in changed if name == "multi-user/postgres/schema.sql"
                   or name.startswith(("src/native/", "src/deploy/"))}
    if browser_changes(changed):
        unsupported -= BROWSER_FILES
    if unsupported:
        raise ValueError(f"原生代码、部署或数据库结构变化需要单独适配：{sorted(unsupported)[:5]}")
    return changed


def runtime_changes(changed):
    workspace = {"src/package.json", "src/pnpm-lock.yaml", "src/pnpm-workspace.yaml"}
    prefixes = ("src/packages/", "src/vendor/", "src/apps/cli/", "src/apps/web/", "src/scripts/",
                "src/patches/", "src/tsconfig", "src/tsdown.")
    return {name[4:] for name in changed
            if (name in workspace or name.startswith(prefixes)) and "/tests/" not in name
            and (not name.endswith(".md") or "/assets/" in name)}


def build(files, changed, commit):
    runtime = runtime_changes(changed)
    if not runtime:
        return
    browser = browser_changes(changed)
    if browser:
        add_chromium(files)
    pnpm = shutil.which("pnpm")
    if not pnpm:
        raise ValueError("工作台有变化，请安装 Node.js 和 pnpm 后重试。")
    print(f"工作台有 {len(runtime)} 项变化，正在临时目录构建 gov 版…", flush=True)
    with tempfile.TemporaryDirectory(prefix="dsh-") as folder:
        root = Path(folder)
        for name in paths("ls-files", "-z", "--", "src"):
            source = ROOT / name
            if not source.exists():  # tracked deletion
                continue
            if source.is_symlink() or not source.is_file() or source.resolve() != source:
                raise ValueError(f"不支持链接或子模块：{name}")
            dest = root / name[4:]
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(source, dest)
        env = dict(os.environ, CI="true", DSH_CLIENT_COMMIT_HASH=commit, DSH_BUILD_CLIENT_PROFILE="gov")
        subprocess.run([pnpm, "install", "--frozen-lockfile", "--prefer-offline"], cwd=root, env=env, check=True)
        subprocess.run([pnpm, "run", "build:artifacts", "--serial"], cwd=root, env=env, check=True)
        collect(files, root, runtime)
        if browser:
            for name in ("packages/bundle/web-app/cordis.patch.yml", "packages/bundle/web-app/package.json",
                         "packages/client/browser/icon.svg", "packages/client/browser/LICENSE"):
                files["workbench/" + name] = (root / name).read_bytes()
            for artifact in ("index.js", "client.js"):
                if not files.get("workbench/packages/client/browser/lib/" + artifact):
                    raise ValueError(f"缺少浏览器构建产物：{artifact}")
        if "pnpm-lock.yaml" in runtime:
            runtime_deps.workbench(files, root, git("show", BASE + ":src/pnpm-lock.yaml").encode(), pnpm)
        if browser:
            # Fail the offline build immediately if the new plugin cannot load.
            files["postgres/Dockerfile.user"] += (
                b'\nRUN cd /opt/platform-src/packages/bundle/web-app && '
                b'node --input-type=module -e "await import(\'@deepseek-ai/dsh-client-browser\')"\n'
            )


def collect(files, root, runtime):
    # Client packages can be inlined into other bundles. Ship their whole compiled
    # output together, excluding build caches, source maps and native dependencies.
    web_only = all(p.startswith("apps/web/") for p in runtime)
    dirs = [root / "apps/web/dist"]
    if not web_only:
        preview = root / "packages/client/ui-sidebar-documentpreview/lib"
        if (preview / "client.defineProperty.js").is_file():
            subprocess.run(["node", ROOT / "multi-user/docker/preview-fix/repair-preview.cjs",
                            preview, "--rebuilt"], check=True)
        for pattern in ("packages/*/*/lib", "vendor/*/lib", "apps/cli/lib"):
            dirs.extend(root.glob(pattern))
    overlay = {}
    for folder in dirs:
        for path in folder.rglob("*"):
            if path.is_symlink():
                raise ValueError(f"构建产物不能包含链接：{path}")
            if not path.is_file() or path.name.endswith((".map", ".tsbuildinfo", ".d.ts")):
                continue
            overlay[path.relative_to(root).as_posix()] = path.read_bytes()
    for name in runtime:
        if ("/locale/" in name or "/assets/" in name) and "/src/" not in name and not name.startswith("apps/web/"):
            if not (root / name).is_file():
                raise ValueError(f"删除独立资源需要同步调整镜像：{name}")
            overlay[name] = (root / name).read_bytes()
    required = ["apps/web/dist/index.html"]
    if not web_only:
        required += ["packages/session/session-persistence-jsonl/lib/index.js",
                     "packages/client/ui-sidebar-documentpreview/lib/client.js", "apps/cli/lib/bin.js"]
    for name in required:
        if not overlay.get(name):
            raise ValueError(f"工作台构建缺少产物：{name}")
    recipe = files["postgres/Dockerfile.user"]
    if b"USER root\n" not in recipe:
        raise ValueError("请检查工作台 Dockerfile 的构建顺序。")
    recipe = recipe.replace(b"USER root\n", b"USER root\nRUN rm -rf /opt/platform-src/apps/web/dist\n"
                            b"COPY workbench/ /opt/platform-src/\n", 1)
    if not web_only:
        # The legacy repair checks exact hashes of the original Chrome 75 bundles.
        # Fresh builds must not contain the broken cross-factory import.
        for name, data in overlay.items():
            if "/ui-sidebar-documentpreview/lib/client" in name and b'require("./client.defineProperty.js")' in data:
                raise ValueError(f"新构建仍含旧预览模块引用，请修复后重试：{name}")
        repair = b" && \\\n    node /opt/dsh/pg/repair-preview.cjs /opt/platform-src/packages/client/ui-sidebar-documentpreview/lib"
        if repair not in recipe:
            raise ValueError("请检查工作台 Dockerfile 的预览修复步骤。")
        recipe = recipe.replace(repair, b"")
    files["postgres/Dockerfile.user"] = recipe
    files.update({"workbench/" + name: data for name, data in overlay.items()})
