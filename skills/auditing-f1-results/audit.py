"""Second opinion on a season: stored results against Jolpi, stored points against a re-score.

Usage: python3 -I audit.py <data dir>, with db.json (export.sql) and results-*.json and
sprint-*.json (Jolpi pages) in it. audit.sh fetches those and runs this.
Exit code 0 when everything agrees, 1 when something differs.

The scoring and "first retirement" rules are written out again here on purpose: checking the app
with its own code would repeat its mistakes. When the rules change (backend/src/controllers/
leaderboardController.ts, backend/src/utils/resultStatus.ts), change them here too.
"""
import collections
import glob
import json
import re
import sys

POINTS = {10: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], 8: [8, 7, 6, 5, 4, 3, 2, 1]}
FIRST_RETIREMENT_BONUS = 25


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

    stored = collections.defaultdict(list)
    for table in ("race_results", "sprint_results"):
        for r in db[table] or []:
            stored[r["race_id"]].append(
                {"position": r["position"], "driver": code[r["driver_id"]], "status": r["status"]}
            )

    print("== Stored results against Jolpi")
    checked = not_run = wrong_races = 0
    slots = set()
    for race in races:
        slot = (race["round"], race["race_type"])
        slots.add(slot)
        mine = sorted(stored[race["id"]], key=lambda r: r["position"])
        theirs = sorted(official.get(slot, []), key=lambda r: r["position"])
        if not mine and not theirs:
            not_run += 1
            continue
        checked += 1
        found = []
        if not theirs:
            found.append("stored, but Jolpi has no result")
        elif not mine:
            found.append("Jolpi has a result, nothing is stored")
        else:
            if names[slot].lower() not in race["race_name"].lower():
                found.append(f"name differs, Jolpi says {names[slot]}")
            a = {r["position"]: r["driver"] for r in mine}
            b = {r["position"]: r["driver"] for r in theirs}
            for pos in sorted(set(a) | set(b)):
                if a.get(pos) != b.get(pos):
                    found.append(f"P{pos} stored {a.get(pos)}, Jolpi {b.get(pos)}")
            if race["race_type"] == "main" and first_out(mine) != first_out(theirs):
                found.append(f"first retirement stored {first_out(mine)}, Jolpi {first_out(theirs)}")
        if found:
            wrong_races += 1
            note = "" if race["status"] == "completed" else f" [status {race['status']}]"
            print(f"  R{race['round']} {race['race_name']}{note}: {'; '.join(found)}")
    missing = sorted(set(official) - slots)
    if missing:
        print(f"  Jolpi has races that are not in the database (round, type): {missing}")
    print(f"  {checked} races checked, {wrong_races} differ, {not_run} not run yet")
    provisional = [f"R{r['round']} {r['race_name']}" for r in races if stored[r["id"]] and r["status"] != "completed"]
    if provisional:
        print(f"  Not final yet, may still change: {', '.join(provisional)}")

    print("== Stored points against a re-score")
    race_by_id = {r["id"]: r for r in races}
    total = collections.Counter()
    on_official = collections.Counter()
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
            on_official[p["user_id"]] += score(picks, dnf, official[slot] if official.get(slot) else rows)
    for race_name, who, have, want in wrong_points[:20]:
        print(f"  {race_name} | {who}: stored {have}, re-score {want}")
    print(f"  {scored} predictions re-scored, {len(wrong_points)} differ")
    shifted = [(nick[u], total[u], on_official[u]) for u in total if total[u] != on_official[u]]
    for who, have, want in shifted:
        print(f"  Season total on Jolpi's results: {who} would be {want}, now {have}")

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
    print(f"RESULT: {verdict}" + (" (not all races are final)" if provisional else ""))
    return 0 if clean else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
