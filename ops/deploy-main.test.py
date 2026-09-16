"""Exercise deployment transitions with isolated services, source and state."""
import fcntl
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("deploy-main.sh").read_text()


class Deployment(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.root = self.base / "app"
        self.state = self.base / "state"
        self.data = self.base / "data"
        old = self.root / "current"
        old.mkdir(parents=True)
        (old / ".release-commit").write_text("old\n")
        self.data.mkdir()
        (self.data / "users.json").write_text('{"preserved":true}')
        fixture = self.base / "source"
        for directory in ["backend-go", "frontend-svelte", "ops", "maintainer"]:
            (fixture / directory).mkdir(parents=True)
        (fixture / "maintainer/smoke-local.sh").write_text("exit 0\n")
        (fixture / "ops/deploy-main.sh").write_text(SCRIPT)
        (fixture / "ops/backup.sh").write_text(
            '#!/bin/bash\nmkdir -p "$4"\n'
            'tar -czf "$4/kiss-startpage-backup-test.tar.gz" -C "$2" .\n'
        )
        tools = self.base / "bin"
        tools.mkdir()
        scripts = {
            "git": 'case "$*" in *rev-parse*) echo new;; '
            '*archive*) echo archive >> "$EVENTS"; tar -cf - -C "$FIXTURE" .;; esac',
            "go": 'echo "go $*" >> "$EVENTS"',
            "npm": 'test "$FAIL" != build',
            "npx": "exit 0",
            "mv": 'if [[ "$2" == "$ROOT/.rollback" ]]; then\n'
            '  echo rollback-pointer >> "$EVENTS"\n'
            '  [[ "$FAIL" != rollback-pointer ]] || exit 1\n'
            'fi\n'
            'exec /usr/bin/mv "$@"',
            "tar": 'if [[ "$1" == -xzf ]]; then\n'
            '  echo rollback-data >> "$EVENTS"\n'
            '  if [[ "$FAIL" == rollback-data ]]; then\n'
            '    echo partially-restored > "$DATA/users.json"\n'
            '    exit 1\n'
            '  fi\n'
            'fi\n'
            'exec /usr/bin/tar "$@"',
            "systemctl": 'echo "$*" >> "$EVENTS"\n'
            'if [[ "$1" == stop && "$FAIL" == rollback-stop && '
            '"$(cat "$ROOT/current/.release-commit")" == new ]]; then exit 1; fi\n'
            'if [[ "$1" == start && "$(cat "$ROOT/current/.release-commit")" == new ]]; then\n'
            '  echo changed > "$DATA/users.json"\n'
            '  if [[ "$FAIL" == identity ]]; then\n'
            '    ln -sfn "$ROOT/releases/new-impostor" "$ROOT/current"\n'
            '  fi\n'
            'fi\n'
            '[[ "$1" != is-active || "$FAIL" != service ]]',
            "curl": 'echo "health $(cat "$ROOT/current/.release-commit")" >> "$EVENTS"\n'
            'if [[ "$FAIL" == recovery && "$(readlink -f "$ROOT/current")" == '
            '"$ROOT/releases/new-fixture" ]]; then exit 1; fi\n'
            'case "$FAIL" in rollback-stop|rollback-pointer|rollback-data) exit 1;; esac\n'
            '[[ "$FAIL" != health && "$FAIL" != rollback ]] || exit 1\n'
            '[[ "$FAIL" != activation || "$(cat "$ROOT/current/.release-commit")" != new ]]',
            "sleep": "exit 0",
        }
        for name, body in scripts.items():
            path = tools / name
            path.write_text("#!/bin/bash\n" + body + "\n")
            path.chmod(0o755)
        installed = self.base / "installed"
        installed.mkdir()
        script = SCRIPT.replace(
            "export PATH=/usr/local/go/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            'export PATH="$TOOLS:/usr/bin:/bin"',
        ).replace("/var/lib/kiss-startpage-deploy", str(self.state)).replace(
            "/opt/kiss-startpage", str(self.root)
        ).replace("/var/lib/kiss-startpage", str(self.data)).replace(
            "/usr/local/libexec", str(installed)
        )
        self.script = self.base / "run.sh"
        self.script.write_text(script)
        self.env = {
            **os.environ,
            "TOOLS": str(tools),
            "FIXTURE": str(fixture),
            "EVENTS": str(self.base / "events"),
            "ROOT": str(self.root),
            "DATA": str(self.data),
        }

    def run_deploy(self, *args, fail="", success=True):
        result = subprocess.run(
            ["bash", str(self.script), *args],
            env={**self.env, "FAIL": fail},
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result

    def events(self):
        path = self.base / "events"
        return path.read_text() if path.exists() else ""

    def same_release(self):
        release = self.root / "releases/new-fixture"
        release.mkdir(parents=True)
        (release / ".release-commit").write_text("new\n")
        current = self.root / "current"
        (current / ".release-commit").unlink()
        current.rmdir()
        current.symlink_to(release)
        self.state.mkdir()
        (self.state / "active").write_text("new\n")
        return release

    def assert_old_preserved(self):
        self.assertEqual((self.root / "current/.release-commit").read_text(), "old\n")
        self.assertEqual((self.data / "users.json").read_text(), '{"preserved":true}')
        self.assertEqual((self.state / "failed").read_text(), "new\n")

    def test_build_failure_blocked_default_then_explicit_retry(self):
        self.run_deploy(fail="build", success=False)
        self.assert_old_preserved()
        self.assertNotIn("kiss-startpage-api", self.events())
        before = self.events()
        result = self.run_deploy(success=False)
        self.assertIn("previously failed; use --retry", result.stderr)
        self.assertEqual(self.events(), before)
        self.run_deploy("--retry")
        self.assertEqual(self.events().count("archive\n"), 2)
        self.assertEqual((self.state / "active").read_text(), "new\n")
        self.assertFalse((self.state / "failed").exists())

    def test_success_activates_exact_commit(self):
        self.run_deploy()
        self.assertTrue((self.root / "current").is_symlink())
        self.assertEqual((self.root / "current/.release-commit").read_text(), "new\n")
        self.assertEqual((self.state / "active").read_text(), "new\n")
        self.assertIn("is-active --quiet kiss-startpage-api", self.events())
        self.assertIn("health new", self.events())

    def test_same_healthy_checks_identity_and_health_without_build(self):
        release = self.same_release()
        self.run_deploy()
        self.run_deploy("--retry")
        self.assertEqual((self.root / "current").resolve(), release)
        self.assertNotIn("archive", self.events())
        self.assertNotIn("start kiss-startpage-api", self.events())
        self.assertIn("is-active --quiet kiss-startpage-api", self.events())
        self.assertIn("health new", self.events())

    def test_same_unhealthy_fails(self):
        self.same_release()
        for failure in ["health", "service"]:
            with self.subTest(failure=failure):
                result = self.run_deploy(fail=failure, success=False)
                self.assertIn("identity or health check failed", result.stderr)
        self.assertNotIn("archive", self.events())

    def test_same_sha_retry_rebuilds_unhealthy_release_then_is_noop(self):
        release = self.same_release()
        self.run_deploy(fail="recovery", success=False)
        self.assertNotIn("archive", self.events())
        self.run_deploy("--retry", fail="recovery")
        first = (self.root / "current").resolve()
        self.assertNotEqual(first, release)
        self.run_deploy("--retry")
        self.assertEqual((self.root / "current").resolve(), first)
        self.assertEqual(self.events().count("archive\n"), 1)
        self.assertEqual(self.events().count("stop kiss-startpage-api\n"), 1)
        self.assertTrue((self.state / "backups/kiss-startpage-backup-test.tar.gz").exists())

    def test_same_sha_healthy_clears_only_matching_stale_failure(self):
        self.same_release()
        for args in [(), ("--retry",)]:
            with self.subTest(args=args):
                (self.state / "failed").write_text("new\n")
                self.run_deploy(*args)
                self.assertFalse((self.state / "failed").exists())
        (self.state / "failed").write_text("other\n")
        self.run_deploy("--retry")
        self.assertEqual((self.state / "failed").read_text(), "other\n")
        self.assertNotIn("archive", self.events())
        self.assertNotIn("start kiss-startpage-api", self.events())

    def test_same_sha_unhealthy_preserves_failed_marker(self):
        self.same_release()
        (self.state / "failed").write_text("new\n")
        self.run_deploy(fail="health", success=False)
        self.assertEqual((self.state / "failed").read_text(), "new\n")
        self.assertNotIn("archive", self.events())

    def test_same_sha_retry_recovers_invalid_identity(self):
        release = self.same_release()
        (release / ".release-commit").write_text("new\n\n")
        (self.state / "failed").write_text("new\n")
        self.run_deploy(success=False)
        self.assertEqual((self.state / "failed").read_text(), "new\n")
        self.assertNotIn("archive", self.events())
        self.run_deploy("--retry")
        self.assertNotEqual((self.root / "current").resolve(), release)
        self.assertFalse((self.state / "failed").exists())
        self.assertIn("archive", self.events())

    def test_same_sha_requires_symlink(self):
        (self.root / "current/.release-commit").write_text("new\n")
        self.run_deploy(success=False)
        self.assertEqual(self.events(), "")

    def test_same_sha_requires_exact_marker(self):
        release = self.same_release()
        (release / ".release-commit").write_text("new\n\n")
        self.run_deploy(success=False)
        self.assertEqual(self.events(), "")

    def test_same_sha_requires_release_path(self):
        release = self.same_release()
        wrong = self.root / "releases/other-fixture"
        release.rename(wrong)
        (self.root / "current").unlink()
        (self.root / "current").symlink_to(wrong)
        self.run_deploy(success=False)
        self.assertEqual(self.events(), "")

    def test_failed_activation_verifies_healthy_rollback_and_still_fails(self):
        result = self.run_deploy(fail="activation", success=False)
        self.assert_old_preserved()
        self.assertIn("Rollback verified healthy", result.stderr)
        self.assertTrue(self.events().endswith("is-active --quiet kiss-startpage-api\nhealth old\n"))
        self.assertFalse((self.state / "active").exists())

    def test_failed_rollback_health_is_reported(self):
        result = self.run_deploy(fail="rollback", success=False)
        self.assert_old_preserved()
        self.assertIn("Rollback verification failed", result.stderr)
        self.assertIn("health old", self.events())

    def test_failed_rollback_systemd_health_is_reported(self):
        result = self.run_deploy(fail="service", success=False)
        self.assert_old_preserved()
        self.assertIn("Rollback verification failed", result.stderr)
        self.assertNotIn("health old", self.events())

    def test_failed_rollback_stop_preserves_candidate_data_and_evidence(self):
        result = self.run_deploy(fail="rollback-stop", success=False)
        self.assertIn("Rollback stop failed", result.stderr)
        self.assertIn("Rollback verification failed", result.stderr)
        self.assertNotIn("Rollback verified healthy", result.stderr)
        self.assertEqual((self.root / "current/.release-commit").read_text(), "new\n")
        self.assertEqual((self.data / "users.json").read_text(), "changed\n")
        self.assertEqual((self.state / "failed").read_text(), "new\n")
        self.assertTrue((self.state / "backups/kiss-startpage-backup-test.tar.gz").exists())
        self.assertEqual(len(list((self.root / "releases").glob("pre-pull-*"))), 1)
        self.assertFalse((self.root / ".rollback").exists())
        self.assertEqual(self.events().count("start kiss-startpage-api\n"), 1)
        self.assertTrue(self.events().endswith("stop kiss-startpage-api\n"))
        self.assertFalse((self.state / "active").exists())

    def test_failed_activation_restores_existing_symlink(self):
        previous = self.root / "releases/old-fixture"
        previous.parent.mkdir()
        (self.root / "current").rename(previous)
        (self.root / "current").symlink_to(previous)
        result = self.run_deploy(fail="activation", success=False)
        self.assert_old_preserved()
        self.assertEqual((self.root / "current").resolve(), previous)
        self.assertIn("Rollback verified healthy", result.stderr)

    def assert_restoration_failure_stays_stopped(self, result):
        self.assertIn("Rollback verification failed", result.stderr)
        self.assertNotIn("Rollback verified healthy", result.stderr)
        self.assertEqual(self.events().count("start kiss-startpage-api\n"), 1)
        self.assertEqual(self.events().count("stop kiss-startpage-api\n"), 2)
        after_stop = self.events().rsplit("stop kiss-startpage-api\n", 1)[1]
        self.assertNotIn("is-active", after_stop)
        self.assertNotIn("health", after_stop)
        self.assertEqual((self.state / "failed").read_text(), "new\n")
        self.assertFalse((self.state / "active").exists())
        backup = self.state / "backups/kiss-startpage-backup-test.tar.gz"
        self.assertTrue(backup.exists())
        saved_data = subprocess.run(
            ["/usr/bin/tar", "-xOzf", str(backup), "./users.json"],
            capture_output=True, text=True, check=True,
        )
        self.assertEqual(saved_data.stdout, '{"preserved":true}')
        self.assertEqual(len(list((self.root / "releases").glob("new-*"))), 1)
        previous = list((self.root / "releases").glob("pre-pull-*"))
        self.assertEqual(len(previous), 1)
        self.assertEqual((previous[0] / ".release-commit").read_text(), "old\n")
        return previous[0]

    def test_rollback_pointer_failure_skips_data_restore_and_restart(self):
        result = self.run_deploy(fail="rollback-pointer", success=False)
        previous = self.assert_restoration_failure_stays_stopped(result)
        self.assertIn("Rollback pointer restoration failed", result.stderr)
        self.assertEqual((self.root / "current/.release-commit").read_text(), "new\n")
        self.assertEqual((self.root / ".rollback").resolve(), previous)
        self.assertEqual((self.data / "users.json").read_text(), "changed\n")
        self.assertTrue(self.events().endswith("rollback-pointer\n"))
        self.assertNotIn("rollback-data", self.events())

    def test_rollback_partial_data_restore_failure_skips_restart(self):
        result = self.run_deploy(fail="rollback-data", success=False)
        previous = self.assert_restoration_failure_stays_stopped(result)
        self.assertIn("Rollback data restoration failed", result.stderr)
        self.assertEqual((self.root / "current").resolve(), previous)
        self.assertEqual((self.data / "users.json").read_text(), "partially-restored\n")
        self.assertFalse((self.root / ".rollback").exists())
        self.assertTrue(self.events().endswith("rollback-pointer\nrollback-data\n"))

    def test_activation_rejects_wrong_target_with_matching_marker(self):
        impostor = self.root / "releases/new-impostor"
        impostor.mkdir(parents=True)
        (impostor / ".release-commit").write_text("new\n")
        result = self.run_deploy(fail="identity", success=False)
        self.assert_old_preserved()
        self.assertIn("Rollback verified healthy", result.stderr)

    def test_busy_lock_fails_with_diagnostic(self):
        self.state.mkdir()
        with (self.state / "lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.run_deploy(success=False)
        self.assertIn("lock is busy", result.stderr)
        self.assertEqual(self.events(), "")
        self.assertFalse((self.state / "desired").exists())

    def test_invalid_arguments_fail_before_state_changes(self):
        for args in [("--unknown",), ("--retry", "extra"), ("",)]:
            with self.subTest(args=args):
                result = self.run_deploy(*args, success=False)
                self.assertEqual(result.returncode, 2)
                self.assertIn("Usage:", result.stderr)
                self.assertFalse(self.state.exists())

    def test_manual_unit_explicitly_retries(self):
        unit = Path(__file__).with_name("kiss-startpage-deploy.service").read_text()
        self.assertIn("ExecStart=/usr/local/libexec/kiss-startpage-deploy --retry\n", unit)


if __name__ == "__main__":
    unittest.main()
