"""Exercise the offline packager in a throwaway Git repository without Docker."""
import base64
import copy
import importlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import workbench
import runtime_deps

pack = importlib.import_module("package-update")


class PackageTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        app = self.root / "multi-user"
        for folder in ("helm/dsh", "portal/src"):
            shutil.copytree(pack.APP / folder, app / folder)
        for name in ("portal/package.json", "portal/assets/profile-base.yml", "scripts/userctl.mjs",
                     "postgres/schema.sql", "postgres/install-provider.mjs", "postgres/session.mjs",
                     "postgres/Dockerfile.portal", "postgres/Dockerfile.user", "docker/preview-fix/repair-preview.cjs",
                     "helm/site-config.py", "helm/preserve-homes.py", "helm/offline/backup-pg.sh",
                     "helm/offline/update.py", "helm/offline/upgrade_values.py", "helm/offline/update.sh", "helm/offline/UPDATE.md",
                     "helm/offline/one-click.sh.in", "helm/offline/OPERATIONS.md", "helm/offline/verify-events.py"):
            (app / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(pack.APP / name, app / name)
        self.portal = app / "portal"
        self.source = self.root / "previous.tar.gz"
        driver = {"driver/package.json": b'{"version":"3.4.7"}'}
        with tarfile.open(self.source, "w:gz") as archive:
            for name, data in driver.items():
                member = tarfile.TarInfo("kit/" + name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
        for module, attributes in (
            (pack, dict(APP=app, RELEASE=self.root / "release", BUILD=self.root / "build",
                        DEPENDENCY_HASH=pack.digest(pack.checksums(driver)))),
            (workbench, dict(ROOT=self.root, BASE="HEAD")),
        ):
            patches = patch.multiple(module, **attributes)
            patches.start()
            self.addCleanup(patches.stop)
        workbench.git("init", "-q")
        workbench.git("config", "core.autocrlf", "false")
        workbench.git("add", "multi-user")
        workbench.git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-qm", "baseline")

    def test_round_trip(self):
        new = self.portal / "src/new.js"
        new.write_bytes(b"export const feature = true\n")
        with self.assertRaisesRegex(ValueError, "git add"):
            workbench.changes()
        asset = self.portal / "assets/new.png"
        asset.write_bytes(b"\x00\r\n\xff")
        (self.portal / "src/log.mjs").unlink()
        workbench.git("add", "multi-user")
        (self.root / "values-import.yml").write_bytes(b"private")
        out = pack.publish(self.source)
        script = out / (pack.NAME + ".sh")
        info = json.loads((out / "release.json").read_bytes())
        self.assertEqual(info["runtime_dependency_files"], 0)
        self.assertEqual(pack.digest(script.read_bytes()), info["script_sha256"])
        body = script.read_bytes().split(b"<<'DSH_ARCHIVE'\n")[1].split(b"\nDSH_ARCHIVE\n")[0]
        with tarfile.open(fileobj=io.BytesIO(base64.b64decode(body))) as archive:
            files = {m.name.partition("/")[2]: archive.extractfile(m).read() for m in archive}
        sums = files.pop("SHA256SUMS")
        self.assertEqual(pack.checksums(files), sums)
        self.assertEqual(pack.digest(sums)[:12], info["version"])
        self.assertEqual(files["portal/src/new.js"], new.read_bytes())
        self.assertEqual(files["portal/assets/new.png"], asset.read_bytes())
        self.assertNotIn("portal/src/log.mjs", files)
        self.assertNotIn("values-import.yml", files)
        self.assertIn("helm/offline/upgrade_values.py", files)
        self.assertEqual(pack.find_source(), script)
        self.assertEqual(pack.publish(script), out)
        new.write_bytes(b"export const feature = false\n")
        self.assertNotEqual(pack.publish(script), out)
        with self.assertRaisesRegex(ValueError, "--dest"):
            pack.publish(script, out)
        self.assertEqual(pack.digest(script.read_bytes()), info["script_sha256"])

    def test_reject_schema_and_driver_changes(self):
        (self.root / "multi-user/postgres/schema.sql").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "schema.sql"):
            workbench.changes()
        with patch.object(pack, "DEPENDENCY_HASH", "wrong"), self.assertRaises(ValueError):
            pack.dependencies(self.source)

    def chromium(self, packages):
        """Publish the given Chromium packages as the reviewed manifest and return its digest."""
        manifest = self.root / workbench.CHROMIUM_MANIFEST
        manifest.parent.mkdir(parents=True, exist_ok=True)
        manifest.write_bytes(pack.checksums(packages))
        return pack.digest(manifest.read_bytes())

    def test_chromium_artifacts_are_pinned(self):
        # The manifest itself is pinned, then each individual package is checked.
        folder = self.root / ".dsh-build/chromium-bookworm-amd64"
        folder.mkdir(parents=True)
        seed = self.root / workbench.BROWSER_PROFILE
        seed.parent.mkdir(parents=True)
        seed.write_bytes(b"- id: dsh-browser\n")
        packages = {prefix + "1_amd64.deb": ("test " + prefix).encode()
                    for prefix in workbench.CHROMIUM_REQUIRED_PACKAGES}
        deb = folder / "chromium_1_amd64.deb"
        for name, data in packages.items():
            (folder / name).write_bytes(data)
        sums = self.chromium(packages)
        recipe = {"postgres/Dockerfile.user": b"FROM local\nUSER root\nUSER 1000:1000\n"}
        with self.assertRaisesRegex(ValueError, "清单"):
            workbench.add_chromium(recipe.copy())
        with patch.object(workbench, "CHROMIUM_SUMS", sums):
            files = recipe.copy()
            workbench.add_chromium(files)
            self.assertEqual(files["chromium/" + deb.name], deb.read_bytes())
            self.assertEqual(files["chromium/profile-base.yml"], seed.read_bytes())
            self.assertIn(b"DSH_BROWSER_EXECUTABLE=/usr/bin/chromium", files["postgres/Dockerfile.user"])
            self.assertTrue(files["postgres/Dockerfile.user"].endswith(b"USER 1000:1000\n"))
            # A damaged package that is present fails the build; it is never replaced.
            deb.write_bytes(b"modified")
            with patch.object(workbench, "download_chromium") as download, \
                    self.assertRaisesRegex(ValueError, "校验失败"):
                workbench.add_chromium(recipe.copy())
            download.assert_not_called()

    def test_chromium_downloads_absent_packages(self):
        # Only absent packages are requested by exact version, and are checked in a staging directory.
        names = ["chromium_156.0.8078.149-1~deb12u1_amd64.deb", "fontconfig_2.14.1-4_amd64.deb",
                 "fonts-dejavu-core_2.37-6_all.deb", "fonts-liberation_1%3a1.07.4-11_all.deb",
                 "fonts-noto-cjk_1%3a20220127+repack1-1_all.deb"]
        selectors = ["chromium=156.0.8078.149-1~deb12u1", "fontconfig=2.14.1-4", "fonts-dejavu-core=2.37-6",
                     "fonts-liberation=1:1.07.4-11", "fonts-noto-cjk=1:20220127+repack1-1"]
        packages = {name: ("test " + name).encode() for name in names}
        folder = self.root / ".dsh-build/chromium-bookworm-amd64"
        folder.mkdir(parents=True)
        (folder / names[0]).write_bytes(packages[names[0]])
        sums = self.chromium(packages)
        seed = self.root / workbench.BROWSER_PROFILE
        seed.parent.mkdir(parents=True)
        seed.write_bytes(b"- id: dsh-browser\n")
        recipe = {"postgres/Dockerfile.user": b"FROM local\nUSER root\nUSER 1000:1000\n"}
        stage = folder.with_name(folder.name + ".download")
        state = {"image": 1}
        calls = []

        def run(args, **options):
            calls.append(args)
            if args[:3] == ["docker", "image", "inspect"]:
                return subprocess.CompletedProcess(args, state["image"])
            self.assertEqual(options, {"check": True})
            self.assertEqual(args[args.index("-v") + 1], f"{stage}:/out")
            if state.get("exit"):
                raise subprocess.CalledProcessError(args, state["exit"])
            for selector in args[args.index("apt-get") + 1:]:
                (stage / names[selectors.index(selector)]).write_bytes(
                    state.get(selector, packages[names[selectors.index(selector)]]))
            return subprocess.CompletedProcess(args, 0)

        with patch.object(workbench, "CHROMIUM_SUMS", sums), \
                patch.object(shutil, "which", return_value="docker"), patch("subprocess.run", run):
            with self.assertRaisesRegex(ValueError, "固定基础镜像"):
                workbench.add_chromium(recipe.copy())
            state["image"] = 0
            files = recipe.copy()
            workbench.add_chromium(files)
            self.assertEqual({name for name in files if name.startswith("chromium/")},
                             {"chromium/" + name for name in names} | {"chromium/profile-base.yml"})
            (folder / names[1]).unlink()
            state["exit"] = 100
            with self.assertRaisesRegex(ValueError, "无法下载"):
                workbench.add_chromium(recipe.copy())
            del state["exit"]
            state[selectors[1]] = b"tampered"
            with self.assertRaisesRegex(ValueError, "不符"):
                workbench.add_chromium(recipe.copy())
            self.assertEqual(sorted(path.name for path in folder.iterdir()), names[:1] + names[2:])
        self.assertFalse(stage.exists())
        command = calls[2]
        self.assertEqual(command[:command.index(workbench.CHROMIUM_IMAGE)],
                         ["docker", "run", "--rm", "--user", "root", "--entrypoint", "sh", "-v", f"{stage}:/out"])
        self.assertEqual(command[command.index(workbench.CHROMIUM_IMAGE) + 1:],
                         ["-c", 'apt-get update && cd /out && exec apt-get download "$@"',
                          "apt-get", *selectors[1:]])

    def test_reject_unreviewed_browser_deployment(self):
        self.assertFalse(workbench.browser_changes(set()))
        with self.assertRaisesRegex(ValueError, "不完整"):
            workbench.browser_changes({workbench.BROWSER_PROFILE})
        for name in workbench.BROWSER_FILES:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"unrelated deployment changes")
        entries = workbench.BROWSER_FILES | {"src/packages/client/browser/package.json", "src/pnpm-lock.yaml",
                                             "src/packages/bundle/web-app/cordis.patch.yml",
                                             "src/packages/bundle/web-app/package.json"}
        with self.assertRaisesRegex(ValueError, "未适配"):
            workbench.browser_changes(entries)

    def test_chromium_requires_cjk_fonts(self):
        folder = self.root / ".dsh-build/chromium-bookworm-amd64"
        folder.mkdir(parents=True)
        seed = self.root / workbench.BROWSER_PROFILE
        seed.parent.mkdir(parents=True)
        seed.write_bytes(b"- id: dsh-browser\n")
        deb = folder / "chromium_1_amd64.deb"
        deb.write_bytes(b"test chromium")
        sums = self.chromium({deb.name: deb.read_bytes()})
        recipe = {"postgres/Dockerfile.user": b"FROM local\nUSER root\nUSER 1000:1000\n"}
        with patch.object(workbench, "CHROMIUM_SUMS", sums), \
                self.assertRaisesRegex(ValueError, "fonts-noto-cjk_"):
            workbench.add_chromium(recipe)

    def test_dependency_changes_trigger_workbench_build(self):
        names = {"src/package.json", "src/packages/client/example/package.json", "src/pnpm-lock.yaml",
                 "src/pnpm-workspace.yaml", "src/patches/example.patch"}
        for name in names:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"changed")
            self.assertEqual(workbench.runtime_changes({name}), {name[4:]})
        workbench.git("add", "src")
        self.assertEqual(workbench.changes(), names)
        for name in ("src/native/example.c", "src/deploy/example.sh"):
            path = self.root / name
            path.parent.mkdir(parents=True)
            path.write_bytes(b"changed")
            workbench.git("add", name)
            with self.assertRaisesRegex(ValueError, name):
                workbench.changes()

    def test_portal_packages_only_new_runtime_dependencies(self):
        files = pack.payload(self.source, workbench.changes(), "abcdef0")
        self.assertFalse(any(n.startswith("portal/runtime/") for n in files))
        self.assertNotIn(b"portal/runtime/", files["postgres/Dockerfile.portal"])
        manifest = self.portal / "package.json"
        manifest.write_bytes(b'{"dependencies":{"example":"1.0.0"},"optionalDependencies":{"postgres":"3.4.7"}}')
        changed = workbench.changes()

        def install(args, cwd, check):
            self.assertIn("--omit=dev", args)
            self.assertIn("--os=linux", args)
            self.assertTrue(check)
            for name in ("example", "@scope/transitive", "postgres"):
                folder = cwd / "node_modules" / name
                folder.mkdir(parents=True)
                (folder / "package.json").write_bytes(b'{"version":"3.4.7"}')

        with patch.object(shutil, "which", return_value="npm"), patch.object(
                workbench, "paths", return_value=set()), patch("subprocess.run", install):
            files = pack.payload(self.source, changed, "abcdef0")
        self.assertIn("portal/runtime/example/package.json", files)
        self.assertIn("portal/runtime/@scope/transitive/package.json", files)
        self.assertNotIn("portal/runtime/postgres/package.json", files)
        self.assertIn(b"COPY portal/runtime/ /app/node_modules/", files["postgres/Dockerfile.portal"])
        self.assertEqual(files["portal/package.json"], manifest.read_bytes())

    def test_new_plugin_links_local_peers_without_dev_tools(self):
        plugin = "packages/client/browser"
        peer = "@deepseek-ai/cordis"
        folder = self.root / plugin
        folder.mkdir(parents=True)
        (folder / "package.json").write_text(json.dumps({"peerDependencies": {peer: "workspace:~"}}))
        before = {"importers": {"vendor/cordis": {}}}
        after = copy.deepcopy(before)
        after["importers"][plugin] = {"devDependencies": {
            peer: {"version": "link:../../../vendor/cordis"},
            "test-only": {"version": "1.0.0"},
        }}
        runtime_deps.include_workspace_peers(self.root, before, after)
        additions, existing, links = runtime_deps.plan(before, after)
        self.assertFalse(additions)
        self.assertEqual(existing["vendor/cordis"], ["vendor/cordis"])
        self.assertEqual(links, [(plugin, peer, "vendor/cordis")])

    def test_runtime_delta(self):
        before = {
            "importers": {"apps/cli": {"dependencies": {"a": {"version": "1"}}}},
            "snapshots": {"a@1": {"dependencies": {"shared": "1"}}, "shared@1": {}},
            "packages": {"a@1": {"resolution": {}}, "shared@1": {"resolution": {}}},
        }
        after = copy.deepcopy(before)
        after["importers"]["apps/cli"]["devDependencies"] = {"dev-only": {"version": "2"}}
        self.assertEqual(runtime_deps.plan(before, after), ({}, {}, []))
        after["importers"]["apps/cli"]["dependencies"]["a"]["version"] = "2"
        after["snapshots"].update({"a@2": {"dependencies": {"shared": "1", "extra": "1"},
                                           "optionalDependencies": {"windows": "1"}}, "extra@1": {}})
        after["packages"].update({"windows@1": {"os": ["win32"]}, "a@2": {"resolution": {}},
                                  "extra@1": {"resolution": {}}})
        added, reused, links = runtime_deps.plan(before, after)
        self.assertEqual(added, {"a@2": ["apps/cli", "a"], "extra@1": ["apps/cli", "a", "extra"]})
        self.assertEqual(reused["shared@1"], ["apps/cli", "a", "shared"])
        self.assertIn(("a@2", "shared", "shared@1"), links)
        self.assertIn(("apps/cli", "a", "a@2"), links)

    def test_transitive_upgrade_and_reused_reference(self):
        before = {
            "importers": {"apps/cli": {"dependencies": {"a": {"version": "1"}}}},
            "snapshots": {"a@1": {"dependencies": {"child": "1"}}, "child@1": {}},
            "packages": {"a@1": {"resolution": {}}, "child@1": {"resolution": {}}},
        }
        after = copy.deepcopy(before)
        after["importers"]["apps/cli"]["dependencies"]["child"] = {"version": "1"}
        added, _, links = runtime_deps.plan(before, after)
        self.assertFalse(added)
        self.assertEqual(links, [("apps/cli", "child", "child@1")])
        after["snapshots"]["a@1"]["dependencies"]["child"] = "2"
        after["snapshots"]["child@2"] = {}
        after["packages"]["child@2"] = {"resolution": {}}
        added, _, links = runtime_deps.plan(before, after)
        self.assertEqual(added, {"child@2": ["apps/cli", "a", "child"]})
        self.assertIn(("a@1", "child", "child@2"), links)

    @unittest.skipUnless(shutil.which("node"), "requires Node.js")
    def test_offline_link_reuses_old_dependency_before_upgrade(self):
        modules = self.root / "apps/cli/node_modules"
        modules.mkdir(parents=True)
        old = self.root / "node_modules/.pnpm/a@1/node_modules"
        new = self.root / ".dsh-deps/new/node_modules"
        for path in (old / "a", old / "shared", new / "a"):
            path.mkdir(parents=True)
        (old / "shared/index.js").write_bytes(b"module.exports = 42")
        (new / "a/index.js").write_bytes(b"module.exports = require('shared')")
        (modules / "a").symlink_to(old / "a", target_is_directory=True)
        plan = {
            "existing": {"cli": ["apps/cli"], "shared": ["apps/cli", "a", "shared"]},
            "locations": {"a@2": ".dsh-deps/new/node_modules/a"},
            "links": [["cli", "a", "a@2"], ["a@2", "shared", "shared"]],
        }
        (self.root / ".dsh-deps/plan.json").write_bytes(json.dumps(plan).encode())
        installer = self.root / ".dsh-deps/link.cjs"
        shutil.copyfile(Path(__file__).with_name("link.cjs"), installer)
        subprocess.run(["node", installer], check=True)
        subprocess.run(["node", "-e", "require('node:assert').strictEqual(require('a'), 42)"],
                       cwd=self.root / "apps/cli", check=True)

    def test_build_in_isolation(self):
        source = self.root / "src/apps/web/src/main.ts"
        source.parent.mkdir(parents=True)
        source.write_bytes(b"new feature")
        workbench.git("add", "src")
        changes = workbench.changes()
        self.assertIn("src/apps/web/src/main.ts", changes)
        files = {"postgres/Dockerfile.user": (pack.APP / "postgres/Dockerfile.user").read_bytes()}

        def run(args, cwd, env, check):
            self.assertTrue(check)
            self.assertEqual(env["DSH_BUILD_CLIENT_PROFILE"], "gov")
            self.assertNotEqual(cwd, self.root / "src")
            self.assertEqual((cwd / "apps/web/src/main.ts").read_bytes(), source.read_bytes())
            if "build:artifacts" in args:
                output = cwd / "apps/web/dist/index.html"
                output.parent.mkdir()
                output.write_bytes(b"new site")

        with patch.object(shutil, "which", return_value="pnpm"), patch.object(
                workbench, "paths", return_value={"src/apps/web/src/main.ts"}), patch("subprocess.run", run):
            workbench.build(files, changes, "abcdef0")
        self.assertEqual(files["workbench/apps/web/dist/index.html"], b"new site")
        self.assertFalse((self.root / "src/apps/web/dist").exists())

    def test_workbench(self):
        def collect(change):
            files = {"postgres/Dockerfile.user": (pack.APP / "postgres/Dockerfile.user").read_bytes()}
            workbench.collect(files, self.root, workbench.runtime_changes({change}))
            return files

        for name in ("apps/web/dist/index.html", "apps/web/dist/test.js.map", "apps/cli/lib/bin.js",
                     "packages/session/session-persistence-jsonl/lib/index.js",
                     "packages/client/ui-sidebar-documentpreview/lib/client.js"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"content")
        web = collect("src/apps/web/src/preview.ts")
        self.assertIn("workbench/apps/web/dist/index.html", web)
        self.assertNotIn("workbench/apps/web/dist/test.js.map", web)
        self.assertNotIn("workbench/apps/cli/lib/bin.js", web)
        self.assertIn(b"repair-preview.cjs /opt/platform-src", web["postgres/Dockerfile.user"])
        full = collect("src/packages/client/example/src/index.ts")
        self.assertIn("workbench/apps/cli/lib/bin.js", full)
        self.assertIn(b"COPY workbench/", full["postgres/Dockerfile.user"])
        self.assertIn(b"RUN node /opt/dsh/pg/install-provider.mjs", full["postgres/Dockerfile.user"])
        self.assertNotIn(b"repair-preview.cjs /opt/platform-src", full["postgres/Dockerfile.user"])
        self.assertEqual(collect("src/pnpm-lock.yaml"), full)


if __name__ == "__main__":
    unittest.main()
