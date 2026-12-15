"""Offline, in-place application upgrade for an existing DSH PostgreSQL release."""
import argparse
import copy
import fcntl
import hashlib
import importlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

try:
    import yaml
except ImportError:
    sys.exit("请先安装 python3-yaml。")

KIT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(KIT / "helm"))
sys.path.insert(0, str(KIT / "helm/offline"))
import upgrade_values

homes = importlib.import_module("preserve-homes")
require = homes.require
VERSION = hashlib.sha256((KIT / "SHA256SUMS").read_bytes()).hexdigest()[:12]
IMAGES = {role + "Image": f"dsh-{name}:pg-60e-{VERSION}"
          for role, name in (("portal", "portal"), ("user", "web"))}
COUNTS = ("select (select count(*) from dsh.accounts), (select count(*) from dsh.chat_sessions), "
          "(select count(*) from dsh.chat_events)")


def output(*cmd):
    return subprocess.check_output(cmd, text=True).strip()


def run(*cmd):
    subprocess.run(cmd, check=True)


def settings_path(filename):
    if filename:
        return Path(filename).resolve(strict=True)
    choices = {f.resolve() for folder in (Path.cwd(), KIT, KIT / "helm", KIT.parent)
               for f in [folder / "values-import.yml"] if f.is_file()}
    require(len(choices) == 1, "未找到唯一的 values-import.yml，请显式指定内网配置文件路径。")
    return choices.pop()


def manifest(text):
    result = {}
    for obj in yaml.safe_load_all(text):
        if obj:
            key = obj["kind"], obj["metadata"]["name"]
            require(key not in result, f"重复资源 {key}")
            result[key] = obj
    return result


def container(deploy, name="portal"):
    app, = [c for c in deploy["spec"]["template"]["spec"]["containers"] if c["name"] == name]
    return app


def env(app, name):
    item, = [e for e in app["env"] if e["name"] == name]
    return item


def check_diff(old, new, release, current, target):
    # Normalize only changes owned by this release. Never print a rendered manifest.
    compare = copy.deepcopy(new)
    upgrade_values.normalize(old, compare, release, current, target)
    key = ("Deployment", release + "-portal")
    config = ("ConfigMap", release + "-nginx")
    before, after = old[key], compare[key]
    app, candidate = container(before), container(after)
    require(candidate["image"] == IMAGES["portalImage"] and
            env(candidate, "DSH_IMAGE")["value"] == IMAGES["userImage"], "镜像覆盖未生效。")
    cookie = env(candidate, "DSH_COOKIE_PREFIX")["value"] + "_csrf"
    nginx = new[config]["data"]["default.conf"].strip()
    require(f'name="dsh-portal-csrf-cookie" content="{cookie}"' in nginx,
            "Nginx 和门户的 CSRF Cookie 名不一致。")
    baseline = (KIT / "helm/offline/nginx-60e.conf").read_text().replace(
        "{{ .Values.clusterDomain }}", env(app, "DSH_CLUSTER_DOMAIN")["value"])
    require(old[config]["data"]["default.conf"].strip() in (baseline, nginx),
            "当前 Helm 版本有自定义 Nginx 配置，请先合并定制内容。")
    candidate["image"] = app["image"]
    env(candidate, "DSH_IMAGE")["value"] = env(app, "DSH_IMAGE")["value"]
    if "labels" not in before["metadata"]:
        require(after["metadata"]["labels"] == before["spec"]["template"]["metadata"]["labels"],
                "门户标签不匹配。")
        del after["metadata"]["labels"]
    annotations = before["spec"]["template"]["metadata"]["annotations"]
    after["spec"]["template"]["metadata"]["annotations"]["checksum/nginx"] = annotations["checksum/nginx"]
    compare[config]["data"]["default.conf"] = old[config]["data"]["default.conf"]
    changes = sorted(k for k in old.keys() | compare.keys() if old.get(k) != compare.get(k))
    require(not changes, f"检测到升级范围外的资源变化 {changes[:6]}，请核对内网配置及当前 Helm 版本。")


def image_info(tag):
    result = subprocess.run(["docker", "image", "inspect", "-f", "{{json .}}", tag],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    return json.loads(result.stdout) if result.returncode == 0 else None


def image_plan(role, current):
    target = IMAGES[role + "Image"]
    info = image_info(target)
    if info:
        require((info["Config"].get("Labels") or {}).get("dsh.update") == VERSION,
                f"本地镜像标签已被占用 {target}")
        return None
    # The original PG workbench has already had install-provider.mjs applied.
    base, pg = ("dsh-portal:k8s-v5", "dsh-portal:pg-test-v3") if role == "portal" else (
        "dsh-web:chrome75-layout-v7-k8s", "dsh-web:chrome75-pg-test-v4")
    ids = dict(line.split() for line in Path("base-tags.tsv").read_text().splitlines())
    for tag in dict.fromkeys([base, current, pg]):
        info = image_info(tag)
        if info and info["Id"] in (ids[base], ids[pg]):
            require(re.fullmatch(r"[a-zA-Z0-9_./:@-]+", tag), "不支持的 Docker 镜像名。")
            return tag, info["Id"] == ids[pg]
    raise ValueError(f"缺少匹配的本地镜像 {base} 或 {pg}，请从原离线包恢复对应镜像。")


def build(role, plan, temp):
    if not plan:
        return
    tag, pg = plan
    dockerfile = "postgres/Dockerfile." + role
    recipe = Path(dockerfile).read_text().split("\n", 1)[1]
    # A rebuilt workbench replaces the patched provider even on the old PG image.
    if pg and role == "user" and not Path("workbench/packages/session/session-persistence-jsonl/lib/index.js").is_file():
        recipe = recipe.replace("node /opt/dsh/pg/install-provider.mjs && \\\n    ", "")
        require("install-provider.mjs" not in recipe, "旧 PG 镜像不能重复安装会话驱动。")
    data = ("FROM " + tag + "\n" + recipe).encode()
    # Only files listed by the packager may enter the Docker build context.
    context = Path(temp) / role
    for line in Path("SHA256SUMS").read_text().splitlines():
        name = line.split("  ", 1)[1]
        if name.startswith(("portal/", "driver/", "scripts/", "docker/", "postgres/")) or (
                role == "user" and name.startswith(("workbench/", "chromium/"))):
            dest = context / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(name, dest)
            mode = 0o644
            if name.startswith(("workbench/.dsh-deps/", "portal/runtime/")):
                # The archive traverses Windows and loses Unix execute bits.
                with dest.open("rb") as stream:
                    if stream.read(4).startswith((b"\x7fELF", b"#!")):
                        mode = 0o755
            dest.chmod(mode)
    # update.sh keeps backups private with umask 077. Docker COPY preserves
    # directory modes, and the workbench runs as uid 1000.
    for directory in context.rglob("*"):
        if directory.is_dir():
            directory.chmod(0o755)
    (context / dockerfile).write_bytes(data)
    run("docker", "build", "--network=none", "--pull=false", "--no-cache", "--label", "dsh.update=" + VERSION,
        "-f", context / dockerfile, "-t", IMAGES[role + "Image"], context)


def revision(ns, rel):
    status = json.loads(output("helm", "status", rel, "-n", ns, "-o", "json"))
    require(status["info"]["status"] == "deployed", f"{ns}/{rel} 当前不是 deployed 状态。")
    return int(status["version"])


def user_deployments(ns, selector):
    return {d["metadata"]["name"]: d for d in homes.kubectl(ns, "deployments", "-l", selector)["items"]}


def check_services(ns, rel, current, target, *, applied=False):
    moving = current["nodePort"] != target["nodePort"]
    if moving and not applied:
        services = json.loads(output("kubectl", "get", "services", "-A", "-o", "json"))["items"]
        for svc in services:
            meta = svc["metadata"]
            ports = svc["spec"].get("ports", [])
            require(all(p.get("nodePort") != target["nodePort"] for p in ports)
                    and svc["spec"].get("healthCheckNodePort") != target["nodePort"],
                    f"nodePort {target['nodePort']} 已被 {meta['namespace']}/{meta['name']} 占用。")
        services = [s for s in services if s["metadata"]["namespace"] == ns]
    else:
        services = homes.kubectl(ns, "services")["items"]
    by_name = {s["metadata"]["name"]: s["spec"] for s in services}
    values = target if applied else current
    require(by_name[rel + "-portal"]["ports"][0]["nodePort"] == values["nodePort"],
            "现网 nodePort 与预期不符。")
    for slot in range(1, target["slots"] + 1):
        expected = upgrade_values.slot_service(rel, slot)
        name = expected["metadata"]["name"]
        if slot > values["slots"]:
            require(name not in by_name, f"新增槽位 Service 已存在 {name}，请先核对归属。")
            continue
        spec = by_name.get(name, {})
        ports = spec.get("ports", [])
        require(spec.get("selector") == expected["spec"]["selector"] and spec.get("type") == "ClusterIP"
                and len(ports) == 1 and ports[0].get("protocol") == "TCP"
                and expected["spec"]["ports"][0].items() <= ports[0].items(),
                f"工作台 Service 缺失或路由与预期不符 {name}。")


def portal_health(ns, rel):
    # Use the same local Docker runtime as the PG checks. kubectl exec also
    # needs a separate streaming connection from the API server to kubelet.
    label = f"app.kubernetes.io/instance={rel},dsh-role=portal"
    pods = [p for p in homes.kubectl(ns, "pods", "-l", label)["items"]
            if not p["metadata"].get("deletionTimestamp")]
    require(len(pods) == 1, "无法确定唯一的门户 Pod。")
    pod = pods[0]
    statuses = [c for c in pod["status"].get("containerStatuses", []) if c["name"] == "portal"]
    require(len(statuses) == 1 and statuses[0].get("ready"), "门户容器尚未就绪。")
    cid = statuses[0].get("containerID", "")
    require(re.fullmatch(r"docker://[a-f0-9]{64}", cid), "无法识别门户 Docker 容器。")
    probe = ("fetch('http://127.0.0.1:3100/_dsh/health',{signal:AbortSignal.timeout(10000)})"
             ".then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))")
    result = subprocess.run(["docker", "exec", cid.removeprefix("docker://"), "node", "-e", probe])
    require(result.returncode == 0, f"门户容器内 /_dsh/health 检查未通过，退出码 {result.returncode}。")


def verify(ns, rel, db, selector, previous, counts, current, target):
    print("检查门户、工作台、持久化挂载和数据库记录数…")
    run("kubectl", "-n", ns, "rollout", "status", "deployment/" + rel + "-portal", "--timeout=10m")
    portal = homes.kubectl(ns, "deployment", rel + "-portal")
    upgrade_values.check_portal(portal, target)
    check_services(ns, rel, current, target, applied=True)
    require(container(portal)["image"] == IMAGES["portalImage"] and
            env(container(portal), "DSH_IMAGE")["value"] == IMAGES["userImage"], "门户镜像未更新。")
    portal_health(ns, rel)
    users = user_deployments(ns, selector)
    require(users.keys() == previous.keys(), "工作台清单发生变化，请保持停写并核对。")
    for name, deploy in users.items():
        app = container(deploy, "dsh")
        mounts = {m["mountPath"]: m for m in app["volumeMounts"]}
        owner = mounts["/var/lib/dsh"]["subPath"].split("/")[1]
        original = {m["mountPath"]: m for m in container(previous[name], "dsh")["volumeMounts"]}
        require(app["image"] == IMAGES["userImage"] and
                original["/var/lib/dsh"]["subPath"] == f"users/{owner}/home" and
                mounts["/home/node"]["name"] == "data" and
                mounts["/home/node"]["subPath"] == f"users/{owner}/user-home" and
                mounts["/workspace"]["name"] == "workspaces" and
                mounts["/workspace"]["subPath"] == f"{owner}/workspace" and
                deploy["spec"]["replicas"] == previous[name]["spec"]["replicas"],
                f"工作台 {name} 镜像、挂载或副本数不符。")
    if users:
        run("kubectl", "-n", ns, "rollout", "status", "deployment", "-l", selector, "--timeout=10m")
    actual = output("docker", "exec", db, "psql", "-X", "-U", "postgres", "-d", "dsh", "-Atc", COUNTS)
    require(actual == counts, f"账号|会话|事件数量发生变化 {counts} → {actual}，请保持停写并核对。")
    print(f"已核对 {len(users)} 个工作台，账号|会话|事件 {actual}")


def accept_deployment(ns, rel, db, selector, previous, counts, current, target, *, backup=None):
    try:
        verify(ns, rel, db, selector, previous, counts, current, target)
    except (Exception, KeyboardInterrupt) as error:
        if isinstance(error, subprocess.CalledProcessError):
            cmd = error.cmd
            action = cmd[3] if cmd[:2] == ["kubectl", "-n"] else cmd[1]
            reason = f"{cmd[0]} {action} 退出码 {error.returncode}"
        else:
            reason = str(error) if isinstance(error, ValueError) else type(error).__name__
        location = f" 备份位于 {backup}。" if backup else ""
        sys.exit(f"Helm 已部署，验收未通过，未自动回滚。原因为 {reason}\n"
                 f"请保持停写，核对 helm history {rel} -n {ns} 和验收结果。{location}")
    print("验收通过。")


def upgrade(args, temp, site, ns, root, hostname):
    portals = homes.portals_in(ns)
    require(len(portals) == 1, "目标命名空间必须已有且仅有一个 DSH 门户。")
    portal = portals[0]
    spec = portal["spec"]["template"]
    rel = spec["metadata"]["labels"]["app.kubernetes.io/instance"]
    require(portal["metadata"]["name"] == rel + "-portal" and re.fullmatch(r"[a-z0-9][-a-z0-9.]*", rel),
            "无法匹配现有 Helm 应用。")
    old_rev = revision(ns, rel)
    revision(ns, "pg-server")
    print(f"集群 {output('kubectl', 'config', 'current-context')}，应用 {ns}/{rel}，当前修订 {old_rev}，节点 {hostname}")
    print(f"站点目录 {root}，增量版本 {VERSION}")
    require(root.resolve() == root and (root / "volume.env").is_file(), "请在原数据节点检查站点目录。")
    require(not (root / "docker-upgrade/state.json").exists() or (root / "docker-upgrade/complete").exists(),
            "上次 Docker 迁移尚未完成。")
    homes.main(ns, rel, root, hostname, check_only=True)
    app = container(portal)
    claim = env(app, "DSH_CLAIM")["value"]
    pvc = homes.kubectl(ns, "pvc", claim)
    require(pvc["status"]["phase"] == "Bound" and
            homes.kubectl(ns, "pv", pvc["spec"]["volumeName"])["spec"]["hostPath"]["path"] ==
            str(root / "pgdata-mount/site"), "当前 PV/PVC 与 JuiceFS 路径不一致。")
    db = output("docker", "ps", "-q", "--filter", "label=io.kubernetes.pod.namespace=" + ns,
                "--filter", "label=io.kubernetes.container.name=postgres")
    require(re.fullmatch("[0-9a-f]{12,64}", db), "未找到唯一的本地 PostgreSQL 容器。")
    counts = output("docker", "exec", db, "psql", "-X", "-U", "postgres", "-d", "dsh", "-Atc", COUNTS)
    require(re.fullmatch(r"\d+\|\d+\|\d+", counts), "无法读取原站点数据。")
    live = temp / "current.yml"
    live.write_text(output("helm", "get", "values", rel, "-n", ns, "--all", "-o", "yaml") + "\n")
    values = yaml.safe_load(live.read_text())
    require(values.get("namespace") == ns and values.get("postgres") and
            values["pullPolicy"] in ("Never", "IfNotPresent"), "原站点不符合单节点离线 PostgreSQL 部署条件。")
    target = upgrade_values.plan(values, yaml.safe_load(site.read_text()))
    upgrade_values.check_portal(portal, values)
    check_services(ns, rel, values, target)
    if target["tlsSecret"] != values["tlsSecret"]:
        secret = homes.kubectl(ns, "secret", target["tlsSecret"])
        require(secret.get("type") == "kubernetes.io/tls" and
                all(secret.get("data", {}).get(k) for k in ("tls.crt", "tls.key")),
                "目标 tlsSecret 缺少 TLS 证书或私钥。")
    if target["nginxImage"] != values["nginxImage"]:
        require(image_info(target["nginxImage"]), "本地缺少目标 nginxImage，请先导入镜像。")
    run("kubectl", "-n", ns, "get", "secret", values["tlsSecret"], values["postgres"]["portalSecret"],
        "dsh-postgresql", "-o", "name")
    overlay = temp / "images.yaml"
    overlay.write_text(yaml.safe_dump(IMAGES))
    params = [rel, "helm/dsh", "-n", ns, "-f", live, "-f", site, "-f", overlay]
    old = manifest(output("helm", "get", "manifest", rel, "-n", ns))
    new = manifest(output("helm", "template", *params, "--is-upgrade"))
    check_diff(old, new, rel, values, target)
    config_name = rel + "-nginx"
    require(homes.kubectl(ns, "configmap", config_name)["data"] == old["ConfigMap", config_name]["data"],
            "现网 Nginx ConfigMap 与 Helm 记录不一致，请先核对定制内容。")
    before = old["Deployment", rel + "-portal"]
    require(container(before)["image"] == app["image"] and
            container(before, "nginx")["image"] == container(portal, "nginx")["image"] and
            env(container(before), "DSH_IMAGE") == env(app, "DSH_IMAGE"), "现网镜像与 Helm 记录不符。")
    for key in ("portalImage", "userImage", "nginxImage"):
        require(image_info(values[key]), f"本地缺少原站镜像 {values[key]}，请先恢复以便回退。")
    plans = {role: image_plan(role, values[role + "Image"]) for role in ("portal", "user")}
    selector = f"app.kubernetes.io/instance={rel},dsh-role=user"
    previous = user_deployments(ns, selector)
    if old == new:
        print("该版本已部署，跳过构建、备份和 Helm 更新。")
        accept_deployment(ns, rel, db, selector, previous, counts, values, target)
        return
    parent = args.backup_dir or root.parent / ".dsh-backups" / ns
    require(root != parent and root not in parent.parents and parent.resolve() == parent, "备份不能位于站点内或通过软链接。")
    print(f"预检通过，备份父目录 {parent}，目标镜像 {IMAGES['portalImage']}、{IMAGES['userImage']}")
    if args.check:
        return
    for role, plan in plans.items():
        build(role, plan, temp)
    for key, module in (("portalImage", "/app/src/postgres.mjs"), ("userImage", "/opt/dsh/pg/session.mjs")):
        run("docker", "run", "--rm", "--network", "none", "--entrypoint", "node", IMAGES[key],
            "--input-type=module", "-e", f"import '{module}'")
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    backup = Path(tempfile.mkdtemp(prefix=time.strftime("%Y%m%d-%H%M%S-"), dir=parent)) / "backup"
    print(f"升级前备份 {backup}")
    run("bash", "helm/offline/backup-pg.sh", ns, backup, rel)
    subprocess.run(["sha256sum", "--quiet", "-c", "SHA256SUMS"], check=True, cwd=backup)
    shutil.copyfile(overlay, backup / "images.yaml")
    require((backup / "counts.txt").read_text().strip() == counts, "备份期间数据库记录数有变化。")
    homes.main(ns, rel, root, hostname)
    require(revision(ns, rel) == old_rev, "备份期间有其他 Helm 更新，已停止。")
    check_services(ns, rel, values, target)
    print(f"仅回退应用的命令为 helm rollback {rel} {old_rev} -n {ns} --wait --timeout 10m")
    try:
        run("helm", "upgrade", *params, "--reset-values", "--atomic", "--wait", "--timeout", "10m")
    except (Exception, KeyboardInterrupt):
        print(f"Helm 升级未成功返回，请保持停写，用 helm history {rel} -n {ns} 核对回滚状态。备份位于 {backup}。", file=sys.stderr)
        raise
    print("Helm 部署成功，开始升级后验收。")
    accept_deployment(ns, rel, db, selector, previous, counts, values, target, backup=backup)
    print(f"升级完成。备份及后续部署所需的 images.yaml 位于 {backup}")


def main():
    parser = argparse.ArgumentParser(description="升级现有 DSH PostgreSQL 站点。正式执行前请暂停写入并保留旧 Pod。")
    parser.add_argument("values", nargs="?", help="内网 values-import.yml 路径")
    parser.add_argument("--backup-dir", type=Path, help="备份父目录，自动创建独立子目录")
    parser.add_argument("--check", action="store_true", help="只做预检")
    args = parser.parse_args()
    path = settings_path(args.values)
    if args.backup_dir:
        args.backup_dir = args.backup_dir.resolve()
    os.chdir(KIT)
    require(os.geteuid() == 0, "请在数据节点使用 sudo 执行。")
    for tool in ("helm", "kubectl", "docker", "rsync", "mountpoint", "realpath"):
        require(shutil.which(tool), "缺少 " + tool)
    require(output("docker", "info", "-f", "{{.OSType}}/{{.Architecture}}") in ("linux/x86_64", "linux/amd64"),
            "需要 Linux amd64 Docker。")
    print(f"读取内网配置 {path}")
    with tempfile.TemporaryDirectory(prefix="dsh-update-") as directory:
        temp = Path(directory)
        site = temp / "input.yml"
        shutil.copyfile(path, site)
        settings = yaml.safe_load(site.read_text())
        ns = settings["namespace"]
        require(isinstance(ns, str) and re.fullmatch(r"[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?", ns) and
                settings.get("postgres"), "请明确指定已有 PostgreSQL 站点的 namespace 和 postgres。")
        parent = Path(settings["postgres"]["dataParent"])
        require(parent.is_absolute() and ".." not in parent.parts, "postgres.dataParent 必须是绝对路径。")
        hostname = settings["nodeSelector"]["kubernetes.io/hostname"]
        with open(f"/run/lock/dsh-deploy-{ns}.lock", "a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                sys.exit("该命名空间已有部署任务。")
            upgrade(args, temp, site, ns, parent / ns, hostname)


if __name__ == "__main__":
    try:
        main()
    except yaml.YAMLError:
        sys.exit("YAML 解析失败，请检查内网配置和当前 Helm 数据。")
    except subprocess.CalledProcessError as error:
        sys.exit(f"执行 {error.cmd[0]} {error.cmd[1]} 失败，退出码 {error.returncode}。")
    except (ValueError, OSError, TypeError, KeyError, IndexError) as error:
        sys.exit(f"已停止升级。{error}")
