"""Compare an installed DSH manifest with a local CSRF-only Helm render."""
import copy
import sys

import yaml


def load(path):
    objects = {}
    with open(path, encoding="utf-8") as stream:
        for doc in yaml.safe_load_all(stream):
            if not doc:
                continue
            key = (doc['kind'], doc['metadata']['name'])
            if key in objects:
                raise ValueError(f"Duplicate resource {key}")
            objects[key] = doc
    return objects


def check(old, new, release):
    deployment = ('Deployment', release + '-portal')
    config = ('ConfigMap', release + '-nginx')
    template = new[deployment]['spec']['template']
    portal, = [c for c in template['spec']['containers'] if c['name'] == 'portal']
    prefix = next((e['value'] for e in portal['env'] if e['name'] == 'DSH_COOKIE_PREFIX'), 'dsh')
    cookie = prefix + '_csrf'
    nginx = new[config]['data']['default.conf']
    if f"""sub_filter '$dsh_head' '<head><meta name="dsh-portal-csrf-cookie" content="{cookie}">';""" not in nginx:
        raise ValueError("The HTML cookie name does not match the portal")
    comparable = copy.deepcopy(new)
    for key, path, field in [
        (deployment, ('spec', 'template', 'metadata', 'annotations'), 'checksum/nginx'),
        (config, ('data',), 'default.conf'),
    ]:
        before, after = old[key], comparable[key]
        for part in path:
            before, after = before[part], after[part]
        if before[field] == after[field]:
            raise ValueError(f"No change in {field}. Check whether the patch is already installed.")
        after[field] = before[field]
    if comparable != old:
        changed = sorted(key for key in old.keys() | comparable.keys() if old.get(key) != comparable.get(key))
        raise ValueError(f"Unrelated changes detected: {changed}. Use the original chart and values.")
    print(f"Cookie: {cookie}. Only default.conf and checksum/nginx change.")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python3 check-csrf.py CURRENT.yaml CANDIDATE.yaml RELEASE")
    try:
        check(load(sys.argv[1]), load(sys.argv[2]), sys.argv[3])
    except (OSError, ValueError, KeyError, TypeError, yaml.YAMLError) as error:
        sys.exit(f"STOP: {error}")
