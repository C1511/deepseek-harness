"""Reject incomplete/redirected legacy user trees before touching the destination."""
import json
import sys
from pathlib import Path
from uuid import UUID


def check(root):
    def directory(path, required=False):
        if path.is_symlink() or ((required or path.exists()) and not path.is_dir()):
            raise ValueError(f"Missing or redirected snapshot directory: {path}")

    for name in ("gateway", "users", "platform", "platform/shared", "platform/shared/skills"):
        directory(root / name, required=name in ("gateway", "users"))
    users = json.loads((root / "gateway/users.json").read_text(encoding="utf-8"))["users"]
    owners = {str(UUID(u["uuid"])) for u in users.values()}
    if len(owners) != len(users):
        raise ValueError("Duplicate snapshot user UUID")
    for path in (root / "users").iterdir():
        directory(path, required=True)
        if path.name not in owners:
            raise ValueError(f"Unmapped user directory: {path}")
        for name in ("home", "home/sessions", "workspace", "user-home"):
            directory(path / name)
        if (path / "home/sessions").exists() or (path / "home/profiles").exists():
            directory(path / "workspace", required=True)
    # Slots are assigned at registration, before the first workspace is created.
    missing = sum(not (root / "users" / owner).exists() for owner in owners)
    print(f"Snapshot: {len(owners)} accounts, {missing} without a private directory. "
          "Check that these accounts never started a workspace.", file=sys.stderr)


if __name__ == "__main__":
    check(Path(sys.argv[1]))
