"""Exercise the local setup path without using real accounts or sending network traffic."""
import importlib.util
import io
import json
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest
from unittest.mock import patch

file = Path(__file__).resolve().parents[1] / "scripts/setup-following-feeds.py"
spec = importlib.util.spec_from_file_location("setup_feeds", file)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class InstagramSetupTest(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory(prefix="tdc-ig-helper-")
        self.addCleanup(root.cleanup)
        self.directory = Path(root.name) / ".editorial"
        self.config = self.directory / "following-config.json"
        self.marker = self.directory / "instagram-weekday.json"
        self.grant = {"token": "test-only", "graphVersion": "v27.0", "accountId": "66", "handles": ["fixture"]}

    def test_switch_is_private_and_saves_no_account_information(self):
        module.save_config(self.directory, "xPublic", {"bearerToken": "sample"})
        module.save_config(self.directory, "instagram", self.grant, weekday=True)
        updated = json.loads(self.config.read_text())
        self.assertEqual(updated["xPublic"], {"bearerToken": "sample"})
        self.assertEqual(json.loads(self.marker.read_text()), {
            "registration": updated["instagram"]["registration"], "schemaVersion": 1,
        })
        self.assertNotIn("test-only", self.marker.read_text())
        for f in [self.config, self.marker]:
            self.assertEqual(stat.S_IMODE(f.stat().st_mode), 0o600)
        previous = self.marker.read_bytes()
        module.save_config(self.directory, "xPublic", {"bearerToken": "renewal"})
        self.assertEqual(self.marker.read_bytes(), previous)
        module.pause_instagram(self.directory)
        self.assertFalse(self.marker.exists())
        self.assertEqual(json.loads(self.config.read_text())["instagram"], updated["instagram"])

    def test_manual_replacement_stops_weekday_use_and_invalid_setup_preserves_saved_connection(self):
        module.save_config(self.directory, "instagram", self.grant, weekday=True)
        prior = self.config.read_bytes(), self.marker.read_bytes()
        with self.assertRaises(ValueError):
            module.save_config(self.directory, "xPublic", {}, weekday=True)
        with self.assertRaises(ValueError):
            module.save_config(self.directory, "instagram", {"tooBig":"x"*9000}, weekday=True)
        self.assertEqual((self.config.read_bytes(), self.marker.read_bytes()), prior)
        module.save_config(self.directory, "instagram", self.grant)
        self.assertFalse(self.marker.exists())

    def test_resolver_accepts_only_verified_parent_reply_and_does_not_export_token(self):
        output = dict(status="verified", graphVersion="v27.0", accountId="66", funds=1)
        with patch.object(module.subprocess, "run", return_value=subprocess.CompletedProcess(
                [], 0, stdout=json.dumps(output).encode())) as run:
            grant, funds = module.resolve_professional_account("me", "test-only", ["fixture"])
        self.assertEqual(grant, self.grant)
        self.assertEqual(funds, 1)
        self.assertNotIn("test-only", repr(run.call_args.args))
        self.assertNotIn("env", run.call_args.kwargs)
        self.assertTrue(run.call_args.kwargs["capture_output"])
        self.assertTrue(run.call_args.kwargs["check"])
        for resp in (b"invalid", b"{}", b'{"status":"unavailable","issue":"test-only"}',
                     json.dumps(dict(output, funds=6)).encode()):
            with self.subTest(resp=resp), patch.object(module.subprocess, "run",
                    return_value=subprocess.CompletedProcess([], 0, stdout=resp)):
                with self.assertRaises(ValueError) as cm:
                    module.resolve_professional_account("me","test-only",["fixture"])
                self.assertNotIn("test-only", str(cm.exception))

    def test_owner_helper_requires_a_terminal_before_reading_any_keys(self):
        with patch.object(module.sys, "argv", ["setup", "instagram", "--discover", "--weekday"]), \
                patch.object(module.sys, "stdin", io.StringIO()), \
                patch.object(module.sys, "stderr", io.StringIO()), \
                patch.object(module.getpass, "getpass") as ask, patch.object(module.subprocess, "run") as run:
            self.assertEqual(module.main(), 2)
            ask.assert_not_called()
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
