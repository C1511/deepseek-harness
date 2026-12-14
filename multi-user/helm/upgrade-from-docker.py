"""Cut over a node's legacy DSH Docker site. Invoked under deploy.sh's locks."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from uuid import UUID, uuid4


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def legacy_containers():
    items = {}
    # Inspect only the standalone container names used by the legacy installer.
    for line in output("docker", "ps", "-a", "--no-trunc", "--format", "{{.ID}} {{.Names}}",
                       "--filter", "name=dsh-").splitlines():
        cid, name = line.split()
        if re.fullmatch(r"dsh-(portal|nginx|u-\d+)", name):
            obj, = json.loads(output("docker", "container", "inspect", cid))
            require("io.kubernetes.pod.namespace" not in (obj["Config"]["Labels"] or {}),
                    f"Unexpected Kubernetes container named {name}")
            items[name] = obj
    return items


def mount_path(obj, dest):
    for mount in obj["Mounts"]:
        if mount["Destination"] == dest:
            return Path(mount["Source"]).resolve()
    return None


def overlap(a, b):
    return a == b or a in b.parents or b in a.parents


def discover(items):
    portal = items.get("dsh-portal")
    if portal:
        env = dict(pair.split("=", 1) for pair in portal["Config"]["Env"] if "=" in pair)
        data_root = Path(env.get("DSH_DATA_ROOT") or "/local_data/dsh")
        source = mount_path(portal, str(data_root))
        require(source and env.get("DSH_IMAGE") and mount_path(portal, "/var/run/docker.sock")
                and not env.get("DSH_POSTGRES_URL"), "dsh-portal is not a recognized legacy Docker portal")
        for key, path in (("DSH_GATEWAY_DIR", "gateway"), ("DSH_USERS_DIR", "users"),
                          ("DSH_SECRETS_DIR", "secrets"), ("DSH_VLLM_KEY_FILE", "secrets/vllm.key")):
            require(not env.get(key) or Path(env[key]) == data_root / path,
                    f"Legacy {key} uses a custom location. Consolidate it into a snapshot first.")
        require(not env.get("DSH_WORKSPACE_ROOT"), "External legacy workspace root requires a consolidated snapshot")
        for mount in portal["Mounts"]:
            dest = Path(mount["Destination"])
            require(data_root not in dest.parents or Path(mount["Source"]).resolve() == source / dest.relative_to(data_root),
                    f"Legacy nested mount at {dest} requires a consolidated snapshot")
        backup = mount_path(portal, env.get("DSH_BACKUP_DIR", "/baoyu_ss_data/dsh-backups"))
        require(not env.get("DSH_BACKUP_DIR") or backup, "Legacy backup directory is not mounted on the host")
    else:
        candidates = set()
        if "dsh-nginx" in items:
            conf = mount_path(items["dsh-nginx"], "/etc/nginx/nginx.conf")
            if conf and conf.parts[-2:] == ("nginx", "nginx.conf"):
                candidates.add(conf.parent.parent)
        for obj in items.values():
            home = mount_path(obj, "/var/lib/dsh")
            if home and len(home.parts) >= 4 and home.name == "home" and home.parents[1].name == "users":
                if (obj["Config"]["Labels"] or {}).get("dsh.managed") == "true":
                    candidates.add(home.parents[2])
        if os.environ.get("DSH_DATA_ROOT"):
            candidates.add(Path(os.environ["DSH_DATA_ROOT"]).resolve())
        require(len(candidates) <= 1, "Multiple possible legacy data roots found")
        source = next(iter(candidates), Path("/local_data/dsh")).resolve()
        backup = Path(os.environ.get("DSH_BACKUP_DIR", "/baoyu_ss_data/dsh-backups")).resolve()
    require((source / "gateway/users.json").is_file() and (source / "users").is_dir(),
            f"Legacy data not found at {source}. For a removed portal set DSH_DATA_ROOT to its original directory.")
    return source, backup


def accounts(source, slots):
    users = json.loads((source / "gateway/users.json").read_text())["users"]
    for name, user in users.items():
        require(name == user["name"] and re.fullmatch(r"[a-z0-9_-]+", name)
                and str(UUID(user["uuid"])) == user["uuid"], "Invalid legacy account identity")
        slot = user.get("slot")
        require(slot is None or isinstance(slot, int) and 1 <= slot <= slots,
                "Increase slots in the site values to cover all legacy slot numbers")
    return users


def owned(items, source, slots):
    users = {u["slot"]: u for u in accounts(source, slots).values() if u.get("slot") is not None}
    result = {}
    for name, obj in items.items():
        username = None
        copy_home = None
        if name == "dsh-portal":
            require(discover({name: obj})[0] == source, "Legacy portal data mount changed")
        elif name == "dsh-nginx":
            require(mount_path(obj, "/etc/nginx/nginx.conf") == source / "nginx/nginx.conf",
                    "dsh-nginx does not mount this site's configuration")
        else:
            slot = int(name.rsplit("-", 1)[1])
            home, workspace = (mount_path(obj, dest) for dest in ("/var/lib/dsh", "/workspace"))
            if not any(p and source in p.parents for p in (home, workspace)):
                continue
            user = users.get(slot)
            require(user is not None, f"{name} has site data but no matching account")
            private = source / "users" / user["uuid"]
            labels = obj["Config"]["Labels"] or {}
            require(home == private / "home" and workspace == private / "workspace"
                    and labels.get("dsh.user", user["name"]) == user["name"]
                    and labels.get("dsh.slot", str(slot)) == str(slot),
                    f"{name} has inconsistent account mounts or labels")
            username = user["name"] if user.get("status") == "active" else None
            mounted = mount_path(obj, "/home/node")
            require(mounted is None or mounted == private / "user-home",
                    f"{name} uses an external home. Consolidate the snapshot first.")
            if mounted is None:
                copy_home = user["uuid"]
        result[name] = dict(id=obj["Id"], running=obj["State"]["Running"], user=username,
                            copy_home=copy_home,
                            started=obj["State"]["StartedAt"])
    return result


def save(file, state, phase):
    state["phase"] = phase
    tmp = file.with_suffix(".tmp")
    with tmp.open("w") as stream:
        json.dump(state, stream)
        stream.flush()
        os.fsync(stream.fileno())
    tmp.replace(file)
    fd = os.open(str(file.parent), os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def snapshot_tree(source, dest):
    dest.mkdir(parents=True, exist_ok=True)
    # This destination is a private staging directory owned by this cutover.
    paths = (str(source) + "/", str(dest) + "/")
    run("rsync", "-aH", "--delete", "--", *paths)
    require(not output("rsync", "-aHnic", "--delete", "--", *paths), "Snapshot verification failed")


def kbox(ns, name):
    ids = output("docker", "ps", "-q", "--filter", f"label=io.kubernetes.pod.namespace={ns}",
                 "--filter", f"label=io.kubernetes.container.name={name}").split()
    require(len(ids) == 1, f"Expected one ready {name} container in {ns}")
    return ids[0]


def sql(ns, query):
    return output("docker", "exec", kbox(ns, "postgres"), "psql", "-XAt", "-v", "ON_ERROR_STOP=1",
                  "-U", "postgres", "-d", "dsh", "-c", query)


def check_frozen(state, source, slots):
    current = owned(legacy_containers(), source, slots)
    for name, obj in current.items():
        old = state["members"].get(name, {})
        require(obj["id"] == old.get("id") and not obj["running"] and obj["started"] == old["started"],
                f"Legacy container was replaced or restarted: {name}. Check the snapshot before proceeding")
    if state["phase"] != "cleanup":
        require(current.keys() == state["members"].keys(), "A recorded legacy container disappeared")
    return current


def freeze(file, state, source, slots, snapshot):
    print(f"Stopping legacy writers for {source}. Recovery snapshot: {snapshot}", flush=True)
    # Stop the scheduler first. An in-flight start can create one final worker.
    for name in ("dsh-portal", "dsh-nginx"):
        if name in state["members"]:
            run("docker", "stop", state["members"][name]["id"])
    current = owned(legacy_containers(), source, slots)
    for name, old in state["members"].items():
        require(current.get(name, {}).get("id") == old["id"], f"Container identity changed: {name}")
    for name, obj in current.items():
        state["members"].setdefault(name, obj)
    save(file, state, "quiescing")
    for obj in current.values():
        if obj["running"]:
            run("docker", "stop", obj["id"])
    snapshot_tree(source, snapshot)
    if state["backup"]:
        deleted = Path(state["backup"]) / "deleted"
        dest = snapshot / "archives/deleted"
        if deleted.is_dir() and deleted.resolve() != (source / "archives/deleted").resolve():
            require(not dest.exists() and dest.resolve() == dest, "Conflicting legacy archive directories")
            snapshot_tree(deleted, dest)
    stopped = owned(legacy_containers(), source, slots)
    require(stopped.keys() == state["members"].keys(), "Legacy container inventory changed during snapshot")
    for name, obj in stopped.items():
        require(obj["id"] == state["members"][name]["id"] and not obj["running"],
                f"Legacy writer changed during snapshot: {name}")
        if obj["copy_home"]:
            # The old Docker installer persisted DSH_HOME but not the OS home.
            home = snapshot / "users" / obj["copy_home"] / "user-home"
            require(home.resolve() == home and not home.exists(), f"Conflicting home: {home}")
            run("docker", "cp", "-a", obj["id"] + ":/home/node", home)
            require(home.is_dir() and not home.is_symlink(), f"Invalid saved home: {home}")
            home.chmod(0o700)
        state["members"][name]["started"] = obj["started"]
    save(file, state, "frozen")


def main():
    ns, root_arg, release, timeout, tls, slot_arg, *values = sys.argv[1:]
    root, slots = Path(root_arg).resolve(), int(slot_arg)
    here = Path(__file__).resolve().parent
    state_dir = root / "docker-upgrade"
    file, snapshot = state_dir / "state.json", state_dir / "snapshot"
    os.umask(0o077)
    ns_uid = lambda: output("kubectl", "get", "ns", ns, "-o", "jsonpath={.metadata.uid}")
    if file.exists():
        state = json.loads(file.read_text())
        require(state["release"] == release and state["namespace_uid"] == ns_uid(),
                "Target namespace or release differs from the recorded cutover")
        if state["phase"] == "done":
            (state_dir / "complete").touch()
            print("Docker data was already migrated; updating the Helm site.", flush=True)
            require(sql(ns, f"SELECT count(*) FROM dsh.docker_imports WHERE id='{UUID(state['id'])}'") == "1",
                    "Database does not contain this site's migration receipt")
            run("bash", here.parent / "postgres/prepare-site.sh", *values)
            run("bash", here / "rollout.sh", ns, release, timeout, *values)
            return
        source = Path(state["source"])
    else:
        items = legacy_containers()
        source, backup = discover(items)
        require(not overlap(source, root) and (not backup or not overlap(backup, root)),
                "Legacy and target paths overlap")
        members = owned(items, source, slots)
        if not output("kubectl", "get", "ns", ns, "--ignore-not-found", "-o", "name"):
            run("kubectl", "create", "ns", ns)
        run("python3", here / "preserve-homes.py", "--require-empty", ns)
        require(release not in output("helm", "list", "-a", "-q", "-n", ns).splitlines(),
                f"{ns} already contains a portal. Use a fresh PostgreSQL site for the cutover.")
        if not output("kubectl", "-n", ns, "get", "secret", tls, "--ignore-not-found", "-o", "name"):
            cert = source / "nginx/tls"
            run("kubectl", "-n", ns, "create", "secret", "tls", tls, f"--cert={cert}/server.crt", f"--key={cert}/server.key")
        state = dict(source=str(source), backup=str(backup) if backup else None, release=release,
                     namespace_uid=ns_uid(), members=members, id=str(uuid4()))
    if state.get("phase") not in ("imported", "cleanup"):
        run("bash", here.parent / "postgres/prepare-site.sh", *values)
    token = str(UUID(state["id"]))
    marker = f"SELECT count(*) FROM dsh.docker_imports WHERE id='{token}'"
    if "phase" not in state:
        require(sql(ns, "SELECT NOT EXISTS(SELECT FROM dsh.accounts UNION ALL SELECT FROM dsh.settings "
                        "UNION ALL SELECT FROM dsh.audit UNION ALL SELECT FROM dsh.docker_imports)") == "t"
                and not (root / "rehearsal/import-source").exists()
                and not any((root / "workspaces").iterdir())
                and all(p.name == ".dsh-pg-volume" for p in (root / "pgdata-mount/site").iterdir()),
                "Target already contains data from another site")
        state_dir.mkdir(mode=0o700, exist_ok=True)
        current = legacy_containers()
        require(discover(current) == (source, backup), "Legacy site changed during preparation")
        state["members"] = owned(current, source, slots)
        save(file, state, "quiescing")
    if state["phase"] == "quiescing":
        try:
            freeze(file, state, source, slots, snapshot)
        except (ValueError, KeyError, OSError, subprocess.CalledProcessError, KeyboardInterrupt):
            # No target portal or database import yet. Resume only the original running IDs.
            print("Snapshot incomplete; restoring the previously running Docker containers.", file=sys.stderr)
            for obj in reversed(list(state["members"].values())):
                if obj["running"]:
                    result = subprocess.run(["docker", "start", obj["id"]])
                    if result.returncode:
                        print(f"Could not restore Docker container {obj['id']}", file=sys.stderr)
            raise
    check_frozen(state, source, slots)
    if state["phase"] == "frozen":
        if sql(ns, marker) != "1":
            run("bash", here.parent / "postgres/migrate-snapshot.sh", snapshot, *values,
                env=dict(os.environ, DSH_DOCKER_IMPORT_ID=token))
        save(file, state, "imported")
    require(sql(ns, marker) == "1", "Database does not contain this snapshot's import receipt")
    if state["phase"] == "imported":
        run("bash", here / "rollout.sh", ns, release, timeout, *values)
    portal = kbox(ns, "portal")
    run("docker", "exec", portal, "node", "-e", "require('https').get('https://127.0.0.1:8443/_dsh/health',"
        "{rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))")
    if state["phase"] == "imported":
        for obj in state["members"].values():
            if obj["running"] and obj["user"]:
                run("docker", "exec", portal, "node", "scripts/userctl.mjs", "instance", obj["user"], "start")
        save(file, state, "cleanup")
    for obj in check_frozen(state, source, slots).values():
        # Use full immutable IDs. Docker refuses to remove a running container.
        run("docker", "rm", obj["id"])
    save(file, state, "done")
    (state_dir / "complete").touch()
    print(f"Upgraded to {ns}/{release}. Retained source {source} and verified snapshot {snapshot}.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Docker upgrade stopped: {error}. Correct the issue and rerun with --upgrade-from-docker.")
