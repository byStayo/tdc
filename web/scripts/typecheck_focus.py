"""Run the project compiler on named entry points and their dependencies."""
import fcntl
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]


def select(root, names):
    if not names:
        raise ValueError("Pass one or more .ts or .tsx entries including affected consumers and tests.")
    root = root.resolve(strict=True)
    files = set()
    for name in names:
        path = (root / name).resolve(strict=True)
        relative = path.relative_to(root)
        if (not path.is_file() or path.suffix not in (".ts", ".tsx") or
                any(p.startswith(".") or p == "node_modules" for p in relative.parts)):
            raise ValueError("Expected TypeScript source files in this project.")
        files.add(relative.as_posix())
    return sorted(files)


def check(root, names, compiler):
    entries = select(root, names)
    work = root / ".editorial"
    work.mkdir(mode=0o700, exist_ok=True)
    info = work.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Use the publisher's private .editorial directory.")
    paths = [work / f"typecheck-focus.{suffix}" for suffix in ("lock", "json", "tsbuildinfo")]
    for path in paths:
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.getuid()
                or info.st_mode & 0o077):
            raise ValueError("Unexpected local typecheck file.")
    lock, config, cache = paths
    with lock.open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("A focused check is already running. Reuse its result if the scope is unchanged.", file=sys.stderr)
            return 2
        # An explicit files list prevents a missing entry from passing as an
        # empty include glob. Keep compiler options inherited from the project.
        payload = {
            "extends": "../tsconfig.json",
            "compilerOptions": {"incremental": True, "tsBuildInfoFile": "./" + cache.name},
            "files": ["../" + name for name in sorted(set(entries) | {"next-env.d.ts"})],
            "include": [],
        }
        config.write_text(json.dumps(payload) + "\n")
        start = time.monotonic()
        result = subprocess.run(
            ["node", str(compiler), "--noEmit", "--pretty", "false", "--project", str(config)],
            cwd=root, check=False, pass_fds=(handle.fileno(),),
        )
        print(f"Focused check of {len(entries)} entries and imports in {time.monotonic()-start:.2f}s. "
              "The full project release check remains separate.", file=sys.stderr)
        return result.returncode


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(check(ROOT, sys.argv[1:], ROOT / "node_modules/typescript/bin/tsc"))
    except (OSError, ValueError) as exc:
        print(f"Cannot run the focused check. {exc}", file=sys.stderr)
        sys.exit(2)
