"""Second opinion on a season: stored results against Jolpi and F1DB, stored points against a re-score.

Usage: python3 -I audit.py <data dir>, with in it db.json (export.sql), results-*.json and
sprint-*.json (Jolpi pages) and, when it could be fetched, f1db-csv.tgz plus f1db.tag
(F1DB, https://github.com/f1db/f1db, CC BY 4.0). audit.sh fetches those and runs this.
Exit code 0 when everything that was checked agrees, 1 when something differs.

The scoring and "first retirement" rules are written out again here on purpose: checking the app
with its own code would repeat its mistakes. When the rules change (backend/src/controllers/
leaderboardController.ts, backend/src/utils/resultStatus.ts), change them here too.
Tests: python3 -I test_audit.py
"""
import collections
import csv
import glob
import io
import json
import re
import sys
import tarfile

POINTS = {10: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], 8: [8, 7, 6, 5, 4, 3, 2, 1]}
FIRST_RETIREMENT_BONUS = 25
F1DB_TABLES = (("f1db-races-race-results.csv", "main"), ("f1db-races-sprint-race-results.csv", "sprint"))


def status_kind(status):
    s = (status or "").strip().lower()
    if s in ("", "finished", "lapped") or re.match(r"^\+\d+ laps?$", s):
        return "finished"
    if s in ("did not start", "dns", "did not qualify", "withdrew"):
        return "dns"
    if s in ("disqualified", "dsq", "excluded"):
        return "dsq"
    return "dnf"


def first_out(rows):
    retired = [r for r in rows if status_kind(r["status"]) == "dnf"]
    return max(retired, key=lambda r: r["position"])["driver"] if retired else None


def score(picks, dnf_pick, rows):
    size = len(picks)
    position = {r["driver"]: r["position"] for r in rows}
    points = 0
    for place, driver in enumerate(picks, start=1):
        actual = position.get(driver)
        if actual is None or actual > size:
            continue
        if actual == place:
            points += POINTS[size][place - 1]
        elif abs(actual - place) == 1:
            points += int(POINTS[size][place - 1] * 0.5 + 0.5)
    if size == 10 and dnf_pick is not None and dnf_pick == first_out(rows):
        points += FIRST_RETIREMENT_BONUS
    return points


def f1db_status(row):
    """F1DB's position text and retirement reason, in the words the app stores."""
    if row["positionText"] in ("DSQ", "EX"):
        return "Disqualified"
    if row["positionText"] in ("DNS", "DNQ", "DNPQ", "WD"):
        return "Did not start"
    # A driver who retired late is still classified with a number, and has a reason
    if row["positionText"] == "DNF" or row["reasonRetired"]:
        return "Retired"
    return "Finished"


def read_f1db(data_dir, season, code_by_number):
    """(release tag, results per (round, type)). Raises when there is no readable bundle."""
    results = collections.defaultdict(list)
    with open(f"{data_dir}/f1db.tag") as f:
        tag = f.read().strip()
    with tarfile.open(f"{data_dir}/f1db-csv.tgz") as tar:
        # Read straight from the archive: nothing downloaded is unpacked to disk
        for name, race_type in F1DB_TABLES:
            raw = tar.extractfile(f"package/data/{name}")
            for row in csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8")):
                if int(row["year"]) != season:
                    continue
                number = int(row["driverNumber"])
                results[(int(row["round"]), race_type)].append({
                    "position": int(row["positionDisplayOrder"]),
                    "driver": code_by_number.get(number, f"#{number}"),
                    "status": f1db_status(row),
                })
    return tag, results


def disagreement(values):
    """values: {source name: driver} of the sources that have this race. None when they agree."""
    said = list(values.values())
    if len(set(said)) <= 1:
        return None
    line = ", ".join(f"{name} {value or 'nobody'}" for name, value in values.items())
    if len(values) == 3:
        alone = [name for name, value in values.items() if said.count(value) == 1]
        line += " (all three differ)" if len(alone) == 3 else f" ({alone[0]} differs from the other two)"
    return line


def main(data_dir):
    db = json.load(open(f"{data_dir}/db.json"))
    races = db["races"] or []
    code = {d["id"]: d["code"] for d in db["drivers"] or []}
    nick = {p["id"]: p["nickname"] for p in db["players"] or []}

    official = collections.defaultdict(list)
    names = {}
    for kind, key, race_type in (("results", "Results", "main"), ("sprint", "SprintResults", "sprint")):
        for path in sorted(glob.glob(f"{data_dir}/{kind}-*.json")):
            for race in json.load(open(path))["MRData"]["RaceTable"]["Races"]:
                slot = (int(race["round"]), race_type)
                names[slot] = race["raceName"]
                official[slot] += [
                    {"position": int(x["position"]), "driver": x["Driver"]["code"], "status": x["status"]}
                    for x in race[key]
                ]

    # F1DB knows car numbers, the app knows which driver had which number that season
    code_by_number = {d["number"]: d["code"] for d in db["drivers"] or [] if d.get("season") == db.get("season")}
    f1db_tag, f1db, f1db_problem = None, {}, None
    try:
        f1db_tag, f1db = read_f1db(data_dir, db.get("season"), code_by_number)
    except FileNotFoundError:
        f1db_problem = "not fetched"
    except (OSError, KeyError, ValueError, tarfile.TarError) as error:
        f1db_problem = f"unreadable: {type(error).__name__} {error}"

    stored = collections.defaultdict(list)
    for table in ("race_results", "sprint_results"):
        for r in db[table] or []:
            stored[r["race_id"]].append(
                {"position": r["position"], "driver": code[r["driver_id"]], "status": r["status"]}
            )

    heading = f"and F1DB {f1db_tag}" if f1db_tag else f"(F1DB {f1db_problem})"
    print(f"== Stored results against Jolpi {heading}")
    checked = also_f1db = not_run = wrong_races = 0
    slots = set()
    not_in_f1db = []
    for race in races:
        slot = (race["round"], race["race_type"])
        slots.add(slot)
        have = {"stored": stored[race["id"]], "Jolpi": official.get(slot), "F1DB": f1db.get(slot)}
        have = {name: sorted(rows, key=lambda r: r["position"]) for name, rows in have.items() if rows}
        if not have:
            not_run += 1
            continue
        checked += 1
        found = []
        if "stored" not in have:
            found.append(f"result found at {' and '.join(have)}, nothing is stored")
        else:
            if "Jolpi" not in have:
                found.append("stored, but Jolpi has no result")
            elif names[slot].lower() not in race["race_name"].lower():
                found.append(f"name differs, Jolpi says {names[slot]}")
            if "F1DB" in have:
                also_f1db += 1
            elif f1db_tag:
                not_in_f1db.append(f"R{race['round']} {race['race_name']}")
            if len(have) > 1:
                at = {name: {r["position"]: r["driver"] for r in rows} for name, rows in have.items()}
                for pos in sorted(set().union(*at.values())):
                    line = disagreement({name: places.get(pos) for name, places in at.items()})
                    if line:
                        found.append(f"P{pos}: {line}")
                if race["race_type"] == "main":
                    line = disagreement({name: first_out(rows) for name, rows in have.items()})
                    if line:
                        found.append(f"first retirement: {line}")
        if found:
            wrong_races += 1
            note = "" if race["status"] == "completed" else f" [status {race['status']}]"
            print(f"  R{race['round']} {race['race_name']}{note}:")
            for line in found:
                print(f"    {line}")
    missing = []
    for name, results in (("Jolpi", official), ("F1DB", f1db)):
        extra = sorted(set(results) - slots)
        if extra:
            missing += extra
            print(f"  {name} has races that are not in the database (round, type): {extra}")
    summary = f"  {checked} races checked, {wrong_races} differ, {not_run} not run yet"
    print(summary + (f"; {also_f1db} of them also against F1DB" if f1db_tag else ""))
    if not_in_f1db:
        print(f"  Not in F1DB yet: {', '.join(not_in_f1db)}")
    provisional = [f"R{r['round']} {r['race_name']}" for r in races if stored[r["id"]] and r["status"] != "completed"]
    if provisional:
        print(f"  Not final yet, may still change: {', '.join(provisional)}")

    print("== Stored points against a re-score")
    race_by_id = {r["id"]: r for r in races}
    total = collections.Counter()
    sources = {"Jolpi": official, **({"F1DB": f1db} if f1db_tag else {})}
    on_source = {name: collections.Counter() for name in sources}
    wrong_points = []
    scored = 0
    for table in ("predictions", "sprint_predictions"):
        for p in db[table] or []:
            race = race_by_id[p["race_id"]]
            rows = stored[race["id"]]
            if not rows:
                continue
            scored += 1
            picks = [code.get(d) for d in p["picks"]]
            dnf = code.get(p.get("dnf_pick"))
            expected = score(picks, dnf, rows)
            if expected != p["points_earned"]:
                wrong_points.append((race["race_name"], nick[p["user_id"]], p["points_earned"], expected))
            total[p["user_id"]] += p["points_earned"]
            slot = (race["round"], race["race_type"])
            for name, results in sources.items():
                on_source[name][p["user_id"]] += score(picks, dnf, results.get(slot) or rows)
    for race_name, who, have, want in wrong_points[:20]:
        print(f"  {race_name} | {who}: stored {have}, re-score {want}")
    print(f"  {scored} predictions re-scored, {len(wrong_points)} differ")
    shifted = [(name, nick[u], total[u], on_source[name][u])
               for name in sources for u in total if total[u] != on_source[name][u]]
    for name, who, have, want in shifted:
        print(f"  Season total on {name}'s results: {who} would be {want}, now {have}")

    print("== Frozen season (what the homepage and recap show)")
    frozen = db.get("frozen") or []
    moved = [(nick[f["user_id"]], f["points"], total[f["user_id"]]) for f in frozen if f["points"] != total[f["user_id"]]]
    for who, shown, now in moved:
        print(f"  {who}: frozen {shown}, stored points now {now}")
    print(f"  {len(frozen)} players compared, {len(moved)} differ" if frozen else "  Season is not frozen")

    print("== Season totals (stored points)")
    for place, (user, points) in enumerate(sorted(total.items(), key=lambda x: -x[1]), start=1):
        print(f"  {place:>2}. {nick[user]:<28}{points:>5}")

    clean = not (wrong_races or wrong_points or shifted or missing or moved) and checked > 0
    verdict = "everything agrees" if clean else "DIFFERENCES FOUND" if checked else "nothing to check"
    notes = []
    if provisional:
        notes.append("not all races are final")
    if not f1db_tag:
        notes.append("F1DB not checked")
    elif not_in_f1db:
        notes.append("F1DB does not have every race yet")
    print(f"RESULT: {verdict}" + (f" ({'; '.join(notes)})" if notes else ""))
    return 0 if clean else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
