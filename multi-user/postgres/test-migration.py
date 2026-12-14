"""Offline migration checks. Uses temporary trees, real rsync and simulated Pod metadata."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4


base = Path(__file__).resolve().parent


def load(file):
    spec = importlib.util.spec_from_file_location(file.stem, file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


snapshot = load(base / "check-snapshot.py")
upgrade = load(base.parent / "helm/preserve-homes.py")


class StorageTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.owner = str(uuid4())
        self.src = self.root / "snapshot"
        self.site = self.root / "pgdata-mount/site"
        self.work = self.root / "workspaces"
        self.user = Path("users") / self.owner
        (self.src / "gateway").mkdir(parents=True)
        (self.src / "gateway/users.json").write_text(json.dumps({"users": {"demo": {"uuid": self.owner}}}))
        (self.src / self.user / "home/sessions/project/id").mkdir(parents=True)

    def test_incomplete_and_redirected_workspace(self):
        workspace = self.src / self.user / "workspace"
        with self.assertRaises(ValueError):
            snapshot.check(self.src)
        workspace.symlink_to(self.src / self.user / "home")
        with self.assertRaises(ValueError):
            snapshot.check(self.src)

    def test_copy(self):
        self.site.mkdir(parents=True)
        files = ["home/skills/personal/SKILL.md", "home/attachments/a",
                 "home/sessions/project/id/data", "user-home/.agents/skills/agent/SKILL.md",
                 "workspace/.dsh/skills/upload/SKILL.md", "workspace/platform/default-workspace/report"]
        for name in files + ["home/sessions/project/id/session.v4.jsonl.zstd"]:
            file = self.src / self.user / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(name.encode())
        snapshot.check(self.src)
        subprocess.run(["bash", base / "copy-files.sh", self.src, self.site, self.work], check=True)
        for name in files:
            directory = self.work / self.owner if name.startswith("workspace/") else self.site / self.user
            self.assertEqual((directory / name).read_bytes(), name.encode())
        self.assertFalse((self.site / self.user / "home/sessions/project/id/session.v4.jsonl.zstd").exists())
        self.assertFalse((self.site / self.user / "workspace").exists())

    def test_existing_pod(self):
        (self.site / self.user / "home").mkdir(parents=True)
        (self.site / ".dsh-pg-volume").touch()
        self.work.mkdir()
        volume = {"name": "data", "persistentVolumeClaim": {"claimName": "test"}}
        mounts = [{"name": "data", "mountPath": "/var/lib/dsh", "subPath": str(self.user / "home")}]
        cid = "d" * 64
        pod = {"metadata": {}, "spec": {"nodeName": "kxy", "volumes": [volume],
               "containers": [{"name": "dsh", "volumeMounts": mounts}]},
               "status": {"containerStatuses": [{"name": "dsh", "containerID": "docker://" + cid}]}}
        env = [{"name": "DSH_POSTGRES_URL"}, {"name": "DSH_CLAIM", "value": "test"},
               {"name": "DSH_WORKSPACE_HOST_PATH", "value": str(self.work)}]
        portal = {"metadata": {"name": "dsh-portal"}, "spec": {"template": {
            "metadata": {"labels": {"dsh-role": "portal"}},
            "spec": {"nodeSelector": {"kubernetes.io/hostname": "kxy"}, "volumes": [volume],
                     "containers": [{"name": "portal", "env": env}]}}}}
        source = self.root / "legacy-home"
        source.mkdir()
        (source / "report").write_text("original")
        target = self.site / self.user / "user-home"
        run = subprocess.run

        def copy(command, **kwargs):
            if command[0] != "docker":
                return run(command, **kwargs)
            self.assertEqual(command[:-1], ["docker", "cp", "-a", cid + ":/home/node"])
            shutil.copytree(source, command[-1])

        def query(ns, kind, *args):
            return {"items": [portal if kind == "deployments" else pod]}

        args = ("demo", "dsh", str(self.root), "kxy")
        with patch.object(upgrade, "kubectl", query), patch("os.path.ismount", return_value=True), \
                patch("subprocess.run", copy):
            upgrade.main(*args)
            upgrade.main(*args)
            self.assertEqual((target / "report").read_text(), "original")
            (target / "report").write_text("new")
            with self.assertRaisesRegex(ValueError, "Conflicting"):
                upgrade.main(*args)
            self.assertEqual((target / "report").read_text(), "new")
            mounts.append({"name": "data", "mountPath": "/home/node", "subPath": str(self.user / "user-home")})
            upgrade.main(*args)
            profile = self.site / self.user / "home/profiles/web/cordis.patch.yml"
            profile.parent.mkdir(parents=True)
            profile.touch()
            with self.assertRaisesRegex(ValueError, "workspace"):
                upgrade.main(*args)
            (self.work / self.owner / "workspace").mkdir(parents=True)
            upgrade.main(*args)
            with self.assertRaisesRegex(ValueError, "different storage"):
                upgrade.main(*args[:3], "other")


if __name__ == "__main__":
    unittest.main()
