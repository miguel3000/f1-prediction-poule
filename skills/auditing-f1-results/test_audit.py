"""Tests for audit.py on made-up seasons. Run: python3 -I skills/auditing-f1-results/test_audit.py"""
import csv
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest

AUDIT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "audit.py")
DRIVERS = {"AAA": 1, "BBB": 2, "CCC": 3, "DDD": 4}  # code: car number (and id in the database)
FINISHED = [("AAA", "Finished"), ("BBB", "Finished"), ("CCC", "Finished"), ("DDD", "Retired")]
F1DB_FINISHED = [("AAA", "1", ""), ("BBB", "2", ""), ("CCC", "3", ""), ("DDD", "DNF", "Engine")]


def swapped(rows, a=0, b=1):
    """The same classification with two drivers in each other's place."""
    out = list(rows)
    out[a] = (rows[b][0],) + rows[a][1:]
    out[b] = (rows[a][0],) + rows[b][1:]
    return out


def bundle(path, races):
    """An archive shaped like F1DB's f1db-csv.tgz, with only the columns the audit reads."""
    with tarfile.open(path, "w:gz") as tar:
        for name in ("f1db-races-race-results.csv", "f1db-races-sprint-race-results.csv"):
            out = io.StringIO()
            writer = csv.writer(out)
            writer.writerow(["year", "round", "positionDisplayOrder", "positionText", "driverNumber", "reasonRetired"])
            if name == "f1db-races-race-results.csv":
                for rnd, rows in races.items():
                    for place, (code, text, reason) in enumerate(rows, start=1):
                        writer.writerow([2026, rnd, place, text, DRIVERS[code], reason])
            data = out.getvalue().encode()
            info = tarfile.TarInfo(f"package/data/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))


def audit(stored, jolpi, f1db, picks=None, points=0):
    """stored and jolpi: {round: [(code, status)]}; f1db: {round: [(code, positionText, reason)]} or None."""
    with tempfile.TemporaryDirectory() as d:
        db = {
            "season": 2026,
            "races": [{"id": r, "round": r, "race_name": f"Test {r} Grand Prix", "race_type": "main",
                       "status": "completed"} for r in sorted(stored)],
            "drivers": [{"id": n, "code": c, "number": n, "season": 2026} for c, n in DRIVERS.items()],
            "race_results": [{"race_id": r, "position": p, "driver_id": DRIVERS[c], "status": s}
                             for r, rows in stored.items() for p, (c, s) in enumerate(rows, start=1)],
            "sprint_results": None,
            "predictions": [{"race_id": 1, "user_id": 7, "dnf_pick": None, "points_earned": points,
                             "picks": [DRIVERS.get(c) for c in picks] + [None] * (10 - len(picks))}] if picks else None,
            "sprint_predictions": None,
            "players": [{"id": 7, "nickname": "Tester"}],
            "frozen": None,
        }
        with open(f"{d}/db.json", "w") as f:
            json.dump(db, f)
        races = [{"round": str(r), "raceName": f"Test {r} Grand Prix",
                  "Results": [{"position": str(p), "Driver": {"code": c}, "status": s}
                              for p, (c, s) in enumerate(rows, start=1)]} for r, rows in jolpi.items()]
        with open(f"{d}/results-0.json", "w") as f:
            json.dump({"MRData": {"RaceTable": {"Races": races}}}, f)
        if f1db is not None:
            bundle(f"{d}/f1db-csv.tgz", f1db)
            with open(f"{d}/f1db.tag", "w") as f:
                f.write("v2026.9.0\n")
        run = subprocess.run([sys.executable, "-I", AUDIT, d], capture_output=True, text=True)
        return run.returncode, run.stdout + run.stderr


class ThreeSources(unittest.TestCase):
    def test_all_three_agree(self):
        code, out = audit({1: FINISHED}, {1: FINISHED}, {1: F1DB_FINISHED})
        self.assertEqual(code, 0, out)
        self.assertIn("F1DB v2026.9.0", out)
        self.assertIn("RESULT: everything agrees\n", out)

    def test_names_f1db_when_it_stands_alone(self):
        code, out = audit({1: FINISHED}, {1: FINISHED}, {1: swapped(F1DB_FINISHED)})
        self.assertEqual(code, 1, out)
        self.assertIn("P1: stored AAA, Jolpi AAA, F1DB BBB (F1DB differs from the other two)", out)

    def test_names_the_stored_result_when_it_stands_alone(self):
        code, out = audit({1: swapped(FINISHED)}, {1: FINISHED}, {1: F1DB_FINISHED})
        self.assertEqual(code, 1, out)
        self.assertIn("P1: stored BBB, Jolpi AAA, F1DB AAA (stored differs from the other two)", out)

    def test_names_jolpi_when_it_stands_alone(self):
        code, out = audit({1: FINISHED}, {1: swapped(FINISHED)}, {1: F1DB_FINISHED})
        self.assertEqual(code, 1, out)
        self.assertIn("P1: stored AAA, Jolpi BBB, F1DB AAA (Jolpi differs from the other two)", out)

    def test_says_when_all_three_differ(self):
        code, out = audit({1: FINISHED}, {1: swapped(FINISHED)}, {1: swapped(F1DB_FINISHED, 0, 2)})
        self.assertEqual(code, 1, out)
        self.assertIn("P1: stored AAA, Jolpi BBB, F1DB CCC (all three differ)", out)

    def test_points_on_f1db_results_are_reported(self):
        # AAA BBB CCC DDD as stored scores 70; with the top two swapped it scores 13+9+15+12 = 49
        code, out = audit({1: FINISHED}, {1: FINISHED}, {1: swapped(F1DB_FINISHED)},
                          picks=["AAA", "BBB", "CCC", "DDD"], points=70)
        self.assertEqual(code, 1, out)
        self.assertIn("Season total on F1DB's results: Tester would be 49, now 70", out)

    def test_classified_retirement_counts_and_a_non_starter_does_not(self):
        rows = [("AAA", "Finished"), ("BBB", "Finished"), ("CCC", "Retired"), ("DDD", "Did not start")]
        there = [("AAA", "1", ""), ("BBB", "2", ""), ("CCC", "3", "Engine"), ("DDD", "DNS", "Electrical")]
        code, out = audit({1: rows}, {1: rows}, {1: there})
        self.assertEqual(code, 0, out)

    def test_first_retirement_difference_is_reported(self):
        there = [("AAA", "1", ""), ("BBB", "2", ""), ("CCC", "3", ""), ("DDD", "4", "")]
        code, out = audit({1: FINISHED}, {1: FINISHED}, {1: there})
        self.assertEqual(code, 1, out)
        self.assertIn("first retirement: stored DDD, Jolpi DDD, F1DB nobody (F1DB differs from the other two)", out)


class F1dbNotThere(unittest.TestCase):
    def test_a_race_f1db_does_not_have_yet_is_not_a_difference(self):
        code, out = audit({1: FINISHED, 2: FINISHED}, {1: FINISHED, 2: FINISHED}, {1: F1DB_FINISHED})
        self.assertEqual(code, 0, out)
        self.assertIn("Not in F1DB yet: R2 Test 2 Grand Prix", out)
        self.assertIn("RESULT: everything agrees (F1DB does not have every race yet)", out)

    def test_without_the_bundle_the_result_says_f1db_was_not_checked(self):
        code, out = audit({1: FINISHED}, {1: FINISHED}, None)
        self.assertEqual(code, 0, out)
        self.assertIn("RESULT: everything agrees (F1DB not checked)", out)

    def test_without_the_bundle_jolpi_differences_still_count(self):
        code, out = audit({1: swapped(FINISHED)}, {1: FINISHED}, None)
        self.assertEqual(code, 1, out)
        self.assertIn("P1: stored BBB, Jolpi AAA\n", out)


if __name__ == "__main__":
    unittest.main()
