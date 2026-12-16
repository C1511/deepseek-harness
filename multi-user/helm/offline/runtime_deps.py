"""Ship production dependency deltas relative to the pinned Linux images."""
from collections import deque
import hashlib
import json
import os
from pathlib import Path
import posixpath
import re
import shutil
import subprocess
import tempfile


TARGET = ["--os=linux", "--cpu=x64", "--libc=glibc", "--ignore-scripts", "--prefer-offline"]
NAME = re.compile(r"(?:@[\w.-]+/)?[\w-][\w.-]*")


def copy_package(files, folder, prefix):
    if folder.is_symlink() or folder.resolve() != folder:
        raise ValueError(f"运行时依赖不能指向外部目录：{folder}")
    if not (folder / "package.json").is_file():
        raise ValueError(f"缺少运行时依赖：{folder}")
    for path in sorted(folder.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"运行时依赖含未处理的链接：{path}")
        if path.is_file():
            files[prefix + "/" + path.relative_to(folder).as_posix()] = path.read_bytes()


def portal(files, source):
    manifest = json.loads(files["portal/package.json"])
    deps = {**manifest.get("dependencies", {}), **manifest.get("optionalDependencies", {})}
    driver = json.loads(files["driver/package.json"])["version"]
    if not deps or deps == {"postgres": driver}:
        return
    npm = shutil.which("npm")
    if not npm:
        raise ValueError("收集门户运行时依赖需要 npm。")
    with tempfile.TemporaryDirectory(prefix="dsh-portal-") as tmp:
        root = Path(tmp).resolve()
        (root / "package.json").write_bytes(files["portal/package.json"])
        lock = source / "package-lock.json"
        if lock.is_file():
            if lock.resolve() != lock:
                raise ValueError(f"不支持链接：{lock}")
            shutil.copyfile(lock, root / lock.name)
        subprocess.run([npm, "ci" if lock.is_file() else "install", "--omit=dev", "--no-bin-links",
                        "--no-audit", "--no-fund", *TARGET], cwd=root, check=True)
        modules = root / "node_modules"
        for name in manifest.get("dependencies", {}):
            if not (modules / name / "package.json").is_file():
                raise ValueError(f"门户依赖未安装：{name}")
        for folder in sorted(modules.glob("*")):
            if folder.name.startswith("."):
                continue
            if folder.name == "postgres" and json.loads((folder / "package.json").read_bytes())["version"] == driver:
                continue
            for pkg in sorted(folder.iterdir()) if folder.name.startswith("@") else [folder]:
                copy_package(files, pkg, "portal/runtime/" + pkg.relative_to(modules).as_posix())
    if any(name.startswith("portal/runtime/") for name in files):
        files["postgres/Dockerfile.portal"] += b"\nCOPY portal/runtime/ /app/node_modules/\n"


def compatible(meta):
    for key, target in (("os", "linux"), ("cpu", "x64"), ("libc", "glibc")):
        values = meta.get(key, [])
        if "!" + target in values or (any(not v.startswith("!") for v in values) and target not in values):
            return False
    return True


def graph(lock):
    # Reference packages by a path of dependency names from a workspace. pnpm
    # virtual store directory names can differ between Windows and Linux.
    routes, edges = {}, {}
    pending = deque()
    for path, item in sorted(lock["importers"].items()):
        if path in (".", "apps/cli", "apps/web") or path.startswith(("packages/", "vendor/", "native/system/")):
            if ".." in path.split("/") or "\\" in path:
                raise ValueError(f"无效工作区路径：{path}")
            routes[path] = [path]
            pending.append((path, item))
    snapshots = lock.get("snapshots", {})
    while pending:
        owner, item = pending.popleft()
        for name, dep in sorted({**item.get("dependencies", {}), **item.get("optionalDependencies", {})}.items()):
            if not NAME.fullmatch(name):
                raise ValueError(f"无效依赖名称：{name}")
            version = dep["version"] if isinstance(dep, dict) else dep
            if version.startswith("link:"):
                target = posixpath.normpath(posixpath.join(owner, version[5:]))
                if target not in routes:
                    raise ValueError(f"缺少工作区依赖：{owner} → {target}")
            else:
                target = version if version in snapshots else name + "@" + version
                meta = lock["packages"][target.split("(")[0]]
                if not compatible(meta):
                    continue
                if target not in routes:
                    routes[target] = routes[owner] + [name]
                    pending.append((target, snapshots[target]))
            edges[owner, name] = target
    return routes, edges


def plan(before, after):
    old, previous = graph(before)
    current, edges = graph(after)
    additions = {}
    for key, route in current.items():
        if len(route) == 1:
            continue
        package = key.split("(")[0]
        if key not in old or before["packages"][package]["resolution"] != after["packages"][package]["resolution"]:
            additions[key] = route
    links = []
    for (owner, name), target in sorted(edges.items()):
        if owner in additions or target in additions or previous.get((owner, name)) != target:
            links.append((owner, name, target))
    # Resolve old locations before changing any link, including for reused
    # transitive dependencies of a package that is being upgraded.
    used = {key for owner, _, target in links for key in (owner, target)}
    existing = {key: old.get(key, current[key]) for key in sorted(used - additions.keys())}
    return additions, existing, links


def locate(root, route):
    modules = root / route[0] / "node_modules"
    for name in route[1:]:
        package = (modules / name).resolve(strict=True)
        if not package.is_relative_to(root) or not (package / "package.json").is_file():
            raise ValueError(f"无效依赖路径：{package}")
        modules = package.parent.parent if package.parent.name.startswith("@") else package.parent
    return package


def include_workspace_peers(root, before, after):
    # New plugins have no node_modules in the base image. pnpm records their
    # local peer providers under devDependencies even when required at runtime.
    for path in sorted(after["importers"].keys() - before["importers"].keys()):
        if not path.startswith(("packages/", "vendor/")) or ".." in path.split("/") or "\\" in path:
            continue
        manifest = json.loads((root / path / "package.json").read_bytes())
        item = after["importers"][path]
        for name in manifest.get("peerDependencies", {}):
            dep = item.get("devDependencies", {}).get(name, {})
            if dep.get("version", "").startswith("link:"):
                item.setdefault("dependencies", {}).setdefault(name, dep)


def workbench(files, root, baseline, pnpm):
    # js-yaml is already installed by the frozen workspace build.
    parse = """const fs = require('node:fs'), yaml = require('js-yaml')
    process.stdout.write(JSON.stringify([0, 'pnpm-lock.yaml'].map(p => yaml.load(fs.readFileSync(p, 'utf8')))))"""
    before, after = json.loads(subprocess.check_output(["node", "-e", parse], cwd=root, input=baseline))
    include_workspace_peers(root, before, after)
    additions, existing, links = plan(before, after)
    for path in sorted(after["importers"].keys() - before["importers"].keys()):
        if path.startswith(("packages/", "vendor/")) and path in existing:
            files["workbench/" + path + "/package.json"] = (root / path / "package.json").read_bytes()
    if not links:
        return
    locations = {}
    if additions:
        # The build has finished. Reinstall for the target platform in this
        # disposable workspace, never inside the developer's checkout.
        subprocess.run([pnpm, "install", "--prod", "--frozen-lockfile", *TARGET],
                       cwd=root, env=dict(os.environ, CI="true"), check=True)
        for key, route in sorted(additions.items()):
            folder = locate(root.resolve(), route)
            manifest = json.loads((folder / "package.json").read_bytes())
            name = manifest["name"]
            if not NAME.fullmatch(name) or key.split("(")[0] != name + "@" + manifest["version"]:
                raise ValueError(f"运行时依赖与锁文件不符：{key}")
            location = ".dsh-deps/" + hashlib.sha256(key.encode()).hexdigest()[:20] + "/node_modules/" + name
            copy_package(files, folder, "workbench/" + location)
            locations[key] = location
    print(f"工作台新增或升级运行时依赖 {len(additions)} 个，更新链接 {len(links)} 个")
    data = dict(existing=existing, locations=locations, links=links)
    files["workbench/.dsh-deps/plan.json"] = json.dumps(data, sort_keys=True).encode()
    files["workbench/.dsh-deps/link.cjs"] = Path(__file__).with_name("link.cjs").read_bytes()
    copy = b"COPY workbench/ /opt/platform-src/\n"
    recipe = files["postgres/Dockerfile.user"]
    if copy not in recipe:
        raise ValueError("工作台镜像缺少依赖复制步骤。")
    files["postgres/Dockerfile.user"] = recipe.replace(copy, copy + b"RUN node /opt/platform-src/.dsh-deps/link.cjs\n", 1)
