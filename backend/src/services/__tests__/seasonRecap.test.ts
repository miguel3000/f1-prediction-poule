import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser, addPrediction } from '../../testing/testDb';
import { createGroup, joinGroup } from '../groupService';
import { computeSeason, freezeSeason, SeasonRecapError, Snapshot } from '../seasonRecapService';

// The end-of-season snapshot: ranks, per-player recap numbers and the four season awards.
// Season 2025 here: six Grands Prix and one sprint, all over. D1..D10 finish in order every time,
// D11 retires first, so a pick list of d[0..9] is a perfect main-race prediction.

type U = { id: number; nickname: string };
let alice: U, bob: U, carol: U, newbie: U, idle: U, ghost: U, ai: U;
let d: number[] = [];
const races: number[] = []; // six main races, round 1..6
let sprint = 0;

const addRace = async (round: number, type: 'main' | 'sprint', daysAgo: number, status = 'completed') =>
  (await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
     VALUES (2025, $1, $2, 'Test Circuit', 'Testland', NOW() - ($3 || ' days')::interval, $4, $5) RETURNING id`,
    [round, `Grand Prix ${round}${type === 'sprint' ? ' Sprint' : ''}`, String(daysAgo), type, status]
  )).rows[0].id as number;

const addResults = async (raceId: number, table: 'race_results' | 'sprint_results') => {
  const field = table === 'sprint_results' ? d.slice(0, 8) : d.slice(0, 11);
  for (let i = 0; i < field.length; i++) {
    await query(`INSERT INTO ${table} (race_id, driver_id, position, points, status) VALUES ($1, $2, $3, 0, $4)`, [
      raceId, field[i], i + 1, i === 10 ? 'Retired' : 'Finished',
    ]);
  }
};

// Marks a stored prediction as copied by the auto-fill job: saved after the race had locked.
const markCopied = (userId: number, raceId: number) =>
  query(
    `UPDATE predictions SET submitted_at = (SELECT race_date FROM races WHERE id = $2) + INTERVAL '2 seconds'
     WHERE user_id = $1 AND race_id = $2`,
    [userId, raceId]
  );
// Everything else was saved by the player, well before the start.
const markOwn = async () => {
  for (const table of ['predictions', 'sprint_predictions']) {
    await query(`UPDATE ${table} p SET submitted_at = r.race_date - INTERVAL '1 day' FROM races r WHERE r.id = p.race_id`);
  }
};

const perfect = () => d.slice(0, 10);
const swapped = () => [d[1], d[0], ...d.slice(2, 10)]; // P1 and P2 near, eight exact
const noHits = () => [...d.slice(5, 10), ...d.slice(0, 5)];

const player = (s: Snapshot, u: U) => s.players.find((p) => p.userId === u.id)!;
const winnersOf = (s: Snapshot, award: string) => s.awards.filter((a) => a.award === award).map((a) => a.nickname);

before(async () => {
  await resetTestDatabase();
  for (let n = 1; n <= 11; n++) {
    d.push((await query(
      `INSERT INTO drivers (driver_number, name, name_acronym, team, season) VALUES ($1, $2, $3, 'Team', 2025) RETURNING id`,
      [n, `Driver ${n}`, `D${String(n).padStart(2, '0')}`]
    )).rows[0].id);
  }
  for (let round = 1; round <= 6; round++) {
    const id = await addRace(round, 'main', 70 - round * 7);
    await addResults(id, 'race_results');
    races.push(id);
  }
  sprint = await addRace(6, 'sprint', 29);
  await addResults(sprint, 'sprint_results');

  alice = await createTestUser({ nickname: 'Alice', canStartGroups: true });
  bob = await createTestUser({ nickname: 'Bob' });
  carol = await createTestUser({ nickname: 'Carol' });
  newbie = await createTestUser({ nickname: 'Newbie' });
  idle = await createTestUser({ nickname: 'Idle' }); // never predicted
  ghost = await createTestUser({ nickname: 'Ghost', playsInMain: false }); // group only
  ai = await createTestUser({ nickname: 'Gaston Mazzacane -ai-' });

  const group = await createGroup({ id: alice.id, isAdmin: false }, 'Pit Crew');
  await joinGroup(bob.id, group.inviteCode, true);
  await joinGroup(ghost.id, group.inviteCode, false);

  // Alice: five races, 100 points each, and the sprint (36). Total 536.
  for (let i = 0; i < 5; i++) await addPrediction(alice.id, races[i], perfect(), 100, d[10]);
  await addPrediction(alice.id, sprint, d.slice(0, 8), 36);
  // Bob: six races, 80 each, one of them 150 and copied. Total 550.
  for (let i = 0; i < 6; i++) await addPrediction(bob.id, races[i], swapped(), i === 2 ? 150 : 80, d[0]);
  // Carol: five races, total 536, level with Alice on points.
  for (let i = 0; i < 5; i++) await addPrediction(carol.id, races[i], noHits(), i === 4 ? 140 : 99, d[0]);
  // Newbie: two perfect races, too few for the rate and pace awards.
  for (let i = 4; i < 6; i++) await addPrediction(newbie.id, races[i], perfect(), 140, d[10]);
  // Ghost plays only in the group.
  await addPrediction(ghost.id, races[0], perfect(), 999, d[10]);
  // The AI beats everybody and takes what it earns.
  for (let i = 0; i < 6; i++) await addPrediction(ai.id, races[i], perfect(), 500, d[10]);

  await markOwn();
  await markCopied(bob.id, races[2]);
});
after(async () => {
  await closeTestDatabase();
});

test('only_players_who_predicted_are_in_the_snapshot', async () => {
  const s = await computeSeason(2025);
  assert.ok(!s.players.some((p) => p.userId === idle.id));
  assert.equal(s.players.length, 6);
  assert.equal(s.mainRaces, 6);
  assert.equal(s.sprintRaces, 1);
});

test('ranking_is_by_points_with_ties_sharing_a_place_and_group_only_players_unranked', async () => {
  const s = await computeSeason(2025);
  assert.deepEqual(
    s.players.filter((p) => p.rank !== null).map((p) => [p.nickname, p.rank, p.points]),
    [
      ['Gaston Mazzacane -ai-', 1, 3000],
      ['Bob', 2, 550],
      ['Alice', 3, 536],
      ['Carol', 3, 536],
      ['Newbie', 5, 280],
    ]
  );
  assert.equal(player(s, ghost).rank, null);
  assert.equal(player(s, ghost).points, 999);
});

test('a_namesake_is_an_ordinary_player_in_the_recap', async () => {
  await query('UPDATE users SET nickname = $1 WHERE id = $2', ['Gaston Mazzacane fan', bob.id]);
  const s = await computeSeason(2025);
  await query('UPDATE users SET nickname = $1 WHERE id = $2', ['Bob', bob.id]);
  assert.equal(player(s, bob).isAi, false); // is_ai is what keeps the recap mail back
  assert.equal(player(s, ai).isAi, true);
});

test('recap_numbers_follow_the_scoring_rule', async () => {
  const s = await computeSeason(2025);
  const a = player(s, alice).stats;
  assert.deepEqual(a.predictions, { main: 5, sprint: 1 });
  assert.equal(a.exact, 58); // 5 x 10 + 8
  assert.equal(a.near, 0);
  assert.equal(a.filled, 58);
  assert.equal(a.winners, 6);
  assert.deepEqual(a.first_retirement, { right: 5, races: 5 });
  assert.equal(a.average, 100);
  assert.deepEqual(a.best_race, { race_name: 'Grand Prix 5', race_type: 'main', round: 5, points: 100 });
  assert.deepEqual(a.favourite_winner, { driver: 'Driver 1', picked: 6, right: 6 });
  assert.deepEqual(a.money_driver, { driver: 'Driver 1', points: 133 }); // 5 x 25 + 8
  assert.deepEqual(a.autopilot, { count: 0, points: 0 });

  const b = player(s, bob).stats;
  assert.equal(b.near, 12);
  assert.equal(b.winners, 0);
  assert.deepEqual(b.autopilot, { count: 1, points: 150 });
});

test('the_climb_is_the_rank_after_every_grand_prix_weekend_since_the_first_prediction', async () => {
  const s = await computeSeason(2025);
  const climb = player(s, newbie).stats.climb;
  assert.deepEqual(climb.map((c) => c.round), [5, 6]);
  assert.equal(climb[climb.length - 1].rank, player(s, newbie).rank);
  assert.equal(player(s, alice).stats.climb.length, 6);
  assert.equal(player(s, alice).stats.climb[5].rank, 3);
});

test('group_places_are_counted_among_members_who_played', async () => {
  const s = await computeSeason(2025);
  const [g] = player(s, bob).stats.groups;
  assert.equal(g.size, 3);
  assert.equal(g.rank, 2); // Ghost 999, Bob 550, Alice 536
});

test('four_awards_with_their_rules', async () => {
  const s = await computeSeason(2025);
  // The AI player competes for the awards like anyone else.
  // Highest single Grand Prix: the AI's 500.
  assert.deepEqual(winnersOf(s, 'race_of_season'), ['Gaston Mazzacane -ai-']);
  assert.equal(s.awards.find((a) => a.award === 'race_of_season')!.value, 500);
  // Share of exact positions, five predictions or more: Newbie is perfect but has only two.
  assert.deepEqual(winnersOf(s, 'sharpshooter'), ['Alice', 'Gaston Mazzacane -ai-']);
  assert.equal(s.awards.find((a) => a.award === 'sharpshooter')!.value, 100);
  // Average per Grand Prix, five or more: AI 500, Carol 107.2, Alice 100, Bob 91.7.
  assert.deepEqual(winnersOf(s, 'race_pace'), ['Gaston Mazzacane -ai-']);
  // Winners called, sprint included.
  assert.deepEqual(winnersOf(s, 'winner_caller'), ['Alice', 'Gaston Mazzacane -ai-']);
  assert.equal(s.awards.find((a) => a.award === 'winner_caller')!.value, 6);
});

test('a_tied_award_is_shared', async () => {
  await query('UPDATE predictions SET points_earned = 500 WHERE user_id = $1 AND race_id = $2', [carol.id, races[0]]);
  const s = await computeSeason(2025);
  assert.deepEqual(winnersOf(s, 'race_of_season'), ['Carol', 'Gaston Mazzacane -ai-']);
  await query('UPDATE predictions SET points_earned = 99 WHERE user_id = $1 AND race_id = $2', [carol.id, races[0]]);
});

test('freezing_is_refused_while_a_race_is_not_final', async () => {
  const pending = await addRace(7, 'main', 1, 'provisional');
  await assert.rejects(() => freezeSeason(2025), (e: unknown) => e instanceof SeasonRecapError && /Grand Prix 7/.test((e as Error).message));
  await query('DELETE FROM races WHERE id = $1', [pending]);
});

test('freezing_is_refused_when_a_sprint_has_no_sprint_results', async () => {
  await query('DELETE FROM sprint_results WHERE race_id = $1', [sprint]);
  await assert.rejects(() => freezeSeason(2025), /Sprint/);
  await addResults(sprint, 'sprint_results');
});

test('a_frozen_season_stays_as_it_was_and_is_not_frozen_twice', async () => {
  await freezeSeason(2025);
  await assert.rejects(() => freezeSeason(2025), /already frozen/);
  await query('UPDATE predictions SET points_earned = 1000 WHERE user_id = $1 AND race_id = $2', [alice.id, races[0]]);
  const stored = (await query('SELECT points, rank FROM season_recaps WHERE season = 2025 AND user_id = $1', [alice.id])).rows[0];
  assert.deepEqual(stored, { points: 536, rank: 3 });

  await freezeSeason(2025, { replace: true });
  const redone = (await query('SELECT points FROM season_recaps WHERE season = 2025 AND user_id = $1', [alice.id])).rows[0];
  assert.equal(redone.points, 1436);
  await query('UPDATE predictions SET points_earned = 100 WHERE user_id = $1 AND race_id = $2', [alice.id, races[0]]);
  await freezeSeason(2025, { replace: true });
});

test('replacing_is_refused_once_a_recap_mail_has_gone_out', async () => {
  await query('INSERT INTO season_recap_log (season, user_id, sent_at) VALUES (2025, $1, NOW())', [alice.id]);
  await assert.rejects(() => freezeSeason(2025, { replace: true }), /mail/);
  await query('DELETE FROM season_recap_log WHERE season = 2025');
});

test('deleting_an_account_removes_its_recap_awards_and_log', async () => {
  await query('INSERT INTO season_recap_log (season, user_id) VALUES (2025, $1)', [bob.id]);
  await query('DELETE FROM users WHERE id = $1', [bob.id]);
  for (const table of ['season_recaps', 'season_awards', 'season_recap_log']) {
    const left = await query(`SELECT 1 FROM ${table} WHERE user_id = $1`, [bob.id]);
    assert.equal(left.rows.length, 0, table);
  }
});
