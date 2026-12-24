# Champion pick: the first prediction of the season

Design, 24 December 2026. Not built yet.

## Intent

Before the first race of a season every player names the drivers' champion and the constructors'
champion. It is the first prediction they make (owner, 23 December 2026), it stays hidden until it
can no longer be changed, and it pays out when the season is over. It gives the opening weekend
something bigger than one race, and it can still turn the standings at the very end.

## Goals

- One driver and one team per player per season, asked before the first race prediction.
- Nobody, the owner included, sees another player's pick before the deadline.
- Points land in the normal season total of every poule, once, when the season is frozen.
- Nothing is visible to players until the owner switches it on.
- Ready before predictions open on Thursday 11 March 2027.

## Non-goals

- No other season predictions (podium of the championship, team mate battles, rookie of the year).
- No changing the pick during the season, and no half points for second place.
- No new kind of mail.
- Nothing for 2026.

## Anti-goals

The feature has failed if a pick can be read before the deadline, if a driver sync can delete or
move a pick, if the champion points are counted twice or distort "average per race", if the pages
contradict each other after scoring, or if a player who joins late is blocked from playing races.

## Rules of the game

Approved by the owner on 24 December 2026, the last two rows after the builder check.

| | |
|---|---|
| Points | Drivers' champion 100, constructors' champion 50. All or nothing. A perfect main race is 126. |
| Opens | With the first race: 3 days before the round 1 Grand Prix (2027: Thu 11 March, 16.00 Dutch time). |
| Closes | With the first lock of the season: the round 1 sprint if there is one, else the Grand Prix, the usual `PREDICTION_LOCK_MINUTES` before the start (2027: Sat 13 March, 13.00 Dutch time). |
| Required | While the window is open a player cannot save a race or sprint prediction without it. |
| Late | After the deadline there is no champion pick for that player. Races work as always. |
| Visibility | Own pick only until the deadline; after it, everyone in the poule sees everyone's. |
| AI player | Gaston picks too, under the same deadline. |
| Switch | A Pitlane switch for one named season, off by default. Before anyone has picked, off means the feature does not exist for players. Picks already saved keep counting. |
| Driver leaves the grid | Before the deadline the player is told and asked to choose again; after it the pick stands and cannot win. |

## What exists today

- A season total is the sum of `points_earned` over that season's race and sprint predictions, in one
  SQL fragment (`services/seasonPoints.ts`) used by the standings, the top three, the player page and
  the season freeze.
- Round 1 and its sprint open together, 3 days before the Grand Prix (`services/predictionWindow.ts`).
- Both prediction endpoints already refuse with a readable message (locked, not open, driver not racing).
- A driver sync removes a driver who left the grid when nothing refers to him, and reuses a row when
  a newcomer takes the number (`services/driverRoster.ts`). A pick pointing at a row could vanish or
  silently become another driver.
- Drivers are rows per season. Team names on those rows come from OpenF1, can be renamed mid-winter,
  and are "Unknown" when the list came from Jolpi.
- A finished season is frozen once by hand (`scripts/seasonRecap.ts`): dry run, `--freeze`, test mail, send.
- Owner switches live in `app_settings` (the race weekend preview uses one).

## Approaches

1. **Own table, scored by the season freeze (chosen).** A `season_picks` table, added as a third part
   of the season total. Small, keeps every race query as it is, and the champion is confirmed by the
   owner in the yearly step that already exists. Cost: a new table and a few places that must learn
   that points can exist without a race.
2. **A pretend "round 0" race** holding the pick as an ordinary prediction. Reuses submit, lock and
   visibility, but the calendar, standings, replay, recap and every scheduled job would each have to
   skip it. One forgotten filter shows a race that does not exist. Rejected.
3. **Two columns on `users`.** Least code, but holds one season only, which breaks "older seasons stay
   viewable". Rejected.

For scoring, an automatic job reading the final standings was considered and dropped: it runs once a
year, a wrong match would move the title, and the freeze is already a deliberate, checked step.

## Design

### Data

`season_picks`: `user_id` (deleted with the account), `season`, `driver_name`, `team_key`,
`driver_points`, `team_points` (both 0 until the freeze), `submitted_at`. One row per player and
season.

The pick stores who, not which row: the driver's name, compared the way the sync already compares
names (`nameKey`: accents and case ignored). The driver sync therefore needs no change and cannot
delete or move a pick. A pick whose name is not among that season's drivers is "not on the grid":
before the deadline the form says so and offers to choose again, with no mail and without blocking
race predictions.

Teams are a short hand-written list per season in the backend: key and display name, the key being
Jolpi's `constructorId` (for example `red_bull`), so a sponsor rename changes nothing and the final
standings match directly. It does not use the team names on the driver rows. A season without a list
cannot be switched on; the Pitlane says why. Writing the list is a new yearly step in `decisions.md`.

### Server

- Read my pick, with the options, the deadline and whether it is still open.
- Save or change my pick (driver of that season, team of that season's list, window open).
- The poule's picks, only after the deadline, scoped like every other poule list.
- While the switch is off nobody can save a pick and nothing blocks a race prediction. Reading answers
  404 as long as the season has no picks; once picks exist they stay readable under the same deadline
  rule, so no total holds points that no page explains.
- While the window is open and the switch is on, both race prediction endpoints refuse a player
  without a champion pick: "Pick your champions first". Never after the deadline.

### What the player sees

On the prediction screen of the opening weekend, above the race picker:

```
Step 1  Your champions                      closes Sat 13.00
  Drivers' champion        [ choose a driver  v ]    100 pts
  Constructors' champion   [ choose a team    v ]     50 pts
                                         [ Save champions ]

Step 2  Sprint prediction          (waits for step 1)
```

Once saved it shrinks to one line with the two names and a "Change" button until the deadline. The
prediction popup on the Races page sends a player who still has to choose to the same form. My
predictions shows the pick all season.

After the deadline the Championship page gets a "Champion picks" list for the poule, and the player
page a champion card. After the freeze each shows right (green) or wrong and the points.

Rules page, tutorial and FAQ get the rule in English and Dutch, shown only while the switch is on.
The copy for bots that do not run JavaScript is added when the owner announces the feature. The Rules
text "the entire 2026 season" is corrected in the same pass.

### Mail

- The round 1 race weekend preview lists the champion pick among the missing predictions.
- The reminder an hour before the first sprint gets one extra line for a player who has no pick.
- No confirmation mail.

### Scoring and totals

- `seasonRecap.js --season 2027` (dry run) shows the two champions read from Jolpi's final standings,
  what they match, every picked driver and team with its number of players, and the standings with
  champion points added but not saved. Run before the deadline it leaves the picks out. A flag lets
  the owner name the driver or team, or a second spelling, when the match is wrong or missing.
- A player with only a champion pick counts as taking part; today the freeze asks for a race or
  sprint prediction.
- `--freeze` writes `driver_points` and `team_points`, then computes the snapshot. `--replace`
  recalculates both. A freeze is refused when a champion cannot be matched.
- The season total includes champion points, so standings, top three, player page and podium follow
  by themselves.
- "Average per race" in the player stats leaves them out. Awards are about races and do not change.
- The season replay and the recap's climb chart each add up race points on their own. Both get one
  last step, "Champions", so they end on the same totals as the standings.
- A player's recap shows the two picks and what they earned.

### AI player

Gaston makes his champion pick on the opening weekend about two hours before the first lock, when he
reports ready, so it does not eat the 15 minutes he has for the race. Same rules as his race picks:
he looks up the news first, and no log or mail names what he chose. The owner is warned if he has no
champion pick 60 minutes before the deadline. If that attempt failed he tries again before any race
pick, because the sprint endpoint would refuse him. The manual fallback after a warning covers the
champions too.

### Pitlane

One card: the switch, how many players have picked and who has not yet (nicknames). Never the picks
before the deadline: the owner plays too. The switch is stored with its season, so it never opens the
next year's window by itself.

## Verification

Tests for the window, the gate on both endpoints, the switch being off, hiding before the deadline,
a pick surviving removal,
renumbering and number reuse in the driver sync, scoring and re-scoring at the freeze, totals and averages, account deletion and
Gaston. Then a rehearsal on a copy with a season shifted in time, from opening through freeze, in both
languages at phone width.

## Rollout

Deploy with the switch off at any moment. The owner switches it on before Thursday 11 March. The
driver list on that day is last season's grid; Sync Drivers after the first practice still applies.

## Left to the builder

File layout, component design within the site's style, exact wording of texts, and the layout of the
Pitlane card.
