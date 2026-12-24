# decisions.md — rules and templates for working on Poule Position

Read this before changing anything. It is the single place for the choices already made
(so they are not re-litigated) and the templates to start from (so new work looks like the
old work). Where it disagrees with `CLAUDE.md` or `PROJECT_SUMMARY.md`, **this file wins**:
those describe the structure, this describes what was decided.

Keep it alive: when the user makes a new decision or corrects a mistake, add it here in the
same change and say so in the reply. Never delete a rule because it is inconvenient; if one
is wrong, change it and note why in the log at the bottom.

---

## 1. How we work

### The people and the backlog
- The user directs one feature at a time. Do what was asked; do not start the next Pit Wall
  item on your own. "Add X to the Pit Wall" means add it, nothing more.
- **The Pit Wall** is the backlog: the claude.ai Artifact `https://claude.ai/artifact/57BKKkVpcHrk6ZM4XAMDD1`,
  database collection `items`, fields `id`, `title`, `note`, `section`, `order`, `done`.
  - `section` must be one of `legal`, `locale`, `product`, `content`, `growth`, `comms`,
    `scoring`, `brand`. The page only draws those eight; an item in any other section is
    invisible.
  - `order` continues after the highest one already in that section.
  - When something ships, set `done: true` and rewrite `note` to say what is live, from when,
    and what is not covered. Notes describe the result, not the plan.
- There is also a player-facing Pit Wall inside the app (`/pitwall`); it is separate and only
  for players the admin gave access. A player can send an idea, an implementation, or a plain
  **message** (something wrong, something to report). All three are rows in `pitwall_ideas`, are
  mailed to the owner the moment they arrive and show in the Pitlane card "Pit Wall Ideas". An idea
  is approved or declined; a message is only **marked handled**, and the optional note the owner
  adds is shown to the player under it. A message is one text: its title is its first line cut to
  80 characters, and the full text is kept when the title is not already all of it. Ideas and
  messages have separate limits of 10 waiting each; 20 submissions a day in total.

### Before you start
1. `git fetch && git log HEAD..origin/main --oneline` (or `git pull`) in the Mac clone. The Pi
   has its own checkout and has been ahead of the Mac clone before.
2. Read the files you are about to change. Match the surrounding code: comment density,
   naming, idiom.
3. If the work builds on calendar, schedule or results data, see section 3 first.

### Never do without an explicit yes in the chat
- Send anything to players (welcome, apology, newsletter, test mails to a real player address).
  Mail to the admin address (`kimi@pouleposition.nl`) about the site itself is fine.
- Delete players, predictions, results or points. Re-running a sync that replaces results counts.
- Change the sender, the DNS, the Cloudflare tunnel or anything outside this repo and the Pi
  checkout. If the change is theirs to make (DNS, Cloudflare, Search Console), give the steps.
- Put a real player's email address in a screen, a log line, a newsletter or a chat reply that
  does not need it (see section 6).

### Verify, and say what you verified
The user is tired of being the tester. For every change:
1. Typecheck and build: `npm run build` in `frontend/` and `backend/` (whichever changed).
2. Deploy (below), then check the live site: container healthy, the page or endpoint answers.
3. Look at it. Use the built-in browser at phone width (375, and 320 for headers and tables) and
   desktop; check both languages. Look for contradictions on screen, not only whether the new
   part renders.
4. Anything that needs a login: use a **throwaway account**, created with
   `POST /api/auth/register-password` and removed with `DELETE /api/auth/account` afterwards.
   Never use a real player's account or address. Do not leave test rows behind.
5. Data features: audit the stored data against the official source (section 3).
6. In the reply, state plainly what was verified and what was not (for example "Dutch text not
   read by a native speaker", "admin screen not opened, no admin login"). No hedging on what is
   verified, no claims about what is not.

### Deploy
```bash
# Mac clone
cd /Users/pumpkin/Claude/f1-prediction-poule
git add <files> && git commit -m "..." && git push origin main

# Pi (KetchupPI) — key auth, no password
ssh -p 314 pedropatata@192.168.1.118 \
  'cd /home/pedropatata/f1-prediction-poule && git pull origin main && docker compose build && docker compose up -d'

# Verify
ssh -p 314 pedropatata@192.168.1.118 "docker ps --filter name=f1-app --format '{{.Status}}'"   # expect (healthy)
curl -s -A "Mozilla/5.0 Chrome/120" -o /dev/null -w '%{http_code}\n' https://pouleposition.nl/
```
- Migrations run on every container start (`docker-entrypoint.sh`), so they must be idempotent.
- Env changes live in `backend/.env` on the Pi (not in git). Back it up first
  (`cp backend/.env backend/.env.bak-<what>`), then `docker compose up -d --force-recreate app`.
  Never print secrets.
- A redeploy recreates the container: **container logs and the cron log are lost**. Anything that
  must survive (email outcomes, check results) goes in the database.
- Commits end with the attribution line the session gives. Do not commit
  `poule-position-brand/` or stray design files.

### Tooling habits (each of these has bitten before)
- macOS: `sed -i ''` needs an empty suffix; unquoted globs fail in zsh. Prefer a short Python
  script for multi-line edits.
- `curl` against the live site needs a browser User-Agent or Cloudflare may refuse it.
- Built-in browser pane tab ids change after a restart; list tabs first. Setting a checkbox by
  tool does not update React state; click it.
- `transition-all` on buttons freezes mid-animation in a hidden pane, so measurements look
  wrong. Finish animations (`document.getAnimations().forEach(a => a.finish())`) before measuring.

---

## 2. The game

- **Main race**: predict the top 10. **Sprint**: predict the top 8. Drag-and-drop or tap.
- **Points are from the position you predicted**: main 25, 18, 15, 12, 10, 8, 6, 4, 2, 1; sprint
  8, 7, 6, 5, 4, 3, 2, 1.
  - Exact position: full points.
  - One place off (±1): `Math.round(base * 0.5)`.
  - Anything else: 0.
- **First retirement**: main races only, **mandatory** (the server rejects a main prediction
  without it), +25 if right. First out is the DNF classified last. DNS and disqualified do not
  count as retirements (`utils/resultStatus.ts` is the one place that decides this). A pick on a
  driver who does not start therefore scores nothing and is not replaced; if nobody retires, nobody
  gets the bonus. The Rules page ("DNF and DNS: what they mean") and the FAQ say so in both
  languages: change them together with `resultStatus.ts`.
- **One position, one driver.** Both prediction endpoints refuse positions that are not all different
  drivers of the race's season, and the main one a first-retirement pick that is not of that season
  (`services/predictionDrivers.ts`). The first-retirement pick may name a driver from the positions.
  The error names no driver.
- Predictions lock `PREDICTION_LOCK_MINUTES` before the start (default 1). A missed-prediction
  reminder goes out about 1 hour before; if a player still has nothing, their last prediction of the
  same season is copied in and they are told exactly what was copied. The copy also takes their last
  first-retirement pick. Nothing crosses seasons (driver rows are per season, so an old pick can never
  score): at the first race there is nothing to copy, and the reminder says so instead of promising it.
- Results are **provisional** first (points calculated and emailed after the race), **final**
  24 hours later (penalties). The final run never changes stored results on unconfirmed data.
  A race stays `provisional` until its final run has processed it (`services/raceStatus.ts`); a
  sync by hand from the Pitlane stores results but never closes such a race, because the final job
  skips anything that is not `provisional`. The scheduled final job runs Sundays and Mondays only;
  **Run final results** (Pitlane, Results Check) runs the same code
  (`services/finalResultsService.ts`) for one race on any day, once per race.
- The prediction list is in **qualifying order**, labelled Sprint Quali or Qualifying; no
  position numbers or three-letter codes (tried, removed). Any driver missing from the data is
  appended so every driver is always pickable. Once qualifying is over the **real starting grid,
  penalties applied**, is known and the list switches to it, labelled "Starting grid" (an open
  page switches by itself). Sources, earliest first: **formula1.com's results page**
  (`/en/results/<year>/races/<id>/<slug>/starting-grid`, `sprint-grid` for a sprint; server-rendered
  HTML table, plain request; read by the 5-minute cron `syncStartingGrid` every 15th minute for a
  start 75 minutes to 30 hours away, and refreshed when a penalty changes it; the race id comes
  from the page `/en/results/<year>/races`, whose n-th race is our round n, trusted only while that
  list is as long as our calendar; checked 1 Nov 2026 against Jolpi's grid for all 18 races so far:
  identical, penalties included; it is unofficial scraping, so a layout change just means this
  source finds no grid and the next ones take over). Then F1's own live timing feed (the GridPos
  per car, which the app is already connected to and which fills `starting_grid` about an hour
  before the start and overwrites the page's grid; first real test: US GP, 25 Oct 2026), then
  `syncStartingGrid` again, which asks OpenF1's position feed. OpenF1's free tier only serves a
  session once it is over, so that route mostly helps after the fact; its own `starting_grid`
  endpoint has no 2026 data and Jolpi only has the grid after the race. After the race the OpenF1
  position feed matched Jolpi's real grid for every race checked. If no source has a grid 20
  minutes before a start, the admin gets one email and the list keeps the qualifying order.
  Penalties announced after the page was last read and before the feed arrives are not reflected
  until the feed does. Scoring is unaffected: you predict finishing positions.
- **Gaston Mazzacane -ai-** is the AI player and plays by himself (`scripts/gaston/`, a systemd user
  timer on the Pi). About two hours before each start he checks that he can log in and that Claude
  answers, and reports that to the app. From 15 minutes before the start he collects the data (grid
  or qualifying, practice, standings, his recent picks, his notebook), always searches the web for the
  weather and the latest news (and for whatever else he wants to know), and submits through the same API as any player. A complete pick that is already
  there is left alone unless one of its drivers is ruled out. The owner gets a mail when he has not
  reported ready (65 to 20 minutes before a start) or has no pick (8 to 2 minutes before). He gets no
  confirmation or reminder mail, and no log or mail names a driver in his pick: the owner plays
  against him. The model that picks can search and read the web and nothing else: no shell, files,
  database, admin access or password. He is the account holding exactly that nickname (should his own
  be spelled differently: the oldest one starting with "Gaston Mazzacane"), so a namesake is an
  ordinary player.
- **PREDICTION** is the fallback by hand. When the user types it, give Gaston's pick for the next
  race straight away, no questions: figure out which race, research real form and any qualifying
  already driven, give the ordered list (top 10 plus a first-retirement pick for a main race, top 8
  for a sprint) and cite what you found. The user enters it themselves and says "Done, form filled".
  If it is unclear whether they want the sprint or the main race, ask that one thing.
- **Seasons**: a player's points are never stored as a running total. A season's total is summed from
  `points_earned` of that season's predictions and sprint predictions (`services/seasonPoints.ts`), so
  scoring a race can never mix seasons and nothing has to be reset. `services/season.ts` says which
  season the app is in: the calendar year (UTC), but never newer than the newest season in `races`, so
  on 1 January everybody starts on zero once the new calendar is loaded and nothing breaks before it is.
  Older seasons stay viewable: every season-bound endpoint takes `?season=` (unknown values fall back to
  the active season) and Standings, Races, Drivers and Stats have a season picker (`SeasonContext`).
  The cron scripts have no season in them: they work on whichever race is in their time window; the
  Monday results sync looks at the last 60 days. `users.total_points` is no longer read or written.
  **Starting a new season** (yearly): in the Pitlane set the season in Admin Actions, run Sync Race
  Calendar and Sync Drivers, then update the hand-written line-ups on the Teams page (`LINEUP_SEASON`).
  Loading early is safe: the first race stays closed to predictions until 3 days before it (see "Season
  wrap-up").
  Jolpi publishes the calendar months after OpenF1 does, so both syncs work before it: the calendar
  falls back to OpenF1 (`services/calendarLoad.ts`) and the drivers come from OpenF1 too
  (`services/driverRoster.ts`). Run Sync Race Calendar again once Jolpi has the season and it takes over
  (official circuit names, times). OpenF1 has no entry list until a season's first session has run, so
  before that Sync Drivers carries over the previous season's last grid as a **provisional** roster
  (the message says so); run it again after the first practice. A sync removes a driver who left the
  list only when nothing refers to him (no prediction, result, grid or exclusion), and never on a list
  shorter than 18. The first prediction every player makes is the champion and the champion team (see
  "Champion picks").
  **A driver is the person, not the car number** (`services/driverRoster.ts`): the season's own entry
  list moves an existing row to the new number (the champion's #1, say), so picks keep pointing at him.
  A list carried over from last season, or Jolpi's, never changes a number, and neither does a driver
  who already has a result, grid or qualifying time under it.
  The first weekend also shows no "Make your prediction" button on the Races page until it opens.

### Groups (private poules)

- A group is a private poule inside the game. Everyone still predicts once and scores the same;
  each group has its own standings, season replay, player stats and predictions list. The **main
  poule** is every player who plays in main. All of it is scoped in one place,
  `services/pouleScope.ts` `resolvePoule`; any new standings/stats/predictions query must filter
  on `u.id = ANY($1)` with its `userIds`.
- **Who starts groups**: only players the owner picks, with the Pitlane "Groups" switch
  (`users.can_start_groups`, off by default; admins need it too). A starter can have several groups;
  no size limit while this is being tested.
- **Names are unique** (ignoring case and extra spaces, `groups.name_key`), 3 to 40 characters,
  stored as plain text and always shown escaped.
- **The invite is one secret link** `/join/<code>` that the starter shares themselves. The app never
  emails invites. It works for many people until the starter presses "New link": the old one then
  shows "not valid". Codes are 24 random bytes; the preview shows only the group name, is rate
  limited, and unknown and reset codes look identical. Only the owner sees the code; it is never put in a log or an email.
- **Joining**: a new player signs up through `/auth?join=<code>`, lands on How to Play with a "You
  joined" banner and gets the normal welcome email with one extra line naming the group; an existing
  player sees "Join *name*?" and lands on the group standings. Everyone makes the choice "also play
  in the main poule" (`users.plays_in_main`): it starts from their current setting (ticked for a new
  player) and can be changed on the Profile page.
- **Group-only players** are absent from every main list (standings, replay, stats, top scorers).
  They cannot ask for the main poule (403) and default to their first group by name. A player in no
  poule at all is told so on the Standings page and can switch the main poule back on in the Profile;
  the Profile refuses "off" in the UI while they are in no group.
- **Visibility**: standings and points are always visible inside a poule; other players'
  **predictions only once the race has started** (`utils/predictionLock.ts`, the same moment
  predictions lock), also in the main poule. Nobody outside a group can learn it exists (404).
- **The player page** (`/players/:id?poule=`, `GET /api/players/:id/predictions`): tapping a name in
  the standings, the player stats or the Predictions table opens one player's predictions against the
  results, newest race first (the newest open, the others a row of coloured squares to tap open),
  optionally next to your own picks or another player's. It follows the same rules as the rest of
  group play: only started races, only races the player predicted, only players in the poule being
  looked at (anyone else is a 404), nothing but nickname, avatar and picks. The server marks every pick
  exact / near / miss with `utils/scoring.ts` (`judgePick`), the one place that decides it; a test adds
  the marks up and demands the stored points, so a colour can never disagree with a score. Sprints are
  their own card (8 picks, no first retirement). Not shown yet: which predictions were auto-copied,
  because the database does not record that.
- The owner cannot leave (they delete the group; an admin can reassign it); members can leave.
  Deleting a user removes their memberships and leaves the group ownerless, which the Pitlane shows
  as "No owner" with a reassign control. Deleting a group removes memberships only; points and
  predictions stay. Group lists show nicknames and avatars, never email addresses.
- No group rank in result emails in this first version.

### Drivers not racing a weekend

- A driver who sits a weekend out (illness, a stand-in drives) is marked in the Pitlane card "Drivers
  not racing" (table `driver_exclusions`, one row per season, round and driver; it covers the sprint
  and the main race). The optional stand-in is only named in the email.
- He disappears from the prediction picker whatever the source of the list (starting grid,
  qualifying, previous race, championship order), and `POST /api/predictions` and
  `/api/sprint-predictions` refuse a prediction that uses him, in a position or as first-retirement
  pick (`services/driverExclusionService.ts`).
- Predictions that already use him are **deleted** (only races that have not locked) and each of
  those players gets an email asking them to predict again (EN/NL, `sendPredictionResetNotice`).
  Nothing is substituted for them. The Pitlane reports how many were reset and how many mails failed.
- The auto-fill job never copies a prediction that uses such a driver; that player gets no copy and
  only the missed-prediction reminder before the lock.
- A weekend that has started cannot be changed. "Put back" removes the exclusion; reset predictions stay reset.
- The driver table needs a row for a stand-in before qualifying (results are matched by car number):
  add it, for example Hirakawa #50 for Haas, 31 Oct 2026.

### Season wrap-up

When the last race of a season is final, the season is **frozen** once, by hand
(`scripts/seasonRecap.ts`, `services/seasonRecapService.ts`; tables `season_snapshots`,
`season_recaps`, `season_awards`, `season_recap_log`). The podium, the recap page and the recap mail
read only the frozen copy, so later sign-ups or a deleted account cannot rewrite the ranks. One thing
is still read live, by the group rule: a player who has since left the main poule is hidden from the
main podium, awards and standings (their place stays empty; their own recap does not change).

- A freeze is refused while any race of the season is not `completed` or has no results, and a second
  freeze needs `--replace`, which is refused once a recap mail has gone out. A penalty that lands
  after that does not change the frozen numbers.
- Ranks are 1, 1, 3 style among main-poule players with at least one prediction. The AI player is
  ranked and, from the 2027 freeze on, wins awards like anyone else; he gets no mail. Players who
  never predicted have no recap.
- Awards, ties shared, every scored prediction counts (auto-copies included, the owner's choice):
  race of the season (highest score in one Grand Prix), sharpshooter (highest share of exact
  positions, at least 5 predictions), race pace (highest average per Grand Prix, at least 5), winner
  caller (most Grand Prix and sprint winners).
- Only account ids and numbers are stored; nickname and avatar are read live, and deleting an account
  removes that player's recap, awards and mail log.
- Podium, awards and standings are for **logged-in** main-poule players. Logged out, the homepage says
  which season is over and names nobody. A group-only player sees no main podium. The recap page
  `/recap/<season>` shows only your own season.
- The share image carries only the player's own nickname and numbers: no group, no other player.
- The homepage shows the podium and a countdown to the next season's first race until predictions open,
  **3 days before that race**, whether or not the next calendar is loaded. Then it shows predictions with a
  champion strip until that season's round 1 starts.
- **The first weekend of a season (round 1 and its sprint) is closed to predictions until 3 days before its
  main race**: exactly 72 hours, one opening moment for the weekend (`services/predictionWindow.ts`). It is
  enforced in `GET /api/races/upcoming` (404, which the homepage already treats as "season over"), in both
  prediction endpoints (400, "open 3 days before it") and in the race weekend preview mail, which waits for
  the next hourly run after the opening so it never sends players to a countdown. Every other race is open
  as soon as it is the next one, as before. Loading the next calendar early is therefore safe.
- The countdown to lights out of the first race sits under the heading of the podium page and of the
  logged-out page, in the signage stack of the race weekend banner, with the moment predictions open
  under it in Dutch time (`SeasonOpener.tsx`, `GET /api/races/season-opener`, `services/seasonOpener.ts`).
  Until the next calendar is loaded (by either source) it is read from OpenF1, which lists every round with
  its session times months before Jolpi does, and never written to `races`; that answer is cached for 6 hours
  (5 minutes when OpenF1 has nothing or fails). Once our own calendar has the race, the countdown runs from our
  rows (one query, no OpenF1 call) and is gone the moment predictions open: the normal banner and prediction
  screen take over. OpenF1 allows only a few calls a second (HTTP 429 beyond that), so a season whose first
  weekend is already over costs no session lookup.

Yearly steps, on the Pi (`docker exec f1-app node dist/scripts/seasonRecap.js --season 2026 ...`):

1. No flag: dry run. Check the top three and the award winners.
2. `--freeze` (after the owner's yes): the podium goes live.
3. `--test` `[--as "Nickname"]` `[--lang en|nl]`: the mail to `ADMIN_EMAIL` only. Check both languages
   and the button while logged out.
4. `--send` `[--only "A,B"]` (only after an explicit yes): once per player. It skips unsubscribed
   players and the AI; a failed mail is retried by running it again (after a time-out it may have
   arrived the first time). The script stops on any word or flag it does not expect. "Started but never confirmed"
   means a run died mid-send: check with that player before removing the log row.

There is deliberately no cron job and no Pitlane button.

### Champion picks

Before the first race of a season every player names the drivers' champion and the constructors'
champion (table `season_picks`: the driver's name and the team key, not a row id, so a driver sync
cannot move a pick). Spec: `docs/superpowers/specs/2026-12-24-champion-pick-design.md`.

- **Points**: drivers' champion 100, constructors' champion 50, all or nothing. Added to the season
  total once, when the season is frozen; "per race" averages and awards count races only.
- **Window**: opens with the first race, 3 days before the round 1 Grand Prix, and closes at the first
  lock of round 1 (the sprint if there is one), `PREDICTION_LOCK_MINUTES` before the start. 2027:
  Thu 11 March 16.00 to Sat 13 March 13.00 Dutch time.
- **Required**: while the window is open both prediction endpoints refuse a player without champion
  picks (`Pick your champions first`). After the deadline races work as always and that player simply
  has no champion points. Nothing is copied forward.
- **Visibility**: your own pick only until the deadline, admin included; after it everyone in the
  poule sees everyone's. No log, mail or journal line names a pick.
- **Switch**: the Pitlane card "Champion picks", for one named season, off by default
  (`app_settings.champion_pick_season`). Off with no picks saved means players see nothing, not even
  the rule. It cannot go on for a season without a team list. Picks already saved keep counting.
- A driver who leaves the grid before the deadline: the player is told and asked to choose again.
  After it the pick stands and cannot win.
- Gaston picks too, under the same deadline, right after he reports ready for the first race (or
  before his first race pick if still missing). The owner gets one mail in the last hour if he has
  none.

Yearly steps:

1. Before the season: write its team list in `backend/src/data/championTeams.ts`. The keys must be the
   constructor ids Jolpi uses (`https://api.jolpi.ca/ergast/f1/<year>/constructors.json`, or last
   season's while the new one is not there), because the freeze matches on them.
2. Deploy, then switch on in the Pitlane before the Thursday before round 1, so that the race weekend
   preview mentions it. Check that the first lock is on a Saturday or Sunday: Gaston's warning mail
   runs from the weekend cron.
3. At the freeze the dry run prints which driver and team it takes as champions and what each pick
   scores. It refuses when the final standings are not complete or a driver cannot be matched for
   certain; name them then with `--champion-driver "Name,Other spelling"` and `--champion-team <key>`
   (on the dry run and on `--freeze`).

---

## 3. Data and results

- **Derive, never hard-code.** The calendar, which weekends have a sprint, session times: all
  from the official schedule (Jolpi), never from a list of round numbers. A hard-coded sprint
  list once put five fake sprint weekends on the Races page (10 Oct).
- After building on schedule or results data, audit every round against the source and report
  what was checked.
- **Sources**: Jolpi/Ergast (schedule, results; no sprint-qualifying or practice endpoint; can
  lag; an empty race list is never cached, so a season Jolpi has not published is asked for again),
  OpenF1 (sessions, results, and the calendar and drivers of a season Jolpi has not published: it has
  no round numbers, so the round is the place among the Grand Prix weekends by start date, testing
  and cancelled weekends do not count, and it stops with an error rather than store a calendar with a
  weekend that has no Race session; Jolpi wins whenever it has the season; sessions of the
  Race, Sprint and Qualifying names only; positions can be text like "RT"; `dnf` flag is set for
  drivers with no final-segment time, so do not filter on it; a query with no rows, such as a
  session without data yet, answers HTTP 404 "No results found.", which is "nothing yet" and
  not logged as an error; any other OpenF1 failure is logged as one line, never as the whole
  request object), the F1 live-timing feed.
- **Results cross-check** (`services/resultCheckService.ts`): apply when 2+ sources agree on the
  scored positions and the first retirement; hold and email the admin when they disagree; a
  single source waits (race 2.5 h, sprint 1.5 h) and then applies with a warning; the final run
  keeps what is stored. A manual force from the Pitlane uses priority Jolpi, OpenF1, live feed.
- **Never wipe before validating.** Results are replaced in one transaction
  (`utils/replaceResults.ts`); a failed sync leaves the old rows alone. Sort null-safe.
- **Sprint results live in `sprint_results`, main results in `race_results`.** Any query asking
  "does this race have results?" must look at the right table (a job that
  looked in the wrong table re-synced every past sprint every Monday and emailed an alert, 12 Oct).
- Scheduled jobs stay quiet about old races (alerts only for races from the last 3 days).
- Cron jobs: see the template in section 8. Qualifying: every 10 minutes Fri–Sun, Jolpi then
  OpenF1, one admin email if still missing 3 hours after the session.

- **Circuit data** (`backend/src/data/circuits.ts`, `frontend/public/circuits/<circuitId>.png`, keyed by
  Jolpi's `circuitId`): lap length, laps and race distance come from the 2026 race pages on
  formula1.com; the layouts are drawn by us from OpenF1's GPS positions of one fast qualifying lap, so the
  mail carries no third-party artwork. `tools/circuit-maps/build_circuits.py` makes both and refuses to
  write anything unless every traced lap is within 3 % of the official length and laps times length is
  within 0.2 % of the race distance. A circuit that is missing from the file simply gets a mail without
  the picture and numbers; run the script when one joins the calendar. Miles are computed from the km.
  The layouts are square 400 px tiles (shown at 116 px in the mail). Whenever an email image changes,
  bump `MAP_VERSION` or `CHECKERS_VERSION` in `emailService.ts`: Cloudflare caches them under the URL.

### Weekend flags

- A watcher reads the FIA decision documents on race weekends and emails the **owner only** what
  probably changes predictions. Players are told nothing, and nothing is changed automatically.
  Design: `docs/superpowers/specs/2026-10-31-weekend-flags-design.md`.
- It runs every 10 minutes (`check-fia-documents.sh`, cron) but only works from **6 days before a main
  race until 7 days after it**. The prediction lock does not close it: what is published after the lock
  (time penalties, disqualifications, a grid drop for the next event) changes the results and the next
  race. While two races overlap the window starts where the earlier race's week started, so a paper
  published in between is not lost. Papers published before the window opens are ignored.
- **Check now** in the Pitlane works at any time: outside the window it reads from the start of the
  latest race's window up to now (nothing to read before the first window of the data).
- Source: the first, expanded event block of `fia.com/documents/championships/fia-formula-one-world-championship-14`
  (title, PDF link, CET publication time). PDFs are read with `pdftotext` (`poppler-utils` in the image);
  only URLs on `www.fia.com` are fetched. Every document is stored in `fia_documents` (URL is the key),
  every run in `fia_checks`, so a redeploy forgets nothing.
- Titles decide what is opened (driver changes, revised entry lists, infringements, decisions, summons,
  PU reports). **Flag** = driver change, grid drop (with the places), pit-lane start, disqualification
  or exclusion, or a driver-list difference seen in the live feed at qualifying or race start. **Seen** =
  everything else that was read; listed in the Pitlane, never emailed.
- Fail-safe: a driver change is flagged from its title alone; an infringement or decision that cannot be
  read is retried and flagged after three attempts, with the PDF link. Three failed runs in a row in the
  window send one "watcher is failing" email; a flag mail that fails is retried by the next run.
- A driver change tells the owner whether the stand-in is missing from our drivers table. Acting on a flag
  is manual: the Pitlane card "Drivers not racing", and adding a missing driver row.
- The Pitlane card "Race weekend flags" lists what was seen (flags first) and has "Check now".

---

## 4. Email

- **Sender**: `Kimi | Poule Position <kimi@pouleposition.nl>` (`EMAIL_FROM`). Everything is sent
  from and received at that address. `ADMIN_EMAIL` is `kimi@pouleposition.nl` too; the old Gmail
  address is retired.
- **To**: use `recipient(nickname, email)` so the player's mail app shows the nickname.
- **Signature** on every email to a player: two empty lines, `Kimi.` (with the full stop), one
  empty line, the small logo and `www.pouleposition.nl`. `emailDocument` adds it. Admin-only mails
  pass `{ signature: false }`.
- **Language**: every player email exists in English and Dutch, chosen by `users.language`
  (English if never chosen). Wording lives in `services/emailI18n.ts`; both dictionaries need
  every key. Dutch is informal ("je"), plain and a little humorous where it fits (the late-welcome
  apology is a pit-stop joke).
- **Subjects**: results emails start with `SPOILER ALERT - ` so nobody sees the result in a
  notification. Strip CR/LF from anything player-written that goes into a subject.
- **Escape** everything player-written (`escapeHtml`); nicknames in headers go through
  `recipient()`.
- **Look**: yellow banner via `emailBanner`, alternating `BRAND_BLUE` / `BRAND_NAVY` rows, light
  colour scheme declared (Gmail Android force-dark). Announcement mails carry an unsubscribe link;
  transactional mails (reset, welcome, confirmations, results) do not.
- **Spoilers in result emails** (provisional, final, personal): the results, points and totals are
  hidden by default in every email app. Do not use blur: it only works in Apple Mail, Samsung
  Email and Thunderbird, and would show everything in Gmail, Outlook and Yahoo (Can I email data).
  Wrap spoiler content in `spoilerSection()` and pass `{ spoiler: true }` to `emailDocument()`:
  the real content is hidden with an inline `display: none` (survives apps that strip `<style>`),
  readers see a grey-bar placeholder instead, apps that support `:checked` get a tap-to-reveal
  button, and everyone gets a button to the site. The real content goes last in the HTML after a
  hidden preheader, because inbox previews can read `display: none` text. Check a new result mail
  with the three-case test: full, no reveal rules (Gmail-like), no `<style>` at all; none may show
  a result by default.
- **Caps**: at most 10 sign-ups an hour trigger mail (the form needs no verification, so it could
  otherwise mail strangers in bulk).
- **Sign-up and departure mails are logged** in `email_log` (`services/emailLog.ts`): welcome mail
  to the player, new-member and member-left notices to the admin. Failures are retried
  automatically (5 attempts) and visible in the Pitlane. New mails of this kind use `sendLogged`.
- **Race weekend preview** (Thursdays; `services/racePreviewService.ts`, `scripts/sendRacePreviews.ts`,
  `renderRacePreview` in `emailService.ts`): one mail per weekend to every player who has not unsubscribed
  from announcements, for the next main race that starts within 4 days. **Layout** (chosen by the owner
  from five mockups, "Lights out"): a yellow banner with the race name, a yellow and dark blue checkered
  flag strip under it (`frontend/public/email-checkers.png`, an image so the squares stay square at any
  width; 33 squares, an odd number, so the left end and the right end are the same), then the start of the race as the hero (big time, day, "Dutch time"); under that the player's
  own prediction chips (race, and sprint on sprint weekends) and the button; then the rest of the weekend
  as a plain list, the localised-times note, and the circuit as a square layout thumbnail next to the lap
  length in km and miles, laps and race distance; the signature and unsubscribe link close it. All times are
  **Dutch time** for everyone (the sessions come from the official calendar via
  `services/weekendSchedule.ts`, the same source as the Races page, so a sprint weekend shows Sprint
  Qualifying and Sprint without a special case; start times only, the calendar has no end times). The note
  under the schedule tells players they can reply or use the Pit Wall (if they have access) to ask for
  start times in their own time zone; nothing stores a time zone yet. The signature sits inside the
  padded part of this mail (it calls `emailDocument` with `signature: false`) so it lines up with the text.
  The hourly job (Thursday 08:00-20:00 UTC) only mails players with no row in
  `race_preview_log`, so it is safe to run again and a failed send is retried. **It does nothing until the
  owner switches it on** (Pitlane card "Race weekend preview", stored in `app_settings`, off by default);
  the card also has "Send me a test" (to the owner's own address, recorded nowhere). By hand:
  `node dist/scripts/sendRacePreviews.js --dry-run | --preview <nickname> | --send-now [--only a,b]`.
  The first send of a weekend by hand still needs an explicit yes in the chat (section 1).
- **Deliverability** (mail landing in spam): every mail goes through the one `transporter` made by
  `createMailTransporter` (`services/mailTransport.ts`), which adds a **plain-text part** made from the
  HTML (`services/htmlToText.ts`; anything with an inline `display: none` is left out, so the spoiler
  protection holds in the text part too). A mail with an unsubscribe link also spreads
  `...unsubscribeOptions(url)` into its options: that adds `List-Unsubscribe` and
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, and `POST /api/auth/unsubscribe?token=` accepts
  what a mail app sends (same token and effect as the link). Mail you cannot opt out of gets neither.
  Authentication is fine (verified 2026-11-24 from the headers of a received preview): the app hands the
  mail to Antagonist over authenticated SMTP, Antagonist's outbound filter (`195.211.72.x`, inside the SPF
  range, listed at dnswl.org) signs it with DKIM selector `whs1` (a CNAME in our DNS) and sends it on;
  SPF, DKIM and DMARC all pass. So spam placement is not an authentication problem; see section 9.
- Tokens: unsubscribe and reset tokens carry a `purpose` and are rejected as login sessions.
  Reset tokens last 1 hour and die when the password changes.

---

## 5. Site, brand and language

- **Palette** (flat, nothing else for decoration): yellow `#FFD81A`, blue `#2596C7`, dark blue
  `#005277`, page `#121012`, cards `#191517` / `#1F1A1D`, white text. Functional exceptions only:
  tyre compounds, sector colours on live timing, error red on validation. The earlier pink/teal
  design is gone.
- **Shape**: sharp corners, no gradients, no glow, no shadows for decoration, no emoji as
  markers on the site (emails may use them sparingly).
- **Type**: Bebas Neue (`font-brand`) for banners and page titles, Big Shoulders Display
  (`font-f1`) for headings and names, Saira (`font-sans`) for body text, Michroma
  (`font-f1-badge`) for numbers and badges. A page title is always the `PageTitle` component
  (Bebas Neue, yellow); never a hand-styled `h1`. Nothing is set smaller than 11 px.
- **Icons**: every destination in the menu has its own icon (`components/icons.tsx`): house = Home,
  checkered flag = races, car = Teams, two people = Groups, trophy = Championship, medal = Your
  recap. Two destinations never share an icon.
- **Prediction marks** (Rules page and player page): exact = green, one place off = our yellow with
  black text, miss = dark grey; the real result is dark blue.
- **Patterns to reuse**: yellow number square + blue name bar; alternating blue/dark-blue rows;
  yellow table header (black text); the skewed signature bars; `card-f1`, `btn-f1-primary`,
  `btn-f1-secondary`, `input-f1`. Status chips: yellow = needs attention or pending, white on
  dark blue = done, dimmed = skipped or declined.
- **Two languages, always.** Every visible string goes through `t('…')`; `nl` must contain every
  `en` key (the type checker enforces it). Not translated: the Pitlane, news articles, race
  control messages, driver and race names. Dutch is informal ("je/jij"). Have a native speaker
  read longer Dutch texts; say when that has not happened.
- **Mobile first.** Check 375 px and 320 px. The header is tight (logo, language switch, share,
  login, menu); adding anything there means re-measuring it in Dutch, logged out. Buttons and
  standalone links are at least 40 px tall (the header controls are 40 px tall and 30 to 40 px
  wide; links inside a sentence are exempt). Hold the header to that, measured at 320 px in Dutch
  logged out: the right edge of the login button was 304 px of 320.
- **Menu**: How to Play and FAQ are in the main menu for everyone; Rules, About, Privacy in the
  footer list; the Pitlane for admins only. The menu button is blue with yellow stripes at the far
  left of the header (word MENU on desktop only) and the menu opens from the left.
  **On phones and tablets (below the `xl` breakpoint) that button is the only navigation**: there
  is no tab bar along the bottom of the screen (removed 2026-11-09), and the page links in the
  header exist from `xl` up. A new page therefore goes in the menu (`Navigation.tsx`).
- **Header layout**: menu button, logo, then language / share / login or avatar. On desktop the
  logo is exactly in the middle and the page links are on a second row; on phones the logo is
  centred in the space between the menu button and the right-hand buttons (they are too wide for
  an exact middle at 360 px). Check 320 px in Dutch, logged out, after any change.
- **Share**: the header share button shares the current page if it is public (`/`, `/about`,
  `/tutorial`, `/rules`, `/privacy`), otherwise the home page, always with `?lang=`. It uses the
  path only, never the query string. A new public page is added to `SHAREABLE` in `utils/share.ts`.
- **Public pages** are indexed (sitemap, server-rendered head); everything behind a login is
  `noindex`. Every public page has an English address (`/tutorial`) and a Dutch one (`/nl/tutorial`,
  home is `/nl`) with hreflang links between them, because Google crawls without a language and
  would otherwise only see English. Dutch addresses are always Dutch and keep the site Dutch for
  that visitor; the language switch leaves a `/nl` address when English is chosen; Dutch share
  links use the `/nl` address. A new public page needs both addresses in `sitemap.xml`. `pouleposition.nl` is the one canonical address; `f1.miguelm.nl` only redirects (301)
  until the user removes it.
- **Text for bots that do not run JavaScript** (most AI crawlers; the app is a React single-page app, so
  the HTML shell alone is an empty `<div id="root">`): the server puts the real text of every public page
  inside that div (React replaces it when the app loads), in the page's own language, with its own
  structured data (`WebSite` and `WebApplication` on the home page; `WebPage` and `BreadcrumbList` on the
  others; `FAQPage` where the page has questions and answers), and serves `/llms.txt` (index) and
  `/llms-full.txt` (all the text, English then Dutch). Nothing is written twice: the text is the pages' own
  locale strings, listed in `frontend/src/seo/outline.ts`, turned into `dist/seo-content.json` by the build
  (`frontend/vite.seo.ts`, which **fails the build** on a missing key or a leftover `{placeholder}`) and
  rendered by `backend/src/utils/seoContent.ts`. The `llms.txt` intro lines (free, English and Dutch,
  independent, what is behind a login) are the only wording kept in the backend. Pages behind a login get
  none of this and stay `noindex`. Not cloaking: a visitor sees the same text once the app has loaded.
- **Copy**: write from the player's side ("Your prediction is saved"), say what happens, no
  jargon, no apologies in error messages.

---

## 6. Privacy

- Players' email addresses are never public: not on a public page, not in a newsletter, not in a
  shared link, not in a chat reply unless the user needs it.
- A new player can be mentioned by **nickname**. Their address stays out.
- The Pitlane is admin-only but still shows addresses only where it needs them (the user list).
  The Sign-up Emails log and card keep **no** addresses: the welcome mail looks the address up
  from the account when it is sent, the admin notices carry it only until delivered, and mail
  server errors have addresses masked (`services/emailLog.ts`). New logs, alerts and admin cards
  follow the same rule: nickname yes, address no.
- In the container log a mail line names the player by nickname, and a mail error goes through
  `maskedError()` (`utils/maskAddresses.ts`): the raw error quotes the refused address.
  `services/__tests__/logPrivacy.test.ts` fails on a send function that logs an address; a new
  send function needs a line in it. Errors that quote input are covered too: `query()` masks
  addresses in database errors, and `middleware/errorHandler.ts` never logs an unreadable request
  body (it can hold a password).
- No account enumeration in login, reset or sign-up responses.
- Nicknames are trimmed when someone signs up, as they are on a rename, so `Roelonso ` cannot exist next to `Roelonso`.
- Group member lists, the Pitlane Groups card and the predictions list show nickname and avatar
  only, never an email address; a group's invite code is visible to its owner and nobody else.
- The privacy page already promises deletion of an account and its data; account deletion must
  keep doing that.
- Nightly database copies stay on the Pi in `~/db-backups`, readable by the owner's user only; the
  newest 30 are kept (`scripts/backup-db.sh`, `scripts/systemd/f1-backup.timer`). They hold email
  addresses and password hashes, and a deleted account until its copies age out (the privacy page
  promises deletion from the active database). Never put one in the repository or send one off the Pi
  without the owner's yes.

---

## 7. Replies to the user

Short, concrete, in the user's language. In this order when it applies:
1. What is now true (live, where).
2. How it works, in a few lines, in player terms.
3. What was verified, and how.
4. What was **not** verified or is a guess.
5. The next decision, if one is theirs (one question, not a menu).

If something went wrong: say what, why, and what changed so it does not repeat. If the user was
caught by my mistake, say so plainly and fix the cause, not only the symptom.

---

## 8. Templates

### 8.1 A new email to players
1. Add keys to **both** `en` and `nl` in `backend/src/services/emailI18n.ts` (`thing.subject`,
   `thing.banner`, `thing.intro`, …).
2. Add the sender in `backend/src/services/emailService.ts`:
```ts
export const sendThing = async (email: string, nickname: string, language?: string | null): Promise<void> => {
  const lang = normalizeLang(language);
  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to: recipient(nickname, email),
    subject: et(lang, 'thing.subject', { name: nickname.replace(/[\r\n]+/g, ' ').trim() }).slice(0, 200),
    html: emailDocument(
      `
      ${emailHeader}
      ${emailBanner(et(lang, 'thing.banner'), { bg: BRAND_YELLOW })}
      <p>${et(lang, 'common.hello', { name: escapeHtml(nickname) })}</p>
      <p style="line-height: 1.5;">${et(lang, 'thing.intro')}</p>
    `,
      lang
    ),
  };
  await transporter.sendMail(mailOptions); // throws; the caller records and retries
};
```
3. If it follows sign-up or leaving, send it through `sendLogged` (add a kind to `email_log`).
4. Results mails: subject starts `SPOILER ALERT - ` and the results go in `spoilerSection()` (section 4). Admin-only mails: `{ signature: false }`, to `ADMIN_EMAIL`.
5. Test by sending to a throwaway address the user owns, in both languages, and look at it in a
   mail client. Never send a test to a real player.
6. A mail with an unsubscribe link (announcement kind) adds `...unsubscribeOptions(unsubscribeUrl)` to
   the mail options; a test in `mailTransport.test.ts` pins that for the three that have one.

### 8.2 A new public page
1. `frontend/src/pages/Thing.tsx`, route in `App.tsx`.
2. Strings in `frontend/src/i18n/locales/{en,nl}/thing.ts`, registered in both `index.ts` files;
   `meta.thing.title` and `meta.thing.desc` in both `meta.ts`.
3. Server head: add the path to `PUBLIC_PAGES` in `backend/src/utils/seoMeta.ts`; client head:
   `PUBLIC_PAGES` in `frontend/src/components/PageMeta.tsx`; `frontend/public/sitemap.xml`.
4. Menu or footer entry in `components/Navigation.tsx` (and `Footer.tsx`).
5. Add the path to `SHAREABLE` in `frontend/src/utils/share.ts` and both the English and the `/nl` address to `frontend/public/sitemap.xml` (with the hreflang alternates).
6. Add the page to `SEO_PAGES` in `frontend/src/seo/outline.ts`: its title and description keys, then
   its headings, paragraphs and lists as **keys of the locale files** (not new wording), ending with `NAV`.
   That is what bots without JavaScript read, and what `/llms.txt` lists. A typo in a key does not
   compile; a key with a `{placeholder}` fails `npm run build`.
7. Check at 375 and 320 px, both languages, and that a logged-out visit works. Then
   `curl -A GPTBot https://pouleposition.nl/<page>` shows the text inside `<div id="root">`.
A page behind a login: wrap in `<ProtectedRoute>`, no sitemap, seoMeta or outline entry.

### 8.3 A new database table
Both places, idempotent:
```sql
-- backend/src/database/schema.sql
CREATE TABLE IF NOT EXISTS thing (
  id SERIAL PRIMARY KEY,
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```
```ts
// backend/src/database/migrate.ts — inside runMigration, before "Drop magic_links"
console.log('Checking for thing table...');
await query(`CREATE TABLE IF NOT EXISTS thing (...)`);
console.log('thing ensured.');
```
Deploying runs it. Confirm in the container log: `thing ensured.`

### 8.4 A new scheduled job
1. `backend/src/scripts/thing.ts` (compiled to `dist/scripts/thing.js`); log with a `[CRON]` prefix;
   `process.exit(0)` when done, `process.exit(1)` on error; never throw out of the loop over items.
2. `thing.sh` in the repo root:
```sh
#!/bin/sh
cd /app
echo "[$(date)] Starting thing..."
node dist/scripts/thing.js >> /var/log/cron.log 2>&1
echo "[$(date)] thing completed"
```
3. `COPY thing.sh /app/thing.sh` in the `Dockerfile` (next to the others) and a line in `crontab`
   with a comment saying when and why. Times are UTC (Dutch summer time is UTC+2). Add the job to
   `CRON_JOBS` in `frontend/src/pages/Admin.tsx` too (Pitlane, "System reference"), and change
   `RACE_TIMELINE` / `JOB_DETAILS` / `EMAIL_TYPES` there if the job changes what happens around a race
   or which mail goes out. These lists are typed by hand and had drifted from the scripts.
4. The cron log is wiped on Tuesday and on every redeploy. Alerts and state go to the database.
5. Run the script once by hand on the Pi (`docker exec f1-app node dist/scripts/thing.js`) and
   check it does nothing it should not.

### 8.5 An admin endpoint and Pitlane card
- Controller function in `controllers/adminController.ts` with explicit columns and a `try/catch`
  returning `{ error }`; route in `routes/admin.ts` behind `authenticateAdmin`.
- Card in `frontend/src/pages/Admin.tsx`: `card-f1`, title, one-line explanation, Refresh button,
  alternating blue/dark-blue rows, status chips as in section 5. Blur or leave out personal data.
- Pitlane order: Who's Predicted (opens on the upcoming race) first, User Management second, the working
  cards after them. Reference material (cron jobs, scheduling logic, APIs and sources) lives in the closed
  "System reference" dropdown at the bottom. A new external source gets a row in `DATA_SOURCES` in `Admin.tsx`.

### 8.6 A Pit Wall entry
```json
{ "id": "kebab-case-id", "section": "product", "order": 18, "done": false,
  "title": "Short, in player or owner terms",
  "note": "What it is and why, in two or three sentences. No plan, no code." }
```
When shipped: `done: true` and a note in past tense with the date, what is live and what is not covered.

### 8.7 A commit
```
<What changed, in one line a player or the owner would understand>

<Why, and anything non-obvious: what was wrong, what is now guaranteed.>

Co-Authored-By: <the attribution line the session gives>
```

### 8.8 A newsletter / announcement to all players
- Goes through the admin broadcast (`/api/admin/broadcast`), which already adds the banner,
  signature and unsubscribe link. Send nothing without the user reading the final text first.
- English and Dutch, each player gets their own language.
- Content lives in `backend/src/newsletters/` and is registered by name in `index.ts`; copy that
  names a menu item or a page uses the site's own label in each language (a test checks the menu
  names). Render both languages with `renderNewsletter` into a preview file and let the user read
  them first. Sending is `scripts/sendNewsletter.ts --newsletter <name>`: the name is required (no
  default, so an old newsletter is never re-sent by accident), and without `--send` it only lists
  who would get it.
- Structure: one-line hook, "What's new" as 4–6 short items in player terms (what you can now
  do, not what we built), one short section on anything that needs explaining (for example the
  Pit Wall: what it is, who has access, how to submit an idea), a button to the site, sign-off.
- New players may be welcomed by nickname. Never an email address.

### 8.9 A prediction for Gaston
```
<Race name> — <Sprint | Main race>   (<what real data it is based on: qualifying, practice, form>)
1. <driver>   2. <driver>   …   10. <driver>
First retirement: <driver>            (main race only)
Why: <two or three lines, sources named>
```
On the first weekend of a season, while the champion picks are open, add them on top:
`Champions: <driver> (drivers), <team> (constructors)`.

---

## 9. Open items and known gaps

- **Gaston's agent runs on the Pi since 2026-12-17 and has not played a real race yet.** Watch the
  first sprint he picks (Bahrain, 13 March 2027). His log: `journalctl _SYSTEMD_USER_UNIT=gaston.service`
  (`journalctl --user` finds nothing on this Pi). Tested at install: the model can search and fetch;
  `localhost` is refused and plain `http://` addresses at home are tried as `https://`, so it got no
  content from them (home services with real HTTPS were not tested). In the first rehearsals he answered
  in 4 seconds without searching, so his instructions now require a search for the weather and the
  latest news; the next rehearsal searched twice and took 24 seconds.
- Dutch texts written by Claude (privacy policy, tutorial, FAQ, emails, season recap) have not been
  read by a native speaker.
- `f1.miguelm.nl` redirects to `pouleposition.nl`; the user removes the DNS record and the tunnel
  entry when its traffic is gone.
- Sign-up emails to `moeders` and `SpaceAnanas` before 12 Oct were not logged; later ones are.
- A message to the owner through the Pit Wall needs Pit Wall access, so a player without it has no
  way to report something inside the app (they can still mail kimi@pouleposition.nl). The owner
  decides whether the message form should open to every player.
- **Mail landing in spam for some players: cause not found yet.** SPF, DKIM (`whs1`, signed by Antagonist's
  outbound filter) and DMARC pass, and a preview delivered to the owner's own mailbox scored -2.8 in
  SpamAssassin (spam from 7.5). That mailbox is on the same provider, so it says nothing about Gmail,
  Outlook or iCloud. What is needed is the "Show original" header of a spam-filed copy at the player's
  own provider, plus which providers it concerns. Ideas, none verified: add `rua=mailto:` to the DMARC
  record (Gmail then reports what it did with our mail), mail-tester.com for a content and blocklist
  score, ask players to mark it "not spam". (Written wrongly on 2026-11-20: "no DKIM", because only
  generic selector names were looked up; the real one is `whs1`.)
- Race weekend preview: times are Dutch time for everyone; a player who wants their own time zone has to
  ask (reply or Pit Wall). The Pit Wall needs access, so the mail says "if you have access". Circuit
  facts are formula1.com's; they were not cross-checked against a second source (laps times length
  against the race distance agrees for all 23). Las Vegas, Lusail and Yas Marina were drawn from 2025
  sessions because they have not been raced in 2026; the layouts did not change.
- Group play: a group-only player who loses their last group (leaves, is removed, or the group is
  deleted) is in no poule until they switch the main poule back on in the Profile; the server does
  not do that for them, and `PUT /api/auth/plays-in-main` still accepts "off" for a player with no group.
- **The 2027 calendar (24 rounds, 10 with a sprint, from OpenF1) and 22 provisional drivers (the 2026 grid) were
  loaded in production on 10 December 2026.** The homepage keeps the podium and the countdown until predictions
  open for round 1 (Bahrain, 14 March 2027: Thursday 11 March, 16.00 Dutch time). Still to do: Sync Drivers
  again after the first 2027 practice (moves and rookies are missing until then), and Sync Race Calendar again
  once Jolpi has the season (official circuit names and times). Known limits: circuit and country names are
  OpenF1's short ones until then; session times can still move; the Races page session list still reads the
  calendar from Jolpi (the race weekend preview mail reads it from Jolpi too: without Jolpi's 2027 calendar
  on 11 March the preview job fails and nobody gets it).
  OpenF1 has the 2027 Melbourne weekend one hour late on Friday and Saturday (sprint 02:00 instead of
  01:00 UTC); `openF1Service.correctSessionTimes` puts it right. The row loaded on 10 December keeps the
  wrong time until Sync Race Calendar 2027 has run with that code. The reminder and copy jobs run from
  00:00 UTC on race days for that start (`services/__tests__/crontab.test.ts` guards it).
- Database backups are on the same disk as the database: they cover a mistake or a bad deploy, not a
  dead disk or a lost Pi. Avatar files (`backend/uploads`) are not in them. A failed backup shows in
  the repair skill's health check; nothing mails the owner about it.

---

## 10. Log of decisions

| Date | Decision | Why |
|---|---|---|
| 2026-09-25 | The word PREDICTION means: give Gaston's pick for the next race, no questions | The user got tired of re-asking each race weekend |
| 2026-10-05 | Results are replaced in one transaction, validated first | A forced re-sync wiped Bahrain/Malaysia results |
| 2026-10-05 | Emails go out from "Kimi \| Poule Position" with the Kimi. signature | Personal tone; replies reach the owner |
| 2026-10-06 | Results are cross-checked across Jolpi, OpenF1 and the live feed | One source had been wrong or late |
| 2026-10-08 | First-retirement pick is mandatory for main races | Optional picks made the bonus meaningless |
| 2026-10-10 | Sprint weekends come from the official schedule, never a round list | US GP showed as a sprint; the user was "tired of checking up on you" |
| 2026-10-11 | Qualifying order loads automatically (Jolpi, then OpenF1, every 10 min Fri–Sun) | Saturday's qualifying never reached the prediction page |
| 2026-10-11 | All mail, sent and received, uses kimi@pouleposition.nl; the Gmail admin address is retired | One mailbox for the owner |
| 2026-10-11 | Sign-up and departure mails are logged in the database and retried | A missing notice could not be traced after a redeploy |
| 2026-10-12 | Weekly sync looks in `sprint_results` for sprints; no scheduled alerts for races older than 3 days | It re-synced every sprint each Monday and emailed about Miami |
| 2026-10-12 | `decisions.md` is the rulebook; Claude reads it first | The user wants the rules written down, not remembered |
| 2026-10-25 | The prediction list switches to the real starting grid (penalties applied) once OpenF1's feed shows it, about an hour before the start | In 6 of 17 races the grid differed from qualifying within the top 10 (Singapore: Russell P6 to P19) |
| 2026-10-12 | Season progression is shown as a season replay (slider through the races, yellow number square + blue bars), not a line chart | Twelve lines are unreadable on a phone; the owner picked it from three prototypes |
| 2026-10-12 | Result emails hide the results by default in every app, with tap-to-reveal where the app supports it and a button to the site everywhere | Blur only works in 3 of the common apps and half the players use Gmail; the owner chose "hidden everywhere, tap to reveal where possible" |
| 2026-10-12 | The Sign-up Emails log keeps no player email addresses | A new player can be mentioned by nickname, the address must not be exposed |
| 2026-10-26 | Groups: unique names, a secret invite link the starter shares, starters picked by the owner | The owner wants friends to play among themselves before next season |
| 2026-10-26 | Other players' predictions are visible only once the race has started, in groups and in the main poule | Seeing picks before the lock would let players copy each other |
| 2026-10-26 | A player can play in the main poule, in groups, or both ("also play in the main poule", default yes) | Group-only players must not leak into main lists; existing players stay as they are |
| 2026-10-31 | A driver who is not racing a weekend is hidden from the picker, refused by the prediction endpoints, and predictions that use them are reset with an email to those players | Haas replaced Ocon with Hirakawa mid-weekend; players could still pick the driver who was not racing |
| 2026-10-31 | A weekend watcher reads the FIA decision documents and emails the owner what probably changes predictions (driver changes, grid drops, pit-lane starts) | The Hirakawa swap and Bottas' 50-place drop were found by chance; general news search proved unreliable |
| 2026-11-01 | The starting grid is read from formula1.com's results page as soon as qualifying is over, ahead of the live feed and OpenF1 | The prediction list only switched to the real grid an hour before the start; the page has it (penalties applied) all day and matched Jolpi for all 18 races |
| 2026-11-01 | Pitlane: Who's Predicted first and on the upcoming race, User Management second; cron jobs, scheduling logic and the APIs and sources sit in one closed "System reference" dropdown | The owner wanted the Pitlane cleaned up; the cron list shown there had drifted from the crontab (it missed five jobs and had wrong hours) |
| 2026-11-02 | Weekend flags: the watcher no longer stops at the prediction lock (6 days before a main race until 7 days after it), and Check now works at any time | After the Mexico race 18 papers with penalties came out and the watcher, closed since the lock, never stored them |
| 2026-11-01 | Points are summed per season from predictions, the season is no longer hard-coded, the yearly reset job is gone, and 2026 stays viewable with a season picker | The totals were rebuilt from every prediction ever made (a 1 January reset would have been undone by the first 2027 race) and every cron script looked only at 2026, so 2027 would have run silently on nothing |
| 2026-11-03 | A sync by hand no longer closes a race that is waiting for its final run, and the Pitlane can run a race's final results on any day | After Mexico the owner re-synced by hand on Monday afternoon: the race became `completed`, the final job skipped it, and the post-race penalties (Piastri, Colapinto, Gasly) never reached the points |
| 2026-11-03 | OpenF1's 404 for "no rows" is no longer logged as an error, and sign-up trims the nickname | After the Mexico final run the log showed a full OpenF1 stack trace for a plain "no data yet", and one player had been registered as `JamMasterJ ` with a trailing space |
| 2026-11-03 | Every OpenF1 call logs a failure as one line (and a 404 "no rows" not at all); the calls that hand the error to their caller still throw it | The other OpenF1 calls still printed a full AxiosError dump, and getLatestDrivers printed it twice |
| 2026-11-08 | Players with Pit Wall access can just send the owner a message; the owner marks it handled, with an optional note the player sees | Players had no way to say that something was wrong or to report something, only to suggest ideas |
| 2026-11-09 | The tab bar along the bottom of the screen on phones and tablets is gone; the menu button at the top left is the only navigation there | The owner wanted the bottom row of menu items removed on mobile |
| 2026-11-09 | A driver who does not start (DNS) is not a retirement: confirmed for the Brazilian GP, and the Rules page and FAQ now explain DNF and DNS | Bottas did not start and Stroll was the only retirement; a player had picked Bottas as first retirement and the rules never said what a DNS counts as |
| 2026-11-09 | Newsletters are registered by name and the send script requires `--newsletter <name>`; a "Did you know?" tour of the phone menu is the first new one | The script was hard-wired to the October newsletter, so running it again would have re-sent that one |
| 2026-11-11 | Tapping a player's name opens a player page: their predictions against the results, every pick marked exact / one place off / miss, optionally next to yours; built for a phone first | The owner wanted a better overview of what each player predicted, with scores and correctness, so players can compare |
| 2026-11-19 | A Thursday race weekend preview mail: schedule in Dutch time, your missing predictions, the circuit with layout and lap length in km and miles; it sends nothing until the owner switches it on in the Pitlane | The owner wanted a weekend overview like the one shared in the group chat, in our branding, sent every Thursday before the race |
| 2026-11-19 | The race weekend preview uses the "Lights out" layout (start time as the hero, button right under it, the rest of the weekend as a plain list) with a yellow checkered flag strip under the banner; circuit layouts became square thumbnails | The owner looked at five different layouts and chose the first; asked for racing flag blocks in yellow under the race weekend banner |
| 2026-11-19 | The checkered flag strip has an odd number of squares (33) so its left end and right end are the same | The owner saw the left end start with a gap while the right end finished on a full square, and wanted both ends even with whole square blocks |
| 2026-11-20 | The race weekend preview switch is on: the Thursday job sends by itself from 26 Nov | The owner asked for it to run for the Qatar weekend; Las Vegas had already been sent by hand to all 15 players |
| 2026-11-24 | Every mail gets a plain-text part, and announcement mails get `List-Unsubscribe` one-click headers (the unsubscribe endpoint accepts POST) | Players reported the mails land in spam folders; an HTML-only mail without those headers is one of the things spam filters mark down (not confirmed as the cause; authentication already passed) |
| 2026-11-24 | Public pages carry their real text in the HTML for bots that do not run JavaScript, with structured data per page in its own language, plus `/llms.txt` and `/llms-full.txt`; all of it comes from the pages' own locale strings | AI crawlers only saw an empty page (the app is client-rendered), so the rules and tutorial were invisible to them; the owner asked for better SEO and a clear, simple structure for AI bots |
| 2026-12-07 | The finished season is frozen once; podium, awards and standings on the homepage for logged-in players, a personal recap page with a share image, and one short recap mail | The site was empty after the last race; live totals would have changed with next season's sign-ups |
| 2026-12-08 | A copied prediction never crosses seasons | Round 1 of 2027 would have copied 2026 drivers, who can never score |
| 2026-12-08 | The results audit compares stored results with F1DB as well as Jolpi, from F1DB's own releases; nothing is fetched from tracinginsights.com by a script | The owner asked to use TracingInsights; its statistics are built on F1DB (CC BY 4.0) and its terms forbid automated access. With two outside sources a difference shows who is wrong |
| 2026-12-08 | Repairs from away: Claude Code on the Pi steered from the owner's phone (Remote Control), with `skills/emergency-repair` as the procedure; no Tailscale or other second way in | The owner wants to be able to fix the live site while on holiday; the Pi's address only works at home. The owner chose to skip Tailscale, so if Claude on the Pi stops answering nothing can be done from outside |
| 2026-12-08 | The database is backed up every night at 03:30 on the Pi; the newest 30 copies are kept | The only backup was one made by hand in October; the owner asked for a nightly one |
| 2026-12-10 | A countdown to the next season's first race (Bahrain, 14 March 2027) shows between seasons, read from OpenF1 and never stored | The owner asked for a countdown to next season; the dates are public but Jolpi had no 2027 races, so our own calendar could not supply them |
| 2026-12-10 | Design review: page titles in Bebas Neue through one `PageTitle`; text of at least 11 px; tap targets of 40 px; no emoji markers; Stats cards in the yellow-bar pattern; a prediction screen shows when it locks; every menu destination has its own icon | A review of the whole site on desktop and phones found these as inconsistent with the brand rules in section 5 |
| 2026-12-10 | The Pitlane loads a season's calendar and drivers from OpenF1 when Jolpi has none yet; the drivers are the previous season's grid, marked provisional, until the first session of the season has run; no emoji in the Pitlane (the checkered flag icon replaces the flag) | The owner asked to load the 2027 calendar and drivers from OpenF1. OpenF1 has all 24 rounds but no 2027 entry list, and Jolpi had neither |
| 2026-12-10 | The first weekend of a season is closed to predictions until 3 days before its race; until then the homepage keeps the podium and a countdown, even with the calendar loaded | The owner wanted a celebration of last season's winners and a big countdown, not a prediction screen months ahead; loading the calendar early had flipped the homepage to round 1 |
| 2026-12-17 | Gaston plays by himself: an agent on the Pi makes and submits his pick from 15 minutes before every start, he can win season awards from 2027, and the owner is warned when he is not ready or has no pick | The owner wants a rival who plays by himself and can win, deciding as late as possible with all the data he needs |
| 2026-12-17 | The prediction endpoints refuse a driver named twice and drivers who are not of the race's season | Scoring judges each position on its own, so a hand-made request could score one driver several times; the web form could not produce it |
| 2026-12-17 | Gaston always searches the web for the weather and the latest news before a pick | In the install rehearsals he answered without looking anything up; the owner wants him to use the time before the start |
| 2026-12-24 | Every player picks the drivers' and constructors' champion before the first race (100 and 50 points, paid at the season freeze); built, switched off until the owner turns it on in the Pitlane | The owner wants that to be the first prediction every player makes, and nothing shown before they say so |
