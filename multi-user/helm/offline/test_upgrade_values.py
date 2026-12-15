"""Exercise the upgrade guards against the actual Helm chart, without a cluster."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

import yaml
import upgrade_values

# The production entry point runs on Linux inside a checksummed delivery.
with patch.dict(sys.modules, {"fcntl": Mock()} if sys.platform == "win32" else {}):
    with patch.object(Path, "read_bytes", return_value=b"test manifest"):
        import update


HELM = Path(__file__).resolve().parents[1]


class AcceptanceTest(unittest.TestCase):
    def setUp(self):
        self.status = {"name": "portal", "ready": True, "containerID": "docker://" + "a" * 64}
        self.pod = {"metadata": {}, "status": {"containerStatuses": [
            {"name": "nginx", "ready": True, "containerID": "docker://" + "b" * 64}, self.status]}}

    @patch.object(update.subprocess, "run")
    def test_probe_uses_ready_portal_container(self, run):
        run.return_value.returncode = 0
        with patch.object(update.homes, "kubectl", return_value={"items": [
                {"metadata": {"deletionTimestamp": "now"}}, self.pod]}):
            update.portal_health("site", "dsh")
        cmd, = run.call_args.args
        self.assertEqual(cmd[:5], ["docker", "exec", "a" * 64, "node", "-e"])
        self.assertIn("/_dsh/health", cmd[-1])

    @patch.object(update.subprocess, "run")
    def test_invalid_or_ambiguous_portal_fails_closed(self, run):
        for pods in ([], [self.pod, self.pod]):
            with patch.object(update.homes, "kubectl", return_value={"items": pods}), self.assertRaises(ValueError):
                update.portal_health("site", "dsh")
        with patch.object(update.homes, "kubectl", return_value={"items": [self.pod]}):
            self.status["ready"] = False
            with self.assertRaisesRegex(ValueError, "就绪"):
                update.portal_health("site", "dsh")
            self.status.update(ready=True, containerID="docker://bad")
            with self.assertRaisesRegex(ValueError, "Docker"):
                update.portal_health("site", "dsh")
        run.assert_not_called()

    def test_failed_probe_does_not_report_helm_failure(self):
        with patch.object(update.homes, "kubectl", return_value={"items": [self.pod]}), \
                patch.object(update.subprocess, "run", return_value=Mock(returncode=1)), \
                patch.object(update, "verify", side_effect=lambda ns, rel, *_: update.portal_health(ns, rel)), \
                self.assertRaises(SystemExit) as stop:
            update.accept_deployment("site", "dsh", None, None, {}, "", {}, {}, backup="/backup")
        self.assertIn("Helm 已部署，验收未通过，未自动回滚", str(stop.exception))
        self.assertIn("/_dsh/health", str(stop.exception))
        self.assertIn("/backup", str(stop.exception))


def render(values):
    data = subprocess.check_output(
        ["helm", "template", "dsh", str(HELM / "dsh"), "-n", values["namespace"], "--is-upgrade", "-f", "-"],
        input=json.dumps(values).encode())
    return update.manifest(data.decode())


class UpgradeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.current = yaml.safe_load((HELM / "values-kxy.yaml").read_text(encoding="utf-8"))
        cls.current.update(slots=1, nodePort=31877, publicOrigin="https://example.test:31877")
        cls.old = render(cls.current)
        cls.target = upgrade_values.plan(cls.current, {
            "slots": 50, "publicOrigin": "https://example.test:31878", "nodePort": 31878,
            "nginxImage": "nginx:local", "pullPolicy": "IfNotPresent", "tlsSecret": "new-tls",
            "model": {"models": "a,b", "defaultModel": "b", "baseUrl": "https://models.test/v1",
                      "contextWindow": 65536, "maxTokens": 4096},
            "userResources": {"requests": {"cpu": "750m"}, "limits": {"memory": "8Gi"}},
        })
        cls.new = render(dict(cls.target, **update.IMAGES))

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        (root / "helm/offline").mkdir(parents=True)
        (root / "helm/offline/nginx-60e.conf").write_text("old")
        kit = patch.object(update, "KIT", root)
        kit.start()
        self.addCleanup(kit.stop)

    def test_combined_upgrade_and_repeat(self):
        snapshot = copy.deepcopy(self.new)
        update.check_diff(self.old, self.new, "dsh", self.current, self.target)
        self.assertEqual(self.new, snapshot)
        self.assertEqual(len(self.new) - len(self.old), 49)
        update.check_diff(self.new, self.new, "dsh", self.target, self.target)
        self.assertEqual(self.current["slots"], 1)

    def test_config_only_without_changing_images(self):
        target = upgrade_values.plan(self.target, {"model": {"maxTokens": 2048}})
        desired = render(dict(target, **update.IMAGES))
        update.check_diff(self.new, desired, "dsh", self.target, target)
        self.assertNotEqual(self.new, desired)

    def test_partial_overrides_keep_site_and_delivery_images(self):
        overrides = {"portalImage": "old:portal", "userImage": "old:user",
                     "userResources": {"requests": {"memory": "3072Mi"}}}
        target = upgrade_values.plan(self.current, overrides)
        self.assertEqual(target["userResources"]["requests"]["memory"], "3072Mi")
        self.assertEqual(target["userResources"]["limits"], self.current["userResources"]["limits"])
        self.assertEqual(target["portalImage"], self.current["portalImage"])
        self.assertEqual(target["userImage"], self.current["userImage"])
        desired = render(dict(target, **update.IMAGES))
        update.check_diff(self.old, desired, "dsh", self.current, target)

    def test_reject_portal_drift_and_custom_nginx(self):
        changed = copy.deepcopy(self.old)
        portal = changed["Deployment", "dsh-portal"]
        update.env(update.container(portal), "PUBLIC_ORIGIN")["value"] = "https://another.test"
        with self.assertRaisesRegex(ValueError, "PUBLIC_ORIGIN"):
            upgrade_values.check_portal(portal, self.current)
        changed = copy.deepcopy(self.old)
        changed["ConfigMap", "dsh-nginx"]["data"]["default.conf"] += "# local edits"
        with self.assertRaisesRegex(ValueError, "自定义 Nginx"):
            update.check_diff(changed, self.new, "dsh", self.current, self.target)

    def test_reject_invalid_or_protected_values(self):
        for change in (
            {"slots": 49}, {"slots": 0}, {"slots": True}, {"slots": "51"},
            {"nodeSelector": {"kubernetes.io/hostname": "other"}}, {"storage": {"size": "1Ti"}},
            {"postgres": {"portalSecret": "other"}}, {"postgres": {"dataParent": "/other"}},
            {"postgres": {"cookiePrefix": "other"}}, {"clusterDomain": "other"},
            {"pullPolicy": "Always"}, {"unknown": True}, {"nodePort": 31879},
            {"publicOrigin": "http://example.test"}, {"tlsSecret": None},
            {"model": {"maxTokens": 70000}}, {"model": {"defaultModel": "c"}},
            {"userResources": {"requests": {"memory": "8193Mi"}}},
            {"userResources": {"limits": {"cpu": "0.5"}}},
            {"userResources": {"limits": {"gpu": 1}}},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                upgrade_values.plan(self.target, change)

    def test_unrelated_manifest_changes_still_blocked(self):
        for key in [("Service", "dsh-dsh-u-2"), ("Service", "dsh-dsh-u-1"),
                    ("Service", "dsh-portal"), ("Deployment", "dsh-portal"),
                    ("PersistentVolumeClaim", "dsh-data"), ("Role", "dsh-instances")]:
            changed = copy.deepcopy(self.new)
            changed[key]["metadata"]["annotations"] = {"unexpected": "change"}
            with self.subTest(key=key), self.assertRaises(ValueError):
                update.check_diff(self.old, changed, "dsh", self.current, self.target)
        changed = copy.deepcopy(self.new)
        del changed["Service", "dsh-dsh-u-3"]
        with self.assertRaisesRegex(ValueError, "dsh-dsh-u-3"):
            update.check_diff(self.old, changed, "dsh", self.current, self.target)
        changed = copy.deepcopy(self.new)
        update.env(update.container(changed["Deployment", "dsh-portal"]), "DSH_SLOT_MAX")["value"] = "51"
        with self.assertRaisesRegex(ValueError, "DSH_SLOT_MAX"):
            update.check_diff(self.old, changed, "dsh", self.current, self.target)

    def test_live_services(self):
        ns = self.current["namespace"]
        items = [{"metadata": {"namespace": ns, "name": "dsh-portal"},
                  "spec": {"ports": [{"nodePort": self.current["nodePort"]}]}}]
        for slot in range(1, 51):
            item = upgrade_values.slot_service("dsh", slot)
            item["metadata"]["namespace"] = ns
            item["spec"]["type"] = "ClusterIP"
            item["spec"]["ports"][0]["protocol"] = "TCP"
            items.append(item)

        def check(before):
            with patch.object(update, "output", return_value=json.dumps({"items": before})):
                update.check_services(ns, "dsh", self.current, self.target)

        check(items[:2])
        with self.assertRaisesRegex(ValueError, "已存在"):
            check(items[:3])
        with self.assertRaisesRegex(ValueError, "占用"):
            check(items[:2] + [{"metadata": {"name": "other", "namespace": "other"},
                                "spec": {"ports": [{"nodePort": self.target["nodePort"]}]}}])
        items[0]["spec"]["ports"][0]["nodePort"] = self.target["nodePort"]
        with patch.object(update.homes, "kubectl", return_value={"items": items}):
            update.check_services(ns, "dsh", self.current, self.target, applied=True)
            items[-1]["spec"]["selector"] = {}
            with self.assertRaisesRegex(ValueError, "dsh-dsh-u-50"):
                update.check_services(ns, "dsh", self.current, self.target, applied=True)


if __name__ == "__main__":
    unittest.main()
