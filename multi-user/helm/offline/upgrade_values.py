"""Validate site overrides and account for their exact effects on Helm resources."""
import copy
from decimal import Decimal
import json
import re
from urllib.parse import urlsplit


MODEL_ENV = {
    "baseUrl": "HZ_VIBECODING_BASE_URL", "models": "HZ_VIBECODING_MODELS",
    "defaultModel": "HZ_VIBECODING_DEFAULT_MODEL", "contextWindow": "HZ_VIBECODING_CONTEXT_WINDOW",
    "maxTokens": "HZ_VIBECODING_MAX_TOKENS",
}
MUTABLE = {"slots", "publicOrigin", "nodePort", "tlsSecret", "nginxImage", "pullPolicy"}
MUTABLE.update("model." + key for key in MODEL_ENV)
MUTABLE.update(f"userResources.{group}.{key}" for group in ("requests", "limits") for key in ("cpu", "memory"))


def require(ok, message):
    if not ok:
        raise ValueError(message)


def address(value, key):
    require(isinstance(value, str) and not re.search(r"[\s\\]", value), f"{key} 地址格式不正确。")
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        raise ValueError(f"{key} 地址格式不正确。") from None
    require(url.hostname and url.username is None and port != 0 and url.scheme in ("https", "http")
            and not url.fragment and not url.query, f"{key} 需要有效的 HTTP(S) 地址。")
    if key == "publicOrigin":
        require(url.scheme == "https" and url.path in ("", "/"), "publicOrigin 需要无路径的 HTTPS 入口。")
    return port or (443 if url.scheme == "https" else 80)


def quantity(value, key):
    # Compare requests and limits in cores/bytes, retaining decimal precision.
    match = re.fullmatch(r"(\d+(?:\.\d+)?|\.\d+)(m|[KMGTPE]i|[kMGTPE])?", str(value))
    require(match and Decimal(match[1]) > 0, f"userResources 中 {key} 数量无效。")
    amount, unit = Decimal(match[1]), match[2] or ""
    if key == "cpu":
        require(unit in ("", "m"), "CPU 请使用核数或 m 单位。")
        milli = amount if unit == "m" else amount * 1000
        require(milli == int(milli), "CPU 精度不能小于 1m。")
        return milli
    require(unit != "m", "内存请使用字节或 Mi、Gi 等单位。")
    if not unit:
        return amount
    power = "KMGTPE".index(unit[0].upper()) + 1
    return amount * (1024 if unit.endswith("i") else 1000) ** power


def plan(current, overrides):
    target = copy.deepcopy(current)
    changes = []

    def merge(dest, src, prefix=""):
        for key, value in src.items():
            require(isinstance(key, str) and ("." not in key or key in dest), "配置字段名称无效。")
            path = prefix + key
            if path in ("portalImage", "userImage"):
                continue  # The delivery always supplies these images.
            if isinstance(value, dict) and isinstance(dest.get(key), dict):
                merge(dest[key], value, path + ".")
            elif key not in dest or type(value) is not type(dest[key]) or value != dest[key]:
                require(path in MUTABLE and value is not None and not isinstance(value, (dict, list)),
                        f"增量升级不支持修改 {path}，请核对原站配置或单独迁移。")
                changes.append(path)
                dest[key] = value

    merge(target, overrides)
    slots = target["slots"]
    require(type(slots) is int and type(current["slots"]) is int and min(slots, current["slots"]) > 0,
            "slots 必须是正整数。")
    require(slots >= current["slots"], "slots 不支持缩容，避免删除已有账号的 Service。")
    require(target["pullPolicy"] in ("Never", "IfNotPresent"), "离线 pullPolicy 仅支持 Never 或 IfNotPresent。")
    if "nodePort" in changes or "publicOrigin" in changes:
        port = target["nodePort"]
        require(type(port) is int and 1 <= port <= 65535, "nodePort 必须是有效端口号。")
        origin_port = address(target["publicOrigin"], "publicOrigin")
        if "nodePort" in changes and address(current["publicOrigin"], "publicOrigin") == current["nodePort"]:
            require(origin_port != current["nodePort"], "nodePort 已修改，请同步更新 publicOrigin 中的旧端口。")
    if "tlsSecret" in changes:
        require(isinstance(target["tlsSecret"], str) and re.fullmatch(r"[a-z0-9][a-z0-9.-]*", target["tlsSecret"]),
                "tlsSecret 名称无效。")
    if "nginxImage" in changes:
        require(isinstance(target["nginxImage"], str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_./:@-]*", target["nginxImage"]),
                "nginxImage 名称无效。")
    if any(k.startswith("model.") for k in changes):
        model = target["model"]
        for key in ("models", "baseUrl", "defaultModel"):
            require(isinstance(model[key], str), f"model.{key} 必须是字符串。")
        if model["baseUrl"]:
            address(model["baseUrl"], "model.baseUrl")
        names = [item.strip() for item in model["models"].split(",") if item.strip()]
        require(bool(names) == bool(model["baseUrl"]), "model.baseUrl 与 model.models 需要一起设置。")
        require(not model["defaultModel"] or model["defaultModel"] in names, "model.defaultModel 不在 model.models 中。")
        for key in ("contextWindow", "maxTokens"):
            require(type(model[key]) is int and model[key] >= 0, f"model.{key} 必须是非负整数。")
        require(not model["contextWindow"] or model["maxTokens"] <= model["contextWindow"],
                "model.maxTokens 不能超过 model.contextWindow。")
    if any(k.startswith("userResources.") for k in changes):
        resources = target["userResources"]
        for key in ("cpu", "memory"):
            request = quantity(resources["requests"][key], key)
            limit = quantity(resources["limits"][key], key)
            require(request <= limit, f"userResources 中 {key} 的 requests 不能超过 limits。")
    if changes:
        print("本次站点配置变更字段 " + "、".join(sorted(changes)))
    if slots > current["slots"]:
        print(f"账号槽位 {current['slots']} → {slots}，新增 {slots - current['slots']} 个工作台 Service。")
    return target


def slot_service(release, slot):
    name = f"{release}-dsh-u-{slot}"
    return {"apiVersion": "v1", "kind": "Service", "metadata": {"name": name},
            "spec": {"selector": {"dsh-instance": name},
                     "ports": [{"name": "web", "port": 8082, "targetPort": "web"}]}}


def check_portal(deploy, values):
    spec = deploy["spec"]["template"]["spec"]
    app, = [c for c in spec["containers"] if c["name"] == "portal"]
    nginx, = [c for c in spec["containers"] if c["name"] == "nginx"]
    tls, = [v for v in spec["volumes"] if v["name"] == "tls"]
    require(tls["secret"]["secretName"] == values["tlsSecret"], "门户 tlsSecret 与配置不一致。")
    require(nginx["image"] == values["nginxImage"], "门户 nginxImage 与配置不一致。")
    require(app["imagePullPolicy"] == nginx["imagePullPolicy"] == values["pullPolicy"], "门户 pullPolicy 与配置不一致。")
    expected = {"DSH_SLOT_MAX": str(values["slots"]), "PUBLIC_ORIGIN": values["publicOrigin"],
                "DSH_PULL_POLICY": values["pullPolicy"], "DSH_USER_RESOURCES": values["userResources"]}
    expected.update({name: str(values["model"][key]) for key, name in MODEL_ENV.items()})
    for name, value in expected.items():
        entry, = [item for item in app["env"] if item["name"] == name]
        actual = entry.get("value", "")
        if name == "DSH_USER_RESOURCES":
            actual = json.loads(actual)
        require(actual == value, f"门户 {name} 与配置不一致。")
    return app, nginx, tls, expected


def normalize(old, compare, release, current, target):
    # Only undo the exact Chart fields validated against the two sets of values.
    key = "Deployment", release + "-portal"
    app, nginx, tls, fields = check_portal(old[key], current)
    candidate, proxy, cert, _ = check_portal(compare[key], target)
    env = {e["name"]: e for e in app["env"]}
    for item in candidate["env"]:
        if item["name"] in fields:
            item["value"] = env[item["name"]]["value"]
    proxy["image"] = nginx["image"]
    proxy["imagePullPolicy"] = candidate["imagePullPolicy"] = current["pullPolicy"]
    cert["secret"]["secretName"] = tls["secret"]["secretName"]
    key = "Service", release + "-portal"
    port = compare[key]["spec"]["ports"][0]
    require(old[key]["spec"]["ports"][0]["nodePort"] == current["nodePort"] and
            port["nodePort"] == target["nodePort"], "门户 Service 的 nodePort 与配置不一致。")
    port["nodePort"] = current["nodePort"]
    for slot in range(current["slots"] + 1, target["slots"] + 1):
        expected = slot_service(release, slot)
        key = "Service", expected["metadata"]["name"]
        require(key not in old and compare.pop(key, None) == expected, f"新增槽位 Service 不符合预期 {key[1]}。")
