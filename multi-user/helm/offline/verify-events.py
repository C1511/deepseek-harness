"""Read-only comparison of an offline DSH upgrade backup and the live PG database."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

import yaml


TABLES = {
    "accounts": "owner_id, name, slot, record",
    "chat_sessions": "owner_id, session_id, header, inherited, event_count",
    "chat_events": "owner_id, session_id, seq, event_type, event",
}
HEADERS = {f"COPY dsh.{name} ({cols}) FROM stdin;".encode(): name
           for name, cols in TABLES.items()}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def event_label(kind, payload):
    if not re.fullmatch(rb"[A-Za-z0-9_.:/-]{1,80}", kind):
        return "<hidden>"
    label = kind.decode("ascii")
    if label == "turn/end":
        # Session recovery may append closers with the *previous* event's time.
        # Never print the event body or infer actual insert time from that field.
        try:
            event = json.loads(payload.replace(b"\\\\", b"\\"))
            if event["data"]["reason"]["kind"] == "interrupted":
                return label + " (interrupted)"
        except (KeyError, TypeError, ValueError, RecursionError):
            pass
    return label


def snapshot(stream):
    # Both pg_dump and pg_restore emit COPY text. Compare the escaped bytes
    # directly, including JSON payloads that cannot be converted to jsonb.
    accounts, sessions, events = {}, {}, {}
    seen = set()
    table = None
    for line in stream:
        line = line.removesuffix(b"\n")
        if table is None:
            if line.startswith(b"COPY "):
                table = HEADERS.get(line)
                require(table and table not in seen, "备份表结构异常或表重复。")
                seen.add(table)
            continue
        if line == b"\\.":
            table = None
            continue
        fields = line.split(b"\t")
        require(len(fields) == (4 if table == "accounts" else 5), "COPY 字段数量不符。")
        owner, sid = fields[:2]
        if table == "accounts":
            require(owner not in accounts, "账号重复。")
            accounts[owner] = sha256(line).digest()
        elif table == "chat_sessions":
            require((owner, sid) not in sessions, "会话重复。")
            sessions[owner, sid] = sha256(line.rsplit(b"\t", 1)[0]).digest(), int(fields[4])
        else:
            seq = int(fields[2])
            rows = events.setdefault((owner, sid), {})
            require(seq >= 0 and seq not in rows, "事件序号异常。")
            rows[seq] = sha256(line).digest(), event_label(fields[3], fields[4])
    require(table is None and seen == TABLES.keys(), "转储不完整，请核对备份和表结构。")
    require(events.keys() <= sessions.keys(), "发现缺少会话的事件。")
    for key, (_, count) in sessions.items():
        rows = events.setdefault(key, {})
        require(key[0] in accounts, "发现缺少账号的会话。")
        require(len(rows) == count and max(rows, default=-1) == count - 1,
                "事件序号不连续或与会话 event_count 不符。")
    return accounts, sessions, events


def read_dump(cmd, source=None):
    with subprocess.Popen(cmd, stdin=source, stdout=subprocess.PIPE) as proc:
        result = snapshot(proc.stdout)
        require(proc.wait() == 0, "读取数据库或备份失败。")
        return result


def counts(data):
    accounts, sessions, events = data
    return f"{len(accounts)}|{len(sessions)}|{sum(map(len, events.values()))}"


def compare(before, after):
    accounts, sessions, events = before
    current, headers, live = after
    require(accounts.keys() == current.keys(), "账号集合发生变化。")
    require(sessions.keys() == headers.keys(), "会话集合发生变化。")
    added = []
    for key, (header, count) in sessions.items():
        require(header == headers[key][0], "历史会话头或继承信息发生变化。")
        require(all(live[key].get(i) == row for i, row in events[key].items()),
                "原有事件被删除或改写。")
        for i in range(count, len(live[key])):
            digest, label = live[key][i]
            added.append((sha256(b"\t".join(key)).hexdigest()[:12], i, label, digest))
    added.sort()
    for token, seq, label, _ in added[:30]:
        print(f"会话摘要 {token}  seq={seq}  type={label}")
    if added:
        print("追加事件摘要", sha256(b"".join(row[3] for row in added)).hexdigest())
    require(accounts == current, "账号记录内容发生变化，请核对登录、账号状态及管理操作。")
    print(f"原账号、会话头和历史事件一致，连续追加 {len(added)} 条（最多展示 30 条）。")
    return len(added)


def main():
    parser = argparse.ArgumentParser(description="只读核对本次升级的 backup 目录与现库，不恢复数据。")
    parser.add_argument("backup", type=Path)
    parser.add_argument("--namespace", required=True)
    args = parser.parse_args()
    folder = args.backup.resolve(strict=True)
    ns = args.namespace
    subprocess.run(["sha256sum", "--quiet", "-c", "SHA256SUMS"], cwd=folder, check=True)
    config = yaml.safe_load((folder / "site.yaml").read_bytes())
    require(config["namespace"] == ns, "备份命名空间不匹配。")
    db = subprocess.check_output([
        "docker", "ps", "-q", "--filter", "label=io.kubernetes.pod.namespace=" + ns,
        "--filter", "label=io.kubernetes.container.name=postgres",
    ], text=True).strip()
    require(re.fullmatch("[0-9a-f]{12,64}", db), "未找到唯一的本地 PostgreSQL 容器。")
    print(f"命名空间 {ns}，备份 {folder}", flush=True)
    # No database argument for pg_restore. Its output is only parsed, never executed.
    with (folder / "dsh.dump").open("rb") as source:
        before = read_dump(["docker", "exec", "-i", db, "pg_restore", "-f", "-", "-a", "-n", "dsh",
                            *["--table=" + name for name in TABLES]], source)
    require(counts(before) == (folder / "counts.txt").read_text().strip(), "备份与 counts.txt 不符。")
    live = read_dump(["docker", "exec", db, "pg_dump", "-U", "postgres", "-d", "dsh", "-a",
                      "--lock-wait-timeout=10s", *["--table=dsh." + name for name in TABLES]])
    print(f"账号|会话|事件  {counts(before)} → {counts(live)}")
    added = compare(before, live)
    if added:
        print("仅追加，仍需核实写入来源。请保持停写并复查，确认后再用原包 --check 验收。")
        return 2
    print("三张表一致。仍需核对 Helm 修订和应用验收结果。")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError, yaml.YAMLError) as error:
        sys.exit("停止验收，请保持停写。 " + (str(error) if type(error) is ValueError else type(error).__name__))
