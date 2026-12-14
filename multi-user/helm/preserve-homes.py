"""Preflight a kxy PG upgrade and recover unmounted OS homes before Pod replacement."""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from uuid import UUID


def require(ok, message):
    if not ok:
        raise ValueError(message)


def kubectl(namespace, *args):
    return json.loads(subprocess.check_output(["kubectl", "-n", namespace, "get", *args, "-o", "json"]))


def home_source(pod, hostname, claim):
    spec = pod["spec"]
    container, = [c for c in spec["containers"] if c["name"] == "dsh"]
    mounts = {m["mountPath"]: m for m in container["volumeMounts"]}
    data = mounts["/var/lib/dsh"]
    volume, = [v for v in spec["volumes"] if v["name"] == data["name"]]
    owner = data["subPath"].split("/")[1]
    require(str(UUID(owner)) == owner and data["subPath"] == f"users/{owner}/home"
            and volume["persistentVolumeClaim"]["claimName"] == claim, "Unexpected account mount")
    if "/home/node" in mounts:
        mounted = mounts["/home/node"]
        require(mounted["name"] == data["name"] and mounted["subPath"] == f"users/{owner}/user-home",
                "Unexpected OS home mount. Consolidate the backup first.")
        return None
    require(spec.get("nodeName") == hostname and not pod["metadata"].get("deletionTimestamp"),
            "Old Pod is moving or on another node. Verify its backup before upgrading.")
    status, = [c for c in pod["status"]["containerStatuses"] if c["name"] == "dsh"]
    cid = status.get("containerID", "")
    require(re.fullmatch("docker://[a-f0-9]{64}", cid), "Cannot identify the old Docker container")
    return owner, cid.split("//")[1]


def preserve(site, owner, cid):
    target = site / "users" / owner / "user-home"
    require((target.parent / "home").is_dir() and target.resolve() == target, f"Invalid home path: {target}")
    with tempfile.TemporaryDirectory(dir=site, prefix=".home-") as staging:
        saved = Path(staging) / "node"
        subprocess.run(["docker", "cp", "-a", cid + ":/home/node", saved], check=True)
        require(saved.is_dir() and not saved.is_symlink(), "Invalid container home")
        saved.chmod(0o700)
        if target.exists():
            require(target.is_dir(), f"Invalid home directory: {target}")
            # A retry may see an already copied home. Never merge or overwrite
            # a different tree. --dry-run also reports destination-only files.
            changes = subprocess.check_output(["rsync", "-aHnic", "--delete", "--",
                                               str(saved) + "/", str(target) + "/"])
            require(not changes, f"Conflicting data in {target}. Back up both copies before retrying.")
        else:
            saved.rename(target)
            print(f"Saved old container home to {target}", flush=True)


def portals_in(namespace):
    # Earlier charts set dsh-role only on the Pod template.
    return [d for d in kubectl(namespace, "deployments")["items"]
            if d["spec"]["template"]["metadata"].get("labels", {}).get("dsh-role") == "portal"
            or d["metadata"].get("labels", {}).get("dsh-role") == "portal"]


def main(namespace, release, root, hostname, *, check_only=False):
    portals = portals_in(namespace)
    label = f"app.kubernetes.io/instance={release},dsh-role=user"
    pods = kubectl(namespace, "pods", "-l", label)["items"]
    if not portals:
        require(not pods, "Found workspaces without a portal. Verify the old site before upgrading.")
        return
    portal, = portals
    require(portal["metadata"]["name"] == release + "-portal", "Another release owns this namespace")
    spec = portal["spec"]["template"]["spec"]
    app, = [c for c in spec["containers"] if c["name"] == "portal"]
    env = {entry["name"]: entry.get("value") for entry in app["env"]}
    root = Path(root)
    require("DSH_POSTGRES_URL" in env and env.get("DSH_WORKSPACE_HOST_PATH") == str(root / "workspaces")
            and spec["nodeSelector"]["kubernetes.io/hostname"] == hostname,
            "Existing release uses different storage or node. Use a matching site or migrate to a new namespace.")
    data, = [v for v in spec["volumes"] if v["name"] == "data"]
    require(data["persistentVolumeClaim"]["claimName"] == env["DSH_CLAIM"],
            "Unexpected portal data volume")
    site = root / "pgdata-mount/site"
    require(os.path.ismount(site.parent) and (site / ".dsh-pg-volume").is_file()
            and (root / "workspaces").is_dir(), "Check the existing JuiceFS and workspace mounts")
    for profile in site.glob("users/*/home/profiles/web/cordis.patch.yml"):
        workspace = root / "workspaces" / profile.parents[3].name / "workspace"
        require(workspace.is_dir() and workspace.resolve() == workspace,
                f"Existing profile has no matching workspace: {workspace}")
    for pod in pods:
        source = home_source(pod, hostname, env["DSH_CLAIM"])
        if source and not check_only:
            preserve(site, *source)


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--require-empty":
            require(not portals_in(sys.argv[2]), "Target namespace already contains a portal")
        else:
            main(*sys.argv[1:])
    except (KeyError, IndexError, ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Pre-upgrade storage check failed: {error}")
