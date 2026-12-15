"""Acceptance checks against the installed compiler in a disposable project."""
from contextlib import redirect_stderr
import fcntl
from io import StringIO
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

WEB = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WEB / "scripts"))
import typecheck_focus as focus  # noqa: E402

COMPILER = WEB / "node_modules/typescript/bin/tsc"


class Focus(unittest.TestCase):
    def setUp(self):
        self.work = TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.root = Path(self.work.name)
        self.addCleanup(os.umask, os.umask(0o077))
        self.write("next-env.d.ts", "declare const count: number;")
        self.write("tsconfig.json", json.dumps({
            "compilerOptions": {"target": "ES2022", "skipLibCheck": True, "strict": True},
            "include": ["**/*.ts"],
        }))
        self.write("main.ts", 'import { x } from "./value"; export const total: number = count+x;')
        self.write("value.ts", "export const x = 1;")
        self.write("unrelated.ts", 'export const other: number = "broken";')

    def write(self, file, text):
        (self.root / file).write_text(text)

    def test_selection_and_busy_cache(self):
        self.assertEqual(focus.select(self.root, ["./main.ts", "main.ts"]), ["main.ts"])
        for entries in ([], ["tsconfig.json"], ["missing.ts"], [str(WEB/"next-env.d.ts")]):
            with self.assertRaises((OSError, ValueError)):
                focus.select(self.root, entries)
        private = self.root/".editorial"
        private.mkdir(mode=0o700)
        with (private/"typecheck-focus.lock").open("a") as lock, redirect_stderr(StringIO()):
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.assertEqual(focus.check(self.root, ["main.ts"], COMPILER), 2)
        self.assertFalse((private/"typecheck-focus.json").exists())

    def test_reopens_imports_and_does_not_mask_type_errors(self):
        self.assertEqual(focus.check(self.root, ["main.ts"], COMPILER), 0)
        self.assertTrue((self.root/".editorial/typecheck-focus.tsbuildinfo").is_file())
        self.write("value.ts", 'export const x = "different";')
        self.assertNotEqual(focus.check(self.root, ["main.ts"], COMPILER), 0)
        self.write("value.ts", "export const x = 3;")
        self.assertEqual(focus.check(self.root, ["main.ts"], COMPILER), 0)
        self.assertNotEqual(focus.check(self.root, ["unrelated.ts"], COMPILER), 0)
        self.assertFalse(any(self.root.rglob("*.js")))


if __name__ == "__main__":
    unittest.main()
