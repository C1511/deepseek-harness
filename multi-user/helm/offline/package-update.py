"""Build a reproducible application-only update with the previously vendored PG driver."""
import argparse
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import textwrap
import runtime_deps
import workbench

APP = Path(__file__).resolve().parents[2]
BUILD = APP.parent / ".dsh-build"
RELEASE = APP.parent / "release"
NAME = "dsh-update-60e47e90ed"
SOURCE_HASH = "461e9f74247862fb3f4e4a7cd6f74464ca002bde70a723f9a4f6e5b70f59091f"
DEPENDENCY_HASH = "5caac71ad050c5da9b5c80c37a18b1d194e015250bf5115312a75e3efc9ec6f1"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checksums(files):
    return "".join(f"{digest(files[n])}  {n}\n" for n in sorted(files)).encode()


def dependencies(source):
    # Team members can reuse a previous release without keeping the original
    # build directory. Never execute the supplied script or import its app code.
    data = source.read_bytes()
    if data.startswith(b"#!"):
        body = data.split(b"<<'DSH_ARCHIVE'\n", 1)[-1].split(b"\nDSH_ARCHIVE\n", 1)[0]
        data = base64.b64decode(b"".join(body.split()), validate=True)
    legacy = digest(data) == SOURCE_HASH
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as old:
        for member in old:
            name = member.name if legacy else member.name.partition("/")[2]
            if member.isfile() and (name.startswith("driver/") or name in ("base-tags.tsv", "helm/offline/nginx-60e.conf")):
                files[name] = old.extractfile(member).read()
        if legacy:
            tags = files["base-tags.tsv"].splitlines()
            files["base-tags.tsv"] = b"".join(line + b"\n" for line in tags if line.startswith(b"dsh-"))
            original = old.extractfile("helm/dsh/templates/nginx.yaml").read().decode()
            files["helm/offline/nginx-60e.conf"] = textwrap.dedent(original.split("default.conf: |", 1)[1]).strip().encode()
    if digest(checksums(files)) != DEPENDENCY_HASH:
        raise ValueError("Unexpected offline driver, base images or Nginx baseline")
    return files


def find_source():
    for name in ("dsh-pg-fix-60e-incremental.tgz", NAME + ".sh", NAME + ".tar.gz"):
        if (BUILD / name).is_file():
            return BUILD / name
    previous = list(RELEASE.glob("dsh-*/" + NAME + ".sh"))
    if previous:
        return max(previous, key=lambda path: path.stat().st_mtime)
    raise ValueError(f"请将上次可信发布的 {NAME}.sh 放入 {BUILD}，或用 --source 指定路径。")


def payload(source, changed, commit):
    files = dependencies(source)
    for pattern in (
        "helm/dsh/*.yaml", "helm/dsh/templates/*.yaml", "helm/dsh/templates/*.tpl",
        "helm/site-config.py", "helm/preserve-homes.py", "helm/offline/backup-pg.sh",
        "helm/offline/update.py", "helm/offline/upgrade_values.py", "portal/package.json", "portal/src/main.mjs",
        "portal/assets/profile-base.yml", "scripts/userctl.mjs", "postgres/Dockerfile.portal", "postgres/Dockerfile.user",
        "postgres/session.mjs", "postgres/install-provider.mjs", "docker/preview-fix/repair-preview.cjs",
    ):
        matches = [path for path in APP.glob(pattern) if path.is_file()]
        if not matches:
            raise FileNotFoundError(pattern)
        for path in matches:
            name = path.relative_to(APP).as_posix()
            if path.resolve() != path:
                raise ValueError(f"不支持链接：{name}")
            files[name] = path.read_bytes().replace(b"\r\n", b"\n")
    # Replace the entire small portal source directory. Unchanged large media
    # already exist on the pinned image and stay out of the delivery.
    for path in workbench.paths("ls-files", "-z", "--", "multi-user/portal/src", "multi-user/portal/assets",
                                "multi-user/postgres/*.mjs"):
        name = path.removeprefix("multi-user/")
        if name in files or name == "postgres/import.mjs" or (
                name.startswith("portal/assets/") and path not in changed):
            continue
        local = APP / name
        if name.startswith("postgres/") and local.parent != APP / "postgres":
            raise ValueError(f"请在 Dockerfile 中配置子目录的安装路径：{name}")
        if not local.exists():
            continue
        if local.resolve() != local or not local.is_file() or any(p.startswith(".") for p in Path(name).parts) or (
                local.suffix.lower() not in {".mjs", ".js", ".cjs", ".html", ".css", ".json", ".svg", ".png",
                                             ".jpg", ".jpeg", ".webp", ".mp4", ".ico", ".gif", ".woff", ".woff2"}):
            raise ValueError(f"请确认新增文件的类型和安装路径：{path}")
        files[name] = local.read_bytes()
    for name in changed:
        if name.startswith("multi-user/portal/assets/") and not (APP.parent / name).exists():
            raise ValueError(f"删除基础镜像中的资源需要同步调整 Dockerfile：{name}")
    # The port always comes from the existing release and the on-site values.
    chart = "helm/dsh/values.yaml"
    files[chart] = files[chart].replace(b"nodePort: 31875\n", b"nodePort: null\n")
    # site-config.py only needs the image default. Never ship a test dataParent or hostname.
    files["helm/pg-server/values.yaml"] = b"image: postgres:17-alpine\n"
    for src, dest in (("update.sh", "update.sh"), ("UPDATE.md", "README.md")):
        files[dest] = (APP / "helm/offline" / src).read_bytes().replace(b"\r\n", b"\n")
    runtime_deps.portal(files, APP / "portal")
    workbench.build(files, changed, commit)
    if any(any(c in name for c in "\r\n\\") for name in files):
        raise ValueError("文件名包含校验清单不支持的换行或反斜杠。")
    files["SHA256SUMS"] = checksums(files)
    return files


def write_checksum(path):
    checksum = f"{digest(path.read_bytes())}  {path.name}\n"
    path.with_name(path.name + ".sha256").write_bytes(checksum.encode())
    print(checksum.strip(), path.stat().st_size, "bytes")


def package(files, dest):
    path = dest / (NAME + ".tar.gz")
    script = dest / (NAME + ".sh")
    with path.open("wb") as out, gzip.GzipFile(filename="", fileobj=out, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as archive:
            for name, data in sorted(files.items()):
                item = tarfile.TarInfo(NAME + "/" + name)
                item.mode = 0o755 if name.endswith(".sh") else 0o644
                item.size = len(data)
                archive.addfile(item, io.BytesIO(data))
    write_checksum(path)
    archive = path.read_bytes()
    version = digest(files["SHA256SUMS"])[:12]
    template = (APP / "helm/offline/one-click.sh.in").read_text(encoding="utf-8")
    wrapper = template.replace("@VERSION@", version).replace("@SHA256@", digest(archive))
    script.write_bytes(wrapper.encode().replace(b"@ARCHIVE@", base64.encodebytes(archive).rstrip()))
    script.chmod(0o755)
    encoded = script.read_bytes().partition(b"<<'DSH_ARCHIVE'\n")[2].partition(b"\nDSH_ARCHIVE\n")[0]
    if base64.b64decode(encoded) != archive:
        raise ValueError("单文件脚本中的压缩包与原始产物不一致。")
    write_checksum(script)
    shutil.copyfile(APP / "helm/offline/OPERATIONS.md", dest / "OPERATIONS.md")
    # Also usable with existing releases, without changing their application image tags.
    verifier = dest / "verify-events.py"
    verifier.write_bytes((APP / "helm/offline/verify-events.py").read_bytes().replace(b"\r\n", b"\n"))
    write_checksum(verifier)
    return version


def publish(source, dest=None):
    changed = workbench.changes()
    commit = workbench.git("rev-parse", "HEAD").strip()
    print(f"源码 {commit[:10]}，离线依赖 {source}")
    files = payload(source, changed, commit)
    parent = dest.parent if dest else RELEASE
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        stage = Path(tmp) / "kit"
        stage.mkdir()
        version = package(files, stage)
        script = stage / (NAME + ".sh")
        report = {
            "version": version, "base": workbench.BASE, "commit": commit,
            "dirty": bool(workbench.git("status", "--porcelain", "--", "src", "multi-user")),
            "changed": sorted(changed), "script_sha256": digest(script.read_bytes()),
            "workbench_files": sum(n.startswith("workbench/") for n in files),
            "runtime_dependency_files": sum(n.startswith("portal/runtime/") or
                                            (n.startswith("workbench/.dsh-deps/") and "/node_modules/" in n)
                                            for n in files),
        }
        (stage / "release.json").write_bytes((json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode())
        print(f"应用版本 {version}，工作台产物 {report['workbench_files']} 个，"
              f"额外运行时依赖文件 {report['runtime_dependency_files']} 个")
        # Changes to operations docs, the wrapper or build provenance need their
        # own directory even if the deployed image version stays the same.
        delivery = digest(checksums({p.name: p.read_bytes() for p in stage.iterdir()}))[:8]
        target = dest or RELEASE / f"dsh-{version}-{delivery}"
        if target.exists() and any(target.iterdir()):
            if any(not (target / p.name).is_file() or (target / p.name).read_bytes() != p.read_bytes()
                   for p in stage.iterdir()):
                raise ValueError("目标目录已有其他交付物，请用 --dest 指定新目录。")
            print("已存在相同交付物，保留原文件。")
            return target
        if target.exists():
            for item in stage.iterdir():
                item.rename(target / item.name)
        else:
            stage.rename(target)
        return target


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description="生成已有 DSH Helm + PostgreSQL 站点的离线增量更新包")
    cli.add_argument("--source", type=Path, help="上一版 .sh、.tar.gz 或原始驱动 .tgz")
    cli.add_argument("--dest", type=Path, help="指定独立输出目录，默认 release/dsh-<应用版本>-<交付摘要>")
    args = cli.parse_args()
    try:
        result = publish(args.source or find_source(), args.dest)
        print(f"交付目录 {result.resolve()}\n请按 OPERATIONS.md 交付脚本、校验文件和核对工具。")
    except (OSError, ValueError, KeyError, EOFError, tarfile.TarError, subprocess.CalledProcessError) as error:
        sys.exit(f"打包失败：{error}")
