---
name: auditing-f1-results
description: Use when someone doubts race results, points or standings in Poule Position, asks whether the numbers are right, after a result was re-synced or corrected, or before standings are frozen, mailed or announced.
---

# Auditing F1 results and points

## Overview
A second opinion on the live data, already written. Run it; do not rebuild it.

## Run
From the repository root, on the home network (reads the Pi over SSH and Jolpi):

```bash
bash skills/auditing-f1-results/audit.sh 2026
```

It only reads: the export runs in a read-only transaction, takes no email addresses, and the downloaded copy is deleted afterwards.

It checks every stored finishing position and first retirement against Jolpi, re-scores every prediction with its own copy of the rules, compares the frozen season (what players see once it is over) with those points, and prints the season totals. Exit 0 agrees, 1 differs, 2 nothing was checked (say so, never report it as fine).

## Reading differences

| What it shows | Likely meaning | Look next |
|---|---|---|
| A race that just finished, or `[status provisional]` | Penalties still coming | Run again after the final results |
| A completed race differs | One side is wrong | FIA final classification or formula1.com for that race only |
| Points differ, results agree | Result replaced without re-scoring, or scoring rules changed | `calculateRacePoints` in `leaderboardController.ts` |
| Frozen differs from stored points | Data changed after the freeze | Which race changed; has the recap mail gone out? |
| `name differs` | Round numbers shifted (cancelled race) | The calendar |

If the scoring rules changed on purpose, update `audit.py` before trusting it.

## When something differs
Report race, player, stored value and expected value. Change nothing: a re-sync or re-score replaces data and needs the owner's yes (`decisions.md`). A frozen season cannot be recomputed once its recap mail has gone out.

## Say what was not checked
The script does not cover these, so name them in your answer:
- Season awards.
- Whether picks were saved before the lock.
- Jolpi itself against the FIA, unless a difference sent you there.
