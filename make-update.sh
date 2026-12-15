#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
export PYTHONUTF8=1

# Optional project-local Linux build tools from the pinned workbench image.
tools="$PWD/.dsh-build/toolchain-linux-amd64/bin"
if [[ $(uname -sm) == "Linux x86_64" && -x "$tools/node" && -x "$tools/pnpm" ]]; then
    export PATH="$tools:$PATH"
fi

# Git Bash may resolve python3 to the Windows Store launcher.
for python in python3 python; do
    if "$python" -c 'import sys; sys.exit(sys.version_info < (3, 9))' >/dev/null 2>&1; then
        exec "$python" -B multi-user/helm/offline/package-update.py "$@"
    fi
done

echo '打包需要 Python 3.9 或更高版本，请确认 python3 或 python 在 PATH 中。' >&2
exit 1
