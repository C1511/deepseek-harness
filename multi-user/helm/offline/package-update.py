"""Build a reproducible application-only update with the previously vendored PG driver."""
import argparse
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path
import shutil
import tarfile
import textwrap

APP = Path(__file__).resolve().parents[2]
BUILD = APP.parent / ".dsh-build"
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


def payload(source):
    files = dependencies(source)
    if json.loads(files["driver/package.json"])["version"] != json.loads((APP / "portal/package.json").read_bytes())["optionalDependencies"]["postgres"]:
        raise ValueError("PG driver version differs from portal/package.json")
    for pattern in (
        "helm/dsh/*.yaml", "helm/dsh/templates/*.yaml", "helm/dsh/templates/*.tpl",
        "helm/site-config.py", "helm/preserve-homes.py", "helm/offline/backup-pg.sh",
        "helm/offline/update.py", "portal/package.json", "portal/src/**/*.mjs", "portal/src/admin-client.js",
        "portal/assets/profile-base.yml", "scripts/userctl.mjs", "postgres/Dockerfile.*",
        "postgres/session.mjs", "postgres/install-provider.mjs", "docker/preview-fix/repair-preview.cjs",
    ):
        matches = list(APP.glob(pattern))
        if not matches:
            raise FileNotFoundError(pattern)
        for path in matches:
            files[path.relative_to(APP).as_posix()] = path.read_bytes().replace(b"\r\n", b"\n")
    # The port always comes from the existing release and the on-site values.
    chart = "helm/dsh/values.yaml"
    files[chart] = files[chart].replace(b"nodePort: 31875\n", b"nodePort: null\n")
    # site-config.py only needs the image default. Never ship a test dataParent or hostname.
    files["helm/pg-server/values.yaml"] = b"image: postgres:17-alpine\n"
    for src, dest in (("update.sh", "update.sh"), ("UPDATE.md", "README.md")):
        files[dest] = (APP / "helm/offline" / src).read_bytes().replace(b"\r\n", b"\n")
    files["SHA256SUMS"] = checksums(files)
    return files


def write_checksum(path):
    checksum = f"{digest(path.read_bytes())}  {path.name}\n"
    path.with_name(path.name + ".sha256").write_bytes(checksum.encode())
    print(checksum.strip(), path.stat().st_size, "bytes")


def package(source, dest):
    files = payload(source)
    dest.mkdir(parents=True, exist_ok=True)
    path = dest / (NAME + ".tar.gz")
    script = dest / (NAME + ".sh")
    if source.resolve() in (path.resolve(), script.resolve()):
        raise ValueError("Use --dest with a separate output directory to preserve the source release")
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
    write_checksum(script)
    shutil.copyfile(APP / "helm/offline/OPERATIONS.md", dest / "OPERATIONS.md")
    # Also usable with existing releases, without changing their application image tags.
    verifier = dest / "verify-events.py"
    verifier.write_bytes((APP / "helm/offline/verify-events.py").read_bytes().replace(b"\r\n", b"\n"))
    write_checksum(verifier)
    print("DSH", version)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--source", type=Path, default=BUILD / "dsh-pg-fix-60e-incremental.tgz",
                     help="Previous self-contained .sh, .tar.gz or original offline driver .tgz")
    cli.add_argument("--dest", type=Path, default=BUILD)
    args = cli.parse_args()
    package(args.source, args.dest)
