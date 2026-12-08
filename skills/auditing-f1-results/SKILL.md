---
name: auditing-f1-results
description: Use when someone doubts race results, points or standings in Poule Position, asks whether the numbers are right, after a result was re-synced or corrected, or before standings are frozen, mailed or announced.
---

# Auditing F1 results and points

## Overview
A second and third opinion on the live data, already written. Run it; do not rebuild it.

## Run
From the repository root, on the home network (reads the Pi over SSH, Jolpi and F1DB), with the season in question:

```bash
bash skills/auditing-f1-results/audit.sh 2026
```

It only reads: the export runs in a read-only transaction and takes no email addresses. It downloads the newest F1DB release (about 4.5 MB, checksum verified) and deletes all fetched data afterwards.

It checks every stored finishing position and first retirement against Jolpi and F1DB, re-scores every prediction with its own copy of the rules, compares the frozen season (what players see once it is over) with those points, and prints the season totals. Exit 0 agrees, 1 differs, 2 nothing was checked (say so, never report it as fine).

Read the whole `RESULT` line: what follows in brackets was not checked or is not final.

## Reading differences

| What it shows | Likely meaning | Look next |
|---|---|---|
| `(stored differs from the other two)` | Our data is wrong | Confirm with the FIA final classification |
| `(Jolpi differs ...)` or `(F1DB differs ...)` | That source is wrong or behind | FIA final classification for that race only |
| `(all three differ)` | Not settled | FIA final classification |
| A race that just finished, or `[status provisional]` | Penalties still coming | Run again after the final results |
| `Not in F1DB yet` | F1DB releases hours after a race | Run again later |
| `(F1DB not checked)` | Download failed, only Jolpi was compared | Say so; run again |
| `#12` instead of a driver code | F1DB car number unknown in our drivers table | That season's driver rows |
| Points differ, results agree | Result replaced without re-scoring, or scoring rules changed | `calculateRacePoints` in `leaderboardController.ts` |
| Frozen differs from stored points | Data changed after the freeze | Which race changed; has the recap mail gone out? |
| `name differs` | Round numbers shifted (cancelled race) | The calendar |

formula1.com is a quick look; the FIA classification decides. If the scoring rules changed on purpose, update `audit.py` before trusting it, then run `python3 -I skills/auditing-f1-results/test_audit.py`.

## When something differs
Answer first with what the audit shows: race, position, what each source says, and whose points or season total would change. Call it unconfirmed, then check the FIA classification.

Change nothing: a re-sync or re-score replaces data and needs the owner's yes (`decisions.md`). With a yes: back up the database (command in `skills/emergency-repair`), use "Recalculate a single race" in the Pitlane, never a forced whole-season re-sync, and run the audit again. A frozen season cannot be recomputed once its recap mail has gone out.

## Say what was not checked
The script does not cover these, so name them in your answer:
- Season awards.
- Whether picks were saved before the lock.
- The FIA documents themselves, unless a difference sent you there. F1DB does not say where its data comes from, so two agreeing sources are strong, not proof.

F1DB: https://github.com/f1db/f1db (CC BY 4.0).
