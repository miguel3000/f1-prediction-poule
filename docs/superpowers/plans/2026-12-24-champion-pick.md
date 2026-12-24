# Champion Pick Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every player picks the drivers' and constructors' champion before the first race; picks stay hidden until locked and pay out when the season is frozen.

**Architecture:** A `season_picks` table that stores who was picked (driver name, team id), added as a third part of the season total. One service owns the window and the switch; both prediction endpoints ask it before saving. The existing hand-run season freeze writes the champion points.

**Tech Stack:** Express + TypeScript + Postgres (`node:test`), React + Vite + Tailwind, Python 3 standard library (Gaston).

**Spec:** `docs/superpowers/specs/2026-12-24-champion-pick-design.md`. Read it and `decisions.md` before Task 1.

## Global Constraints

- Points: drivers' champion **100**, constructors' champion **50**, all or nothing.
- Opens 3 days before the round 1 Grand Prix. Closes at the first lock of round 1 (sprint if any, else Grand Prix), `PREDICTION_LOCK_MINUTES` before the start. 2027: Thu 11 March 16.00 and Sat 13 March 13.00 Dutch time.
- The refusal of a race prediction reads exactly `Pick your champions first`.
- Switch off by default and stored with its season. With it off and no picks saved, no player sees anything.
- Nobody, admin included, can read another player's pick before the deadline. No log line, mail or journal line names a pick.
- Every visible string goes through `t('…')` in English and Dutch (Dutch informal, "je"). The Pitlane is English only. Check 375 px and 320 px.
- Site colours and shapes from `decisions.md` section 5: right = the exact-hit green, wrong = the miss grey, no emoji, sharp corners.
- No new kind of mail, no new cron line. Migrations are idempotent and go in both `schema.sql` and `migrate.ts`.
- Repo is **public**: no secrets, addresses or personal details. Never stage `poule-position-brand/` or `LAYOUT HOMEPAGE BANNERS.svg`.
- Work on branch `champion-pick`. Commit per task; **push, merge, deploy and switch on only when the owner says so.**

**Commands used below** (from the repo root):

```bash
sh scripts/test-db.sh start                    # throwaway Postgres on 5433
(cd backend && npm test)                       # build + all backend tests
(cd backend && npx tsc && DATABASE_URL=postgresql://f1user:f1password@localhost:5433/f1_test JWT_SECRET=test-secret ADMIN_EMAIL=admin@example.invalid FRONTEND_URL=http://localhost node --test --test-concurrency=1 dist/PATH.test.js)   # one file
(cd frontend && npm run build)                 # typecheck + build; missing Dutch keys fail here
python3 -m unittest discover -s scripts/gaston -v
```

(`npm run lint` has no config in this repo; it is not a gate.)

## Review Focus

1. The two sources spell the champion differently (stored "Kimi ANTONELLI", final standings "Andrea Kimi Antonelli"), or two drivers share a surname: the right pick scores, and an unsure match refuses the freeze. (Task 5)
2. The final standings have not been updated after the last race: the freeze refuses and writes nothing. (Task 5)
3. The switch goes on after a player already saved the round 1 sprint: that prediction stays, only the next save asks for champions. (Task 3)
4. A player who only picked champions and never predicted a race: recap and recap mail show no blank, "null" or "NaN". (Task 5)
5. A driver sent without accents or capitals, or present on two rows of one season: one option, stored as the table spells it. (Task 2)

---

### Task 1: Table, team list, window and switch

**Files:**
- Create: `backend/src/utils/driverName.ts`, `backend/src/data/championTeams.ts`, `backend/src/services/championWindow.ts`, `backend/src/testing/championSeason.ts`
- Modify: `backend/src/database/schema.sql`, `backend/src/database/migrate.ts` (before "Drop magic_links"), `backend/src/services/driverRoster.ts` (import `nameKey` instead of its own)
- Test: `backend/src/services/__tests__/championWindow.test.ts`

**Interfaces:**
- Consumes: `openingMoment(date)` (`services/predictionWindow.ts`), `predictionLockTime(date)` (`utils/predictionLock.ts`).
- Produces:
  - `nameKey(name: string): string` (same body as today's in `driverRoster.ts`)
  - `interface ChampionTeam { key: string; name: string }`, `teamsFor(season: number): ChampionTeam[]` (empty when no list)
  - `CHAMPION_POINTS = { driver: 100, team: 50 } as const`
  - `championWindow(season): Promise<{ opensAt: Date; closesAt: Date } | null>` (null until round 1's Grand Prix is in `races`)
  - `switchedOnSeason(): Promise<number | null>`, `setChampionSwitch(season: number | null): Promise<void>` (`app_settings` key `champion_pick_season`)
  - `isPickingOpen(season, now = new Date()): Promise<boolean>`, `picksRevealed(season, now = new Date()): Promise<boolean>`
  - test helpers: `seedChampionSeason(hoursToSprint: number): Promise<{ sprintId: number; mainId: number; drivers: number[] }>`, `addPick(userId, driver = 'Lando NORRIS', team = 'mclaren', season = 2027): Promise<void>`

Table (both files):

```sql
CREATE TABLE IF NOT EXISTS season_picks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season INTEGER NOT NULL,
  driver_name VARCHAR(255) NOT NULL,
  team_key VARCHAR(50) NOT NULL,
  driver_points INTEGER NOT NULL DEFAULT 0,
  team_points INTEGER NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, season)
);
```

2027 teams, keys checked against Jolpi's 2026 constructors on 24 December 2026 (Jolpi has no 2027 list yet): `alpine` Alpine, `aston_martin` Aston Martin, `audi` Audi, `cadillac` Cadillac, `ferrari` Ferrari, `haas` Haas, `mclaren` McLaren, `mercedes` Mercedes, `rb` Racing Bulls, `red_bull` Red Bull, `williams` Williams.

`seedChampionSeason` inserts round 1 of 2027 (sprint at `NOW() + hoursToSprint h`, Grand Prix 24 h later, status `upcoming`) and 12 drivers of 2027: `Lando NORRIS` (NOR, 1), `Kimi ANTONELLI` (ANT, 12), `Max VERSTAPPEN` (VER, 3), then `Driver 4`…`Driver 12`.

- [ ] **Step 1: Write the failing test**

```ts
test('the window runs from 3 days before the first Grand Prix to the first lock', async () => {
  await resetTestDatabase();
  // Date parameters round-trip exactly through the TIMESTAMP column; ISO strings do not on every machine
  await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status) VALUES
     (2027, 1, 'Bahrain Sprint', 'c', 'Bahrain', $1, 'sprint', 'upcoming'),
     (2027, 1, 'Bahrain Grand Prix', 'c', 'Bahrain', $2, 'main', 'upcoming')`,
    [new Date('2027-03-13T12:00:00Z'), new Date('2027-03-14T15:00:00Z')]
  );
  const w = (await championWindow(2027))!;
  assert.equal(w.opensAt.toISOString(), '2027-03-11T15:00:00.000Z');
  assert.equal(w.closesAt.toISOString(), '2027-03-13T11:59:00.000Z');
  assert.equal(await championWindow(2028), null);
});

test('picking is open only inside the window of the switched-on season', async () => {
  await resetTestDatabase();
  await seedChampionSeason(24);
  assert.equal(await isPickingOpen(2027), false); // off by default
  await setChampionSwitch(2027);
  assert.equal(await isPickingOpen(2027), true);
  assert.equal(await isPickingOpen(2028), false);
  assert.equal(await picksRevealed(2027), false);
  await setChampionSwitch(null);
  assert.equal(await switchedOnSeason(), null);
});

test('before the opening and after the first lock it is closed', async () => {
  for (const [hours, revealed] of [[100, false], [-1, true]] as const) {
    await resetTestDatabase();
    await seedChampionSeason(hours);
    await setChampionSwitch(2027);
    assert.equal(await isPickingOpen(2027), false);
    assert.equal(await picksRevealed(2027), revealed);
  }
});

test('only a season with a written list has teams', () => {
  assert.equal(teamsFor(2027).length, 11);
  assert.ok(teamsFor(2027).some((t) => t.key === 'red_bull' && t.name === 'Red Bull'));
  assert.deepEqual(teamsFor(2026), []);
});
```

- [ ] **Step 2: Run** `dist/services/__tests__/championWindow.test.js`. Expected: compile FAIL, modules missing.
- [ ] **Step 3: Implement** the table, the files and the signatures above.
- [ ] **Step 4: Run** `(cd backend && npm test)`. Expected: all pass, including the existing driver roster tests.
- [ ] **Step 5: Commit** `add champion pick table, team list, window and switch`

### Task 2: Saving and reading picks

**Files:**
- Create: `backend/src/services/championService.ts`, `backend/src/controllers/championController.ts`, `backend/src/routes/champion.ts`
- Modify: `backend/src/server.ts` (`app.use('/api/champion', championRoutes)` with the other routes)
- Test: `backend/src/controllers/__tests__/champion.test.ts`

**Interfaces:**
- Consumes: Task 1; `resolvePoule(viewerId, poule)` (`services/pouleScope.ts`); `sendGroupError` (`controllers/groupController.ts`).
- Produces:
  - `class ChampionError extends Error { constructor(message: string, readonly status: 400 | 404 = 400) }`
  - `interface ChampionPick { driver: string; team: string; teamName: string; driverOnGrid: boolean; driverPoints: number; teamPoints: number }`
  - `interface PoulePick { userId: number; nickname: string; avatarUrl: string | null; driver: string; teamName: string; driverPoints: number; teamPoints: number }`
  - `getDriverOptions(season): Promise<string[]>` (one per `nameKey`, sorted)
  - `getPick(userId, season): Promise<ChampionPick | null>`
  - `savePick(userId, season, driver, team, now?): Promise<ChampionPick>` (stores the table's spelling)
  - `missingPick(userId, season, now?): Promise<boolean>` (open and no row)
  - `seasonForRead(season?: number): Promise<number | null>`: the asked season, else the switched-on one, else the newest with picks; null when it is neither switched on nor has picks
  - HTTP, all under `/api/champion`:

| Route | Auth | Answer |
|---|---|---|
| `GET /status` | none | `{ season: number \| null }` |
| `GET /?season=` | yes | `{ season, open, opensAt, closesAt, pick, drivers, teams, points, scored }`; 404 `No champion picks` |
| `PUT /` `{ driver, team }` | yes | the `ChampionPick`; 400 `Champion picks are closed`, `Choose a driver of this season`, `Choose a team of this season` |
| `GET /poule?poule=&season=` | yes | `{ revealed, scored, picks: PoulePick[] }`; before the deadline `revealed: false, picks: []`; 404 as above |

`PUT` takes no season: it is always the switched-on one. `scored` is true when `season_snapshots` has the season.

- [ ] **Step 1: Write the failing tests.** Same server set-up as `seasonOpeningWindow.test.ts` (router on port 0, JWT), helpers `get(path, userId?)` and `put(body, userId?)` returning `{ status, body }`; `beforeEach`: reset, `seedChampionSeason(24)`, users `me` and `other`.

```ts
test('switched off with no picks, the feature does not exist', async () => {
  assert.equal((await get('/api/champion')).status, 404);
  assert.deepEqual((await get('/api/champion/status')).body, { season: null });
  assert.equal((await put({ driver: 'Lando NORRIS', team: 'mclaren' })).body.error, 'Champion picks are closed');
});

test('a pick is stored as the driver table spells it, and only from this season', async () => {
  await setChampionSwitch(2027);
  const info = (await get('/api/champion')).body;
  assert.equal(info.open, true);
  assert.equal(info.pick, null);
  assert.equal(info.teams.length, 11);
  assert.equal((await put({ driver: 'kimi antonelli', team: 'mercedes' })).body.driver, 'Kimi ANTONELLI');
  assert.equal((await put({ driver: 'Nobody', team: 'mercedes' })).body.error, 'Choose a driver of this season');
  assert.equal((await put({ driver: 'Lando NORRIS', team: 'brawn' })).body.error, 'Choose a team of this season');
});

test('a driver on two rows is offered once', async () => {
  await setChampionSwitch(2027);
  await query(`INSERT INTO drivers (driver_number, name, name_acronym, team, season) VALUES (40, 'Lando NORRIS', 'NOR', 'T', 2027)`);
  assert.equal((await get('/api/champion')).body.drivers.filter((d: string) => d === 'Lando NORRIS').length, 1);
});

test('nobody sees another pick before the deadline; afterwards the poule does', async () => {
  await setChampionSwitch(2027);
  await addPick(other.id, 'Kimi ANTONELLI', 'mercedes');
  const before = (await get('/api/champion/poule')).body;
  assert.deepEqual([before.revealed, before.picks], [false, []]);
  assert.doesNotMatch(JSON.stringify((await get('/api/champion')).body.pick), /ANTONELLI/);
  await query(`UPDATE races SET race_date = NOW() - interval '1 hour' WHERE race_type = 'sprint'`);
  const after = (await get('/api/champion/poule')).body;
  assert.deepEqual(after.picks.map((p: any) => [p.userId, p.driver, p.teamName]), [[other.id, 'Kimi ANTONELLI', 'Mercedes']]);
});
```

Also: `a group list holds only its members` (a third user outside the group with a pick is absent from `?poule=<group id>`); `switched off after a pick, it stays readable and cannot change`; `deleting the account deletes the pick`; and:

```ts
test('a driver sync can neither delete nor move a pick', async () => {
  await addPick(me.id, 'Kimi ANTONELLI', 'mercedes');
  // a full grid without him, in which a newcomer takes number 12
  const grid = Array.from({ length: 20 }, (_, i) => ({ number: i + 2, name: `New ${i + 2}`, nameAcronym: 'NEW', team: 'T', nationality: null, imageUrl: null }));
  await saveRoster(2027, grid);
  const pick = (await getPick(me.id, 2027))!;
  assert.deepEqual([pick.driver, pick.driverOnGrid], ['Kimi ANTONELLI', false]);
  // back on the list under another number: the same pick is valid again
  await saveRoster(2027, [...grid, { number: 30, name: 'Kimi ANTONELLI', nameAcronym: 'ANT', team: 'T', nationality: null, imageUrl: null }]);
  assert.equal((await getPick(me.id, 2027))!.driverOnGrid, true);
});
```

- [ ] **Step 2: Run** `dist/controllers/__tests__/champion.test.js`. Expected: compile FAIL, modules missing.
- [ ] **Step 3: Implement** service, controller, routes. `savePick` upserts on `(user_id, season)`. `driverOnGrid` compares `nameKey` with `getDriverOptions`.
- [ ] **Step 4: Run** the file again. Expected: PASS.
- [ ] **Step 5: Commit** `add champion pick endpoints`

### Task 3: No race prediction without champions

**Files:**
- Modify: `backend/src/controllers/predictionController.ts`, `backend/src/controllers/sprintPredictionController.ts` (directly after the `predictionsAreOpen` check)
- Modify: `backend/src/services/championService.ts`
- Test: `backend/src/controllers/__tests__/championGate.test.ts`

**Interfaces:**
- Consumes: `missingPick(userId, season)`.
- Produces: `CHAMPION_REQUIRED_ERROR = 'Pick your champions first'`; both endpoints answer 400 with it when `missingPick(userId, race.season)`.

- [ ] **Step 1: Write the failing tests** (set-up as `seasonOpeningWindow.test.ts`; local `seed(hours)` resets the database, calls `seedChampionSeason(hours)`, creates `user` and returns the ids; `mainPick`/`sprintPick` use its `drivers`):

```ts
test('while the window is open both endpoints ask for champions first', async () => {
  const { sprintId, mainId } = await seed(24);
  await setChampionSwitch(2027);
  for (const res of [await post('/api/sprint-predictions', sprintPick(sprintId)), await post('/api/predictions', mainPick(mainId))]) {
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as any).error, 'Pick your champions first');
  }
  await addPick(user.id);
  assert.equal((await post('/api/sprint-predictions', sprintPick(sprintId))).status, 200);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
});

test('switched off, or for another season, nothing is asked', async () => {
  const { mainId } = await seed(24);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
  await setChampionSwitch(2028);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
});

test('a late player is never blocked', async () => {
  const { mainId } = await seed(-1); // sprint locked, Grand Prix tomorrow
  await setChampionSwitch(2027);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
});

test('switching on mid-window keeps a saved sprint and asks at the next save', async () => {
  const { sprintId } = await seed(24);
  assert.equal((await post('/api/sprint-predictions', sprintPick(sprintId))).status, 200);
  await setChampionSwitch(2027);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM sprint_predictions')).rows[0].n, 1);
  assert.equal((await post('/api/sprint-predictions', sprintPick(sprintId))).status, 400);
});
```

- [ ] **Step 2: Run** `dist/controllers/__tests__/championGate.test.js`. Expected: FAIL, 200 where 400 is expected.
- [ ] **Step 3: Implement** the check in both controllers.
- [ ] **Step 4: Run** `(cd backend && npm test)`. Expected: all pass.
- [ ] **Step 5: Commit** `require champion picks on the opening weekend`

### Task 4: Totals, average, season replay data

**Files:**
- Modify: `backend/src/services/seasonPoints.ts`, `backend/src/controllers/leaderboardController.ts`
- Test: `backend/src/controllers/__tests__/championTotals.test.ts`

**Interfaces:**
- Consumes: `season_picks`.
- Produces:
  - `seasonPointsCte` / `getSeasonTotals` include `driver_points + team_points` (a third `UNION ALL`)
  - `getRaceTotals(userIds: number[], season: number): Promise<Map<number, number>>` (races only)
  - `GET /api/leaderboard/season-history`: when any listed player has champion points, one extra last entry in `races`, `{ id: 0, name: 'Champions', country: '', race_type: 'champions', round: <last round>, date: <last race date> }`, and the matching number in every `points_per_race`

- [ ] **Step 1: Write the failing test.** `seedChampionSeason(-200)`, both races `completed`, one user with `addPrediction(user.id, mainId, drivers.slice(0, 10), 40)` and `addPick(user.id)`.

```ts
test('champion points count once in the total and not in the average', async () => {
  assert.equal(await getSeasonTotal(user.id, 2027), 40);
  let history = (await get('/api/leaderboard/season-history?season=2027')).body;
  assert.ok(!history.races.some((r: any) => r.race_type === 'champions'));

  await query('UPDATE season_picks SET driver_points = 100, team_points = 50');
  assert.equal(await getSeasonTotal(user.id, 2027), 190);
  assert.equal((await getRaceTotals([user.id], 2027)).get(user.id), 40);
  assert.equal(Number((await get('/api/leaderboard?season=2027')).body[0].total_points), 190);
  const stats = (await get('/api/leaderboard/player-stats?season=2027')).body[0];
  assert.deepEqual([stats.total_points, stats.avg_points_per_race], [190, 40]);
  history = (await get('/api/leaderboard/season-history?season=2027')).body;
  assert.equal(history.races.at(-1).race_type, 'champions');
  assert.equal(history.users[0].points_per_race.at(-1), 150);
});
```

- [ ] **Step 2: Run** `dist/controllers/__tests__/championTotals.test.js`. Expected: FAIL, total 40 instead of 190.
- [ ] **Step 3: Implement.** `getPlayerStats` divides `getRaceTotals`, not the season total.
- [ ] **Step 4: Run** `(cd backend && npm test)`. Expected: all pass.
- [ ] **Step 5: Commit** `count champion points in season totals`

### Task 5: Scoring at the season freeze

**Files:**
- Create: `backend/src/services/championScoring.ts`
- Modify: `backend/src/services/jolpiService.ts`, `backend/src/services/seasonRecapService.ts`, `backend/src/scripts/seasonRecap.ts`, `backend/src/utils/seasonRecapArgs.ts`
- Test: `backend/src/services/__tests__/championScoring.test.ts`, and the existing test of `seasonRecapArgs`

**Interfaces:**
- Consumes: `ChampionError`, `teamsFor`, `nameKey`, `picksRevealed`, `CHAMPION_POINTS`, `getRaceTotals`.
- Produces:
  - `getFinalStandings(season): Promise<{ driverRound: number; teamRound: number; driver: JolpiDriver | null; teamId: string | null }>` (never cached)
  - `interface ChampionOverrides { driver?: string[]; team?: string }`, `interface Champions { driverNames: string[]; teamKey: string }`, `type ChampionScores = Map<number, { driver: number; team: number }>`
  - `matchChampionDriver(champion: { givenName: string; familyName: string; code?: string }, grid: Array<{ name: string; name_acronym: string | null }>): string | null`
  - `findChampions(season, overrides = {}, standings = getFinalStandings): Promise<Champions>`
  - `scoreChampions(season, champions): Promise<ChampionScores>` (every pick of the season, zeros included)
  - `championReport(season, overrides = {}, standings = getFinalStandings): Promise<{ lines: string[]; scores?: ChampionScores }>` (what the dry run prints)
  - `computeSeason(season, scores?: ChampionScores)`: totals are races + `scores`, or the stored points without it
  - `freezeSeason(season, { replace?, champion?: ChampionOverrides, standings? })`
  - `RecapStats.champion?: { driver: string; team: string; driverPoints: number; teamPoints: number }`; `RecapStats.climb` entries gain `champions?: true`
  - `RecapCommand` `dry-run` and `freeze` gain `champion?: ChampionOverrides` from `--champion-driver "A,B"` and `--champion-team key`

The name match (the two sources spell names differently):

```ts
export const matchChampionDriver = (champion, grid) => {
  const family = nameKey(champion.familyName);
  let found = grid.filter((d) => nameKey(d.name) === family || nameKey(d.name).endsWith(` ${family}`));
  if (found.length > 1) found = found.filter((d) => d.name_acronym === champion.code);
  const names = new Set(found.map((d) => d.name));
  return names.size === 1 ? [...names][0] : null;
};
```

Rules for `findChampions` and the freeze:
- Both overrides given: no call to Jolpi. One given: it replaces that half.
- `driverRound` and `teamRound` must reach the season's last Grand Prix round, else `ChampionError` `Jolpi's standings stop at round N of M. Try again later, or name the champions with --champion-driver and --champion-team`.
- No single driver match, or a team id not in `teamsFor(season)`: `ChampionError` naming the flag to use.
- A season without picks calls nothing and freezes as before.
- Freeze resets and writes `driver_points`/`team_points` **in the same transaction** as the snapshot.
- A player with only a pick is a participant once `picksRevealed(season)`.
- `climbs` gets one last step (`race_name: 'Champions'`, `champions: true`) for every listed player when any score is above 0.
- Dry run prints `championReport`: both champions, what they match, each picked driver and team with its number of players (marking drivers not on the grid); then the standings with champion points. A `ChampionError` becomes a line and the dry run continues without champion points. Nothing is stored.
- **Before `picksRevealed(season)` the report names no pick and returns no scores**: the owner runs it and plays too.

- [ ] **Step 1: Write the failing tests**

```ts
const GRID = [
  { name: 'Kimi ANTONELLI', name_acronym: 'ANT' }, { name: 'Lando NORRIS', name_acronym: 'NOR' },
  { name: 'Mick SCHUMACHER', name_acronym: 'MSC' }, { name: 'Ralf SCHUMACHER', name_acronym: 'RSC' },
];
test('the champion is found however the source spells the name', () => {
  assert.equal(matchChampionDriver({ givenName: 'Andrea Kimi', familyName: 'Antonelli', code: 'ANT' }, GRID), 'Kimi ANTONELLI');
  assert.equal(matchChampionDriver({ givenName: 'Ralf', familyName: 'Schumacher', code: 'RSC' }, GRID), 'Ralf SCHUMACHER');
  assert.equal(matchChampionDriver({ givenName: 'X', familyName: 'Schumacher' }, GRID), null);
  assert.equal(matchChampionDriver({ givenName: 'Max', familyName: 'Verstappen', code: 'VER' }, GRID), null);
});
```

Freeze tests share `finishedSeason()`: `seedChampionSeason(-200)`, both races `completed` with one row in `race_results` / `sprint_results`; players `a` (ANTONELLI, mercedes, main prediction 40), `b` (NORRIS, mercedes, main prediction 30), `onlyPick` (ANTONELLI, mclaren, no prediction). Stub:

```ts
const standings = (round = 1) => async () => ({
  driverRound: round, teamRound: round, teamId: 'mercedes',
  driver: { driverId: 'antonelli', permanentNumber: '12', code: 'ANT', givenName: 'Andrea Kimi', familyName: 'Antonelli', nationality: 'Italian' },
});
const points = async (id: number) => getSeasonTotal(id, 2027);

test('the freeze pays both champions once', async () => {
  const snap = await freezeSeason(2027, { standings: standings() });
  assert.deepEqual([await points(a.id), await points(b.id), await points(onlyPick.id)], [190, 80, 100]);
  const only = snap.players.find((p) => p.userId === onlyPick.id)!;
  assert.deepEqual([only.points, only.stats.predictions, only.stats.average], [100, { main: 0, sprint: 0 }, null]);
  assert.equal(snap.players.find((p) => p.userId === a.id)!.stats.climb.at(-1)!.champions, true);
});

test('a second freeze replaces the champion points', async () => {
  await freezeSeason(2027, { standings: standings() });
  await freezeSeason(2027, { replace: true, champion: { driver: ['Lando NORRIS'], team: 'mclaren' } });
  assert.deepEqual([await points(a.id), await points(b.id), await points(onlyPick.id)], [40, 130, 50]);
});

test('standings that are a round behind refuse the freeze and write nothing', async () => {
  await assert.rejects(freezeSeason(2027, { standings: standings(0) }), /stop at round 0 of 1/);
  assert.equal(await points(a.id), 40);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM season_snapshots')).rows[0].n, 0);
});

test('a dry run stores nothing', async () => {
  const scores = await scoreChampions(2027, await findChampions(2027, {}, standings()));
  const snap = await computeSeason(2027, scores);
  assert.equal(snap.players.find((p) => p.userId === a.id)!.points, 190);
  assert.equal(await points(a.id), 40);
});

test('before the deadline the dry run names no pick', async () => {
  await resetTestDatabase();
  await seedChampionSeason(24);
  await addPick((await createTestUser()).id, 'Kimi ANTONELLI', 'mercedes');
  const report = await championReport(2027, {}, standings());
  assert.equal(report.scores, undefined);
  assert.doesNotMatch(report.lines.join('\n'), /ANTONELLI|mercedes/i);
});

test('a season without picks freezes without asking Jolpi', async () => {
  await query('DELETE FROM season_picks');
  await freezeSeason(2027, { standings: async () => { throw new Error('asked'); } });
});
```

Plus `the recap mail of a pick-only player has no blanks`: with the fake transporter of `mailTransport.test.ts`, freeze, `sendSeasonRecapTest(2027, { as: <onlyPick nickname>, language })` for `en` and `nl`, `assert.doesNotMatch(html, /\bnull\b|NaN|undefined/)`.

Args:

```ts
assert.deepEqual(
  parseRecapArgs(['--season', '2027', '--freeze', '--champion-driver', 'A, B', '--champion-team', 'mercedes']),
  { season: 2027, action: 'freeze', replace: false, champion: { driver: ['A', 'B'], team: 'mercedes' } }
);
assert.throws(() => parseRecapArgs(['--season', '2027', '--send', '--champion-team', 'mercedes']), /champion/);
```

- [ ] **Step 2: Run** `dist/services/__tests__/championScoring.test.js`. Expected: compile FAIL, module missing.
- [ ] **Step 3: Implement** the interfaces and rules above. Keep the existing refusals of `freezeSeason` before any Jolpi call.
- [ ] **Step 4: Run** `(cd backend && npm test)`. Expected: all pass, existing recap tests unchanged.
- [ ] **Step 5: Commit** `score champion picks at the season freeze`

### Task 6: The two mails

**Files:**
- Modify: `backend/src/services/racePreviewService.ts`, `backend/src/services/emailService.ts`, `backend/src/services/emailI18n.ts`, `backend/src/services/reminderService.ts`, `backend/src/scripts/sendMissedPredictionReminders.ts`
- Test: `backend/src/services/__tests__/championMail.test.ts`

**Interfaces:**
- Consumes: `isPickingOpen`, `addPick`.
- Produces:
  - `PreviewWeekend.championOpen: boolean` (round 1 and picking open), `PreviewRecipient.championSaved: boolean`
  - `RacePreviewData.predictions` kind `'champion' | 'sprint' | 'race'`, champion first
  - `usersMissingChampion(season): Promise<Set<number>>` (empty when not open)
  - `sendMissedPredictionReminder(email, nickname, raceName, isSprint, willCopy, language, needsChampion = false)`

| Key | en | nl |
|---|---|---|
| `racePreview.championSaved` | Champions picked | Kampioenen gekozen |
| `racePreview.championTodo` | Champions not picked yet | Kampioenen nog niet gekozen |
| `missed.champion` | Pick your champions first: without them you cannot save this prediction. | Kies eerst je kampioenen: zonder die keuze kun je deze voorspelling niet opslaan. |

- [ ] **Step 1: Write the failing tests** (fake transporter as in `mailTransport.test.ts`):

```ts
test('the round 1 preview lists the champions while they are open', async () => {
  await seedChampionSeason(24);
  await setChampionSwitch(2027);
  const weekend = (await findPreviewWeekend({ now: () => new Date(), getCalendar }))!;
  assert.equal(weekend.championOpen, true);
  const who = (await listRecipients(weekend, { userId: user.id }))[0];
  assert.deepEqual(previewDataFor(weekend, who).predictions[0], { kind: 'champion', saved: false });
  assert.match(renderRacePreview(previewDataFor(weekend, who), 'x', 'nl').html, /Kampioenen nog niet gekozen/);
});

test('the reminder asks only players without a pick', async () => {
  await seedChampionSeason(1);
  await setChampionSwitch(2027);
  await addPick(picked.id);
  const missing = await usersMissingChampion(2027);
  assert.deepEqual([missing.has(user.id), missing.has(picked.id)], [true, false]);
  await sendMissedPredictionReminder('a@example.invalid', 'x', 'Bahrain', true, false, 'en', true);
  assert.match(lastMail.html, /Pick your champions first/);
});

test('switched off, neither mail mentions champions', async () => { /* championOpen false, set empty */ });
```

`getCalendar` returns one `JolpiRace` for round 1 (`Circuit.circuitId: 'bahrain'`).

- [ ] **Step 2: Run** `dist/services/__tests__/championMail.test.js`. Expected: compile FAIL.
- [ ] **Step 3: Implement.** The preview chip key already follows `racePreview.${kind}${Saved|Todo}`.
- [ ] **Step 4: Run** `(cd backend && npm test)`. Expected: all pass, `logPrivacy.test.ts` included.
- [ ] **Step 5: Commit** `mention the champion pick in preview and reminder`

### Task 7: Gaston picks, and the owner is warned

**Files:**
- Modify: `scripts/gaston/gaston.py`, `scripts/gaston/brain.py`, `scripts/gaston/site_client.py`, `backend/src/services/aiPlayerAlerts.ts`
- Test: `scripts/gaston/test_gaston.py`, `backend/src/services/__tests__/aiChampionAlert.test.ts`

**Interfaces:**
- Consumes: `GET /api/champion` (`open`, `pick.driverOnGrid`, `drivers`, `teams`), `PUT /api/champion`, `championWindow`, `switchedOnSeason`, `getPick`, `aiPlayerId`.
- Produces:
  - `Site.put(path, body)`
  - `brain.CHAMPION_SCHEMA` (`driver: string`, `team: string`, both required), `brain.champion_prompt(info: dict, minutes: int, complaint=None) -> str`, `brain.check_champion(answer, drivers: list, team_keys: list) -> str | None` (reason names no driver)
  - `gaston.CHAMPION_SECONDS = 180`, `gaston._champion(now, site, brain, cfg, state, race) -> str | None`
  - alert subject `Gaston has no champion pick`, once per season (`app_settings` key `ai_champion_alert`, value the season)

Behaviour: `_champion` acts only for `race['round'] == 1`, treats a 404 as nothing to do, and picks when `open` and the pick is missing or `driverOnGrid` is false. In the ready window it runs on the tick after `_report_ready` has nothing left to do (logging in itself there), and records success per season in `State` so later ticks make no calls. In `_pick` it runs right after login, before the race pick. The prompt tells him to search the news first, as for races. The alert fires from 60 minutes before `closesAt` until `closesAt`; its text also says PREDICTION covers the champions.

- [ ] **Step 1: Write the failing Python tests.** `FakeSite` gains `champion=None` (served at `/api/champion`) and `put()` recording into `self.puts`.

```python
def champion_info(open=True, pick=None):
    return {'season': 2027, 'open': open, 'pick': pick, 'drivers': ['Lando NORRIS', 'Kimi ANTONELLI'],
            'teams': [{'key': 'mclaren', 'name': 'McLaren'}, {'key': 'mercedes', 'name': 'Mercedes'}]}

CHAMPIONS = {'driver': 'Kimi ANTONELLI', 'team': 'mercedes'}

def test_champions_are_picked_the_tick_after_reporting_ready(self):
    site, brain = FakeSite([race(100, 'sprint')], champion=champion_info()), FakeBrain(CHAMPIONS)
    self.assertEqual(self.tick(site, brain), 'race 7: ready')
    self.assertEqual(self.tick(site, brain, 1), 'race 7: champions submitted')
    self.assertEqual(site.puts, [('/api/champion', CHAMPIONS)])
    self.assertIsNone(self.tick(site, brain, 2))

def test_a_missing_champion_pick_is_made_before_the_sprint_pick(self):
    site = FakeSite([race(10, 'sprint')], champion=champion_info())
    brain = FakeBrain(CHAMPIONS, SPRINT_ANSWER)
    self.assertIn('submitted', self.tick(site, brain))
    self.assertEqual((len(site.puts), len(site.posts)), (1, 1))

def test_a_failed_champion_pick_is_tried_again(self):
    site, brain = FakeSite([race(10, 'sprint')], champion=champion_info()), FakeBrain(BrainError('no'), CHAMPIONS, SPRINT_ANSWER)
    self.assertIn('failed', self.tick(site, brain))
    self.tick(site, brain, 4)
    self.assertEqual(len(site.puts), 1)

def test_a_driver_outside_the_list_is_never_sent(self):
    bad = {'driver': 'Ayrton SENNA', 'team': 'mclaren'}
    site, brain = FakeSite([race(10, 'sprint')], champion=champion_info()), FakeBrain(bad, bad)
    line = self.tick(site, brain)
    self.assertEqual(site.puts, [])
    self.assertNotIn('SENNA', line)
```

- [ ] **Step 2: Run** the Gaston tests. Expected: new tests FAIL.
- [ ] **Step 3: Implement** the Python side. A refused or bad answer is asked once more with the complaint, like a race pick.
- [ ] **Step 4: Run** the Gaston tests. Expected: all pass.
- [ ] **Step 5: Write the failing alert test** (`send` collects subjects; AI user nickname `Gaston Mazzacane -AI-`):

```ts
const championAlerts = () => sent.filter((s) => s === 'Gaston has no champion pick').length;
test('the owner hears once, in the last hour, when he has no champions', async () => {
  for (const [hours, expected] of [[2, 0], [0.5, 1]] as const) {
    await setUp(hours); // reset, seedChampionSeason, switch on, AI user; sent = []
    await checkAiPlayerAlerts(send);
    await checkAiPlayerAlerts(send);
    assert.equal(championAlerts(), expected);
  }
});
test('no warning with a pick or with the switch off', async () => { /* both give 0 at 0.5 h */ });
```

- [ ] **Step 6: Run** `dist/services/__tests__/aiChampionAlert.test.js` (FAIL), implement, run `(cd backend && npm test)` (all pass).
- [ ] **Step 7: Commit** `let Gaston pick champions and warn when he has not`

### Task 8: Pitlane card

**Files:**
- Modify: `backend/src/controllers/championController.ts`, `backend/src/routes/admin.ts`, `frontend/src/pages/Admin.tsx`
- Test: `backend/src/controllers/__tests__/championAdmin.test.ts`

**Interfaces:**
- Produces: `GET /api/admin/champion` and `PUT /api/admin/champion` `{ enabled: boolean }` (both `authenticateAdmin`), answering `{ season: number | null, on: boolean, hasTeamList: boolean, opensAt: string | null, closesAt: string | null, picked: number, missing: string[] }`. `season` is the newest in `races`. Enabling without a team list: 400 `No team list for 2028 yet`.

- [ ] **Step 1: Write the failing test** (admin router on port 0; `seedChampionSeason(24)`, admin user, one player with a pick, one without):

```ts
test('the card counts and names who is missing, never what was picked', async () => {
  assert.equal((await put({ enabled: true })).body.on, true);
  const body = (await get()).body;
  assert.equal(body.picked, 1);
  assert.ok(body.missing.includes(without.nickname));
  assert.doesNotMatch(JSON.stringify(body), /NORRIS|mclaren|McLaren/);
});
test('a season without a team list cannot be switched on', async () => {
  await query(`INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
               VALUES (2028, 1, 'R', 'c', 'x', NOW() + interval '1 year', 'main', 'upcoming')`);
  assert.equal((await put({ enabled: true })).body.error, 'No team list for 2028 yet');
});
test('players cannot open it', async () => { assert.equal((await get(player)).status, 403); });
```

- [ ] **Step 2: Run** `dist/controllers/__tests__/championAdmin.test.js`. Expected: FAIL, 404.
- [ ] **Step 3: Implement** endpoints and the card: `card-f1` near "Race weekend preview", On/Off chip and button, deadline in Dutch time, "N picked", missing nicknames.
- [ ] **Step 4: Run** `(cd backend && npm test)` and `(cd frontend && npm run build)`. Expected: pass.
- [ ] **Step 5: Commit** `add champion picks card to the Pitlane`

### Task 9: Picking, on the site

**Files:**
- Create: `frontend/src/components/ChampionPickForm.tsx`, `frontend/src/utils/useChampionSeason.ts`, `frontend/src/i18n/locales/{en,nl}/champion.ts`
- Modify: `frontend/src/services/api.ts`, both locale `index.ts` and `errors.ts`, `pages/Homepage.tsx`, `components/PredictionInterface.tsx`, `components/SprintPredictionInterface.tsx`, `pages/MyPredictions.tsx`, `pages/Rules.tsx`, `pages/Tutorial.tsx`, `locales/{en,nl}/rules.ts` and `tutorial.ts`

**Interfaces:**
- Consumes: the Task 2 HTTP table; `ChampionPick` and `PoulePick` as defined there.
- Produces:
  - `api.ts`: `ChampionPick`, `PoulePick`, `ChampionInfo { season; open; opensAt: string; closesAt: string; pick: ChampionPick | null; drivers: string[]; teams: { key: string; name: string }[]; points: { driver: number; team: number }; scored: boolean }`; `getChampion(season?)`, `saveChampion(driver, team)`, `getChampionStatus()`, `getChampionPoule(poule?, season?)`
  - `<ChampionPickForm onNeeded={(needed: boolean) => void} />`
  - `useChampionSeason(): number | null` (from `/status`)
  - both prediction components gain `blockedReason?: string` (submit disabled, reason shown beside it)

- [ ] **Step 1: API, strings.** `champ.*` keys for title, driver, team, closes (`{when}`), save, change, first ("Pick your champions first"), not on grid (`{driver}`), 100/50 points labels. `err.` entries for the four server messages of Tasks 2 and 3.
- [ ] **Step 2: Form.** On the homepage above the race type toggle when `nextRace.round === 1`. Renders nothing on 404 or when not open. Unsaved: two selects and Save, numbered step 1 before the prediction (step 2). Saved: one line with both names and Change. `driverOnGrid === false`: the not-on-grid line and the form open again. `onNeeded(true)` only while open with no pick.
- [ ] **Step 3: Gate in the UI.** Homepage passes `blockedReason` to both components while needed. The Races popup already leads to `/?type=…`, so it needs no change.
- [ ] **Step 4: My predictions.** Own two names (and points once `scored`) for the season shown.
- [ ] **Step 5: Rules, tutorial, FAQ.** `rules.champ.title/text`, `tutorial.champ.title/text`, `tutorial.faq.q13/a13`, all rendered only when `useChampionSeason()` is not null. Text states 100 + 50, when it closes, hidden until then. Remove "2026" from `rules.season.text` (both languages). Do **not** add these to `seo/outline.ts`: that waits for the announcement.
- [ ] **Step 6: Run** `(cd frontend && npm run build)`. Expected: success.
- [ ] **Step 7: Commit** `add champion pick form and rules text`

### Task 10: Showing picks and results

**Files:**
- Create: `frontend/src/components/ChampionPicks.tsx`
- Modify: `pages/Leaderboard.tsx`, `pages/Player.tsx`, `pages/SeasonRecap.tsx`, `components/ClimbChart.tsx`, `components/progress/types.ts`, `components/progress/SeasonReplay.tsx`, `services/api.ts`, `locales/{en,nl}/champion.ts`, `lb.ts`, `recap.ts`

**Interfaces:**
- Consumes: `getChampionPoule`, `RecapStats.champion`, climb `champions` flag, season-history `race_type: 'champions'`.
- Produces: `<ChampionPicks poule={string | undefined} season={number} userId={number | undefined} />` (renders nothing unless `revealed` and there is a row).

- [ ] **Step 1: List and card.** Championship page: "Champion picks" below the standings, following the poule and season selectors; alternating blue rows. Player page: the same component with `userId`. When `scored`, each name is green with its points or miss grey.
- [ ] **Step 2: Recap.** A card with both picks and points when `stats.champion` exists. Climb chart labels the flagged step "Champions" instead of a round number.
- [ ] **Step 3: Replay.** `roundLabels` returns `CH` for `race_type: 'champions'`; `fullName` returns the translated "Champions".
- [ ] **Step 4: Run** `(cd frontend && npm run build)`. Expected: success.
- [ ] **Step 5: Commit** `show champion picks and results`

### Task 11: Rulebook and rehearsal

**Files:**
- Modify: `decisions.md` (section "Champion picks" in section 2; yearly step: write the season's team list, check it against Jolpi, switch on before the Thursday before round 1; 8.9: Gaston's fallback includes champions; a log row), `CLAUDE.md` (table and `/champion` route lines)

- [ ] **Step 1: Write** the rulebook entries from the spec's rules table and Tasks 1 to 10.
- [ ] **Step 2: Run everything.** `(cd backend && npm test)`, `(cd frontend && npm run build)`, Gaston tests. Expected: all pass.
- [ ] **Step 3: Rehearse locally.** No real player data: throwaway database, made-up players on `example.invalid`. Build both, link `backend/frontend` to `../frontend/dist`, run `node dist/server.js` with `PORT=5055` and the test `DATABASE_URL`. In the built-in browser at 375 px, in English and Dutch: switch off (nothing visible, Rules included) → switch on in the Pitlane → form, blocked submit, save → second player cannot see it → move the sprint into the past (list appears) → complete the races, `seasonRecap.js --season 2027` dry run, `--freeze` with both champion flags → standings, player page, replay, recap agree on the totals. Repeat the form and header at 320 px. Remove the link and stop the server afterwards.
- [ ] **Step 4: Commit** `record the champion pick rules`
- [ ] **Step 5: Report** what was and was not verified (Dutch not read by a native speaker; Gaston not run on the Pi) and ask before push, deploy and switching on.
