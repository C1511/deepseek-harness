"""Read the same ordered site values as helm deploy.sh and its PostgreSQL helpers."""
import os
import re
import shlex
import sys
from pathlib import Path

try:
    import yaml
except ImportError:
    sys.exit("Install python3-yaml on the deployment node.")


def merge(target, values):
    for key, value in values.items():
        if isinstance(value, dict) and isinstance(target.get(key), dict):
            merge(target[key], value)
        else:
            target[key] = value


here = Path(__file__).resolve().parent
values = {}
for filename in [here / "dsh/values.yaml", *(sys.argv[1:] or [here / "values-kxy.yaml"])]:
    with open(filename, encoding="utf-8") as stream:
        merge(values, yaml.safe_load(stream) or {})

ns = os.getenv("DSH_NAMESPACE") or values.get("namespace", "dsh-helm-test")
if not isinstance(ns, str) or len(ns) > 63 or not re.fullmatch(r"[a-z0-9](?:[-a-z0-9]*[a-z0-9])?", ns):
    sys.exit("namespace must be a Kubernetes namespace name.")
config = dict(ns=ns, tls=values["tlsSecret"], node_port=values["nodePort"],
              portal_image=values["portalImage"], user_image=values["userImage"],
              nginx_image=values["nginxImage"], pull_policy=values["pullPolicy"], slots=values["slots"])
pg = values.get("postgres")
config["pg_enabled"] = int(bool(pg))
if pg:
    parent = pg["dataParent"]
    if not re.fullmatch(r"/[A-Za-z0-9_./-]+", parent) or ".." in Path(parent).parts:
        sys.exit("postgres.dataParent must be an absolute node path suitable for systemd.")
    with open(here / "pg-server/values.yaml", encoding="utf-8") as stream:
        pg_defaults = yaml.safe_load(stream)
    config.update(root=str(Path(parent) / ns), data_parent=parent, pg_image=pg.get("image", pg_defaults["image"]),
                  pg_secret=pg["portalSecret"], cluster_domain=values["clusterDomain"],
                  hostname=values["nodeSelector"]["kubernetes.io/hostname"])
for name, value in config.items():
    print(f"{name}={shlex.quote(str(value))}")
