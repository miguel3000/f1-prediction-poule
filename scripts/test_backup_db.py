"""Tests for backup-db.sh. Run: python3 -I scripts/test_backup_db.py

The script is run for real; only `docker` is replaced, by a stand-in that prints
a dump (or fails) the way FAKE_DUMP says.
"""
import gzip
import os
import re
import stat
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().with_name("backup-db.sh")

FAKE_DOCKER = r"""#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
echo "-- PostgreSQL database dump"
echo "CREATE TABLE users (id integer);"
case "${FAKE_DUMP:-ok}" in
  fail) echo "pg_dump: error: connection failed" >&2; exit 1 ;;
  cut) exit 0 ;;
esac
printf -- '--\n-- PostgreSQL database dump complete\n--\n\n\\unrestrict abc123\n\n'
"""


class BackupTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.dir = self.root / "db-backups"
        fake = self.root / "bin" / "docker"
        fake.parent.mkdir()
        fake.write_text(FAKE_DOCKER)
        fake.chmod(0o755)
        self.log = self.root / "docker.log"

    def run_script(self, *args, dump="ok"):
        env = {
            "PATH": f"{self.root / 'bin'}:/usr/bin:/bin",
            "HOME": str(self.root),
            "FAKE_LOG": str(self.log),
            "FAKE_DUMP": dump,
        }
        return subprocess.run(["bash", str(SCRIPT), *args], env=env,
                              capture_output=True, text=True, timeout=30)

    def nightly(self):
        return sorted(p.name for p in self.dir.glob("nightly-*"))

    def old_copies(self, count):
        self.dir.mkdir(exist_ok=True)
        names = [f"nightly-2026-01-{day:02d}-033000.sql.gz" for day in range(1, count + 1)]
        for name in names:
            (self.dir / name).write_bytes(gzip.compress(b"old"))
        return names

    def test_writes_the_whole_dump(self):
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        [name] = self.nightly()
        self.assertRegex(name, r"^nightly-\d{4}-\d{2}-\d{2}-\d{6}\.sql\.gz$")
        text = gzip.decompress((self.dir / name).read_bytes()).decode()
        self.assertIn("CREATE TABLE users", text)
        self.assertIn("dump complete", text)

    def test_dumps_the_live_database(self):
        self.run_script()
        self.assertEqual(self.log.read_text().strip(),
                         "exec f1-postgres pg_dump -U f1user f1_predictions")

    def test_only_the_owner_can_read_the_copies(self):
        self.dir.mkdir()
        self.dir.chmod(0o775)
        self.run_script()
        [name] = self.nightly()
        self.assertEqual(stat.S_IMODE(self.dir.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((self.dir / name).stat().st_mode), 0o600)

    def test_failed_dump_leaves_everything_as_it_was(self):
        old = self.old_copies(31)
        result = self.run_script(dump="fail")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.nightly(), old)

    def test_incomplete_dump_is_not_kept(self):
        old = self.old_copies(31)
        result = self.run_script(dump="cut")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("incomplete", result.stderr)
        self.assertEqual(self.nightly(), old)

    def test_keeps_the_newest_thirty(self):
        old = self.old_copies(31)
        self.run_script()
        kept = self.nightly()
        self.assertEqual(len(kept), 30)
        self.assertEqual(kept[:29], old[2:])
        self.assertNotIn(kept[29], old)

    def test_never_removes_copies_it_did_not_make(self):
        self.old_copies(31)
        manual = ["f1-before-group-play-2026-10-26.sql.gz", "f1-2026-01-01-1200.sql.gz"]
        for name in manual:
            (self.dir / name).write_bytes(b"x")
        self.run_script()
        for name in manual:
            self.assertTrue((self.dir / name).exists(), name)

    def test_status_without_any_copy(self):
        result = self.run_script("status")
        self.assertEqual(result.returncode, 1)
        self.assertIn("NONE", result.stdout)
        self.assertFalse(self.dir.exists(), "status must change nothing")

    def test_status_after_a_backup(self):
        self.run_script()
        result = self.run_script("status")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertNotIn("WARNING", result.stdout)
        self.assertIn(self.nightly()[0], result.stdout)

    def test_status_warns_when_the_newest_copy_is_old(self):
        [name] = self.old_copies(1)
        two_days_ago = time.time() - 48 * 3600
        os.utime(self.dir / name, (two_days_ago, two_days_ago))
        result = self.run_script("status")
        self.assertEqual(result.returncode, 1)
        self.assertIn("WARNING", result.stdout)


SKILL = SCRIPT.parent.parent / "skills" / "emergency-repair" / "SKILL.md"

RESTORE_DOCKER = r"""#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *pg_dump*) [ "${FAKE_DUMP:-ok}" = fail ] && exit 1; echo "-- state before the restore" ;;
  *psql*) cat > "$FAKE_STDIN" ;;
esac
"""


def skill_command(marker, name):
    """A command exactly as the repair skill prints it, found by what is in it."""
    blocks = re.findall(r"```bash\n(.*?)```", SKILL.read_text(), re.S)
    [command] = [block for block in blocks if marker in block]
    return command.replace("<file>", name)


RESTORE = "f1-before-restore-$(date"
FINISH = "--if-exists"


@unittest.skipUnless(SKILL.exists(), "not in the checkout")
class RestoreCommandTest(unittest.TestCase):
    NAME = "nightly-2026-01-01-033000.sql.gz"

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "db-backups").mkdir()
        (self.root / "db-backups" / self.NAME).write_bytes(gzip.compress(b"-- the copy\n"))
        fake = self.root / "bin" / "docker"
        fake.parent.mkdir()
        fake.write_text(RESTORE_DOCKER)
        fake.chmod(0o755)
        self.log = self.root / "docker.log"
        self.fed = self.root / "psql.sql"

    def restore(self, name=NAME, dump="ok", marker=RESTORE):
        env = {
            "PATH": f"{self.root / 'bin'}:/usr/bin:/bin",
            "HOME": str(self.root),
            "FAKE_LOG": str(self.log),
            "FAKE_STDIN": str(self.fed),
            "FAKE_DUMP": dump,
        }
        result = subprocess.run(["bash", "-c", skill_command(marker, name)], env=env, cwd=self.root,
                                capture_output=True, text=True, timeout=30)
        calls = self.log.read_text().splitlines() if self.log.exists() else []
        return result, calls

    def test_stops_saves_replaces_and_starts(self):
        result, calls = self.restore()
        self.assertEqual(result.returncode, 0, result.stderr)
        steps = ["compose stop app", "pg_dump", "dropdb", "createdb", "psql", "compose start app"]
        self.assertEqual(len(calls), len(steps), calls)
        for step, call in zip(steps, calls):
            self.assertIn(step, call)
        self.assertEqual(self.fed.read_text(), "-- the copy\n")
        [saved] = (self.root / "db-backups").glob("f1-before-restore-*.sql.gz")
        self.assertIn(b"before the restore", gzip.decompress(saved.read_bytes()))

    def test_wrong_file_name_touches_nothing(self):
        result, calls = self.restore(name="no-such-file.sql.gz")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])

    def test_database_survives_when_it_cannot_be_saved_first(self):
        result, calls = self.restore(dump="fail")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse([call for call in calls if "dropdb" in call], calls)

    def test_a_half_done_restore_can_be_finished(self):
        result, calls = self.restore(marker=FINISH)
        self.assertEqual(result.returncode, 0, result.stderr)
        steps = ["dropdb", "createdb", "psql", "compose start app"]
        self.assertEqual(len(calls), len(steps), calls)
        for step, call in zip(steps, calls):
            self.assertIn(step, call)
        self.assertEqual(self.fed.read_text(), "-- the copy\n")

    def test_finishing_with_a_wrong_file_name_touches_nothing(self):
        result, calls = self.restore(name="no-such-file.sql.gz", marker=FINISH)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
