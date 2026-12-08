import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser, addPrediction } from '../../testing/testDb';
import { createGroup, joinGroup, leaveGroup } from '../../services/groupService';
import { freezeSeason } from '../../services/seasonRecapService';
import seasonRecapRoutes from '../../routes/seasonRecap';

// What the homepage podium and the recap page are given. Standings are only for logged-in players of
// the main poule; a recap is only ever your own.

type U = { id: number; nickname: string };
let server: Server;
let base = '';
let alice: U, bob: U, idle: U, ghost: U;
let groupId = 0;
let raceId = 0;
let d: number[] = [];

before(async () => {
  await resetTestDatabase();
  for (let n = 1; n <= 10; n++) {
    d.push((await query(
      `INSERT INTO drivers (driver_number, name, name_acronym, team, season) VALUES ($1, $2, 'DRV', 'Team', 2025) RETURNING id`,
      [n, `Driver ${n}`]
    )).rows[0].id);
  }
  raceId = (await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
     VALUES (2025, 1, 'Grand Prix 1', 'Circuit', 'Testland', '2025-12-07 13:00:00', 'main', 'completed') RETURNING id`
  )).rows[0].id;
  for (let i = 0; i < 10; i++) {
    await query(`INSERT INTO race_results (race_id, driver_id, position, points, status) VALUES ($1, $2, $3, 0, 'Finished')`, [raceId, d[i], i + 1]);
  }

  alice = await createTestUser({ nickname: 'Alice', canStartGroups: true });
  bob = await createTestUser({ nickname: 'Bob' });
  idle = await createTestUser({ nickname: 'Idle' });
  ghost = await createTestUser({ nickname: 'Ghost', playsInMain: false });
  const group = await createGroup({ id: alice.id, isAdmin: false }, 'Pit Crew');
  groupId = group.id;
  await joinGroup(ghost.id, group.inviteCode, false);

  await addPrediction(alice.id, raceId, d, 101, d[0]);
  await addPrediction(bob.id, raceId, [...d].reverse(), 12, d[0]);
  await addPrediction(ghost.id, raceId, d, 101, d[0]);

  const app = express();
  app.use(express.json());
  app.use('/api/season-recap', seasonRecapRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve();
    });
  });
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await closeTestDatabase();
});

const get = async (path: string, viewer?: U) => {
  const headers: Record<string, string> = viewer
    ? { Authorization: `Bearer ${jwt.sign({ userId: viewer.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!)}` }
    : {};
  const res = await fetch(`${base}${path}`, { headers });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, text, json };
};

test('before_a_season_is_frozen_there_is_nothing_to_show', async () => {
  assert.deepEqual((await get('/api/season-recap/latest')).json, { season: null });
  assert.deepEqual((await get('/api/season-recap', alice)).json, { season: null });
});

test('the_podium_needs_a_login_and_the_public_answer_is_only_the_year', async () => {
  await freezeSeason(2025);
  assert.equal((await get('/api/season-recap')).status, 401);
  assert.equal((await get('/api/season-recap/2025/me')).status, 401);
  const open = await get('/api/season-recap/latest');
  assert.deepEqual(open.json, { season: 2025 });
});

test('a_player_sees_the_final_standings_and_awards_without_any_email_address', async () => {
  const res = await get('/api/season-recap', bob);
  assert.equal(res.status, 200);
  assert.equal(res.json.season, 2025);
  assert.equal(res.json.players, 2);
  assert.equal(res.json.has_recap, true);
  assert.deepEqual(res.json.standings.map((s: any) => [s.nickname, s.rank, s.points]), [['Alice', 1, 101], ['Bob', 2, 12]]);
  assert.ok(res.json.awards.some((a: any) => a.award === 'race_of_season' && a.nickname === 'Alice' && a.value === 101));
  assert.ok(!res.text.includes('@'), 'no address anywhere in the answer');
});

test('a_rename_shows_through_and_a_later_sign_up_does_not_appear', async () => {
  await query(`UPDATE users SET nickname = 'Alicia' WHERE id = $1`, [alice.id]);
  await createTestUser({ nickname: 'Latecomer' });
  const res = await get('/api/season-recap', bob);
  assert.deepEqual(res.json.standings.map((s: any) => s.nickname), ['Alicia', 'Bob']);
  await query(`UPDATE users SET nickname = 'Alice' WHERE id = $1`, [alice.id]);
});

test('a_player_who_never_predicted_sees_the_podium_but_has_no_recap', async () => {
  const res = await get('/api/season-recap', idle);
  assert.equal(res.json.has_recap, false);
  assert.equal(res.json.standings.length, 2);
  assert.equal((await get('/api/season-recap/2025/me', idle)).status, 404);
});

test('a_group_only_player_is_not_shown_the_main_podium_but_has_a_recap', async () => {
  const res = await get('/api/season-recap', ghost);
  assert.equal(res.json.has_recap, true);
  assert.deepEqual(res.json.standings, []);
  assert.deepEqual(res.json.awards, []);
  const mine = await get('/api/season-recap/2025/me', ghost);
  assert.equal(mine.json.rank, null);
  assert.deepEqual(mine.json.groups, [{ name: 'Pit Crew', rank: 1, size: 2 }]);
});

test('your_recap_is_yours_with_your_numbers_and_awards', async () => {
  const res = await get('/api/season-recap/2025/me', alice);
  assert.equal(res.status, 200);
  assert.equal(res.json.nickname, 'Alice');
  assert.equal(res.json.rank, 1);
  assert.equal(res.json.players, 2);
  assert.equal(res.json.points, 101);
  assert.equal(res.json.main_races, 1);
  assert.equal(res.json.stats.exact, 10);
  assert.ok(res.json.awards.some((a: any) => a.award === 'winner_caller'));
  assert.deepEqual(res.json.groups, [{ name: 'Pit Crew', rank: 1, size: 2 }]);
});

test('a_group_you_have_left_is_no_longer_on_your_recap', async () => {
  await leaveGroup(ghost.id, groupId);
  const res = await get('/api/season-recap/2025/me', ghost);
  assert.deepEqual(res.json.groups, []);
});

test('the_homepage_stops_showing_it_once_a_later_season_has_started', async () => {
  await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
     VALUES (2026, 1, 'Next opener', 'Circuit', 'Testland', NOW() + INTERVAL '60 days', 'main', 'upcoming')`
  );
  assert.equal((await get('/api/season-recap', alice)).json.show_on_homepage, true);
  assert.deepEqual((await get('/api/season-recap/latest')).json, { season: 2025 });
  await query(`UPDATE races SET race_date = NOW() - INTERVAL '1 hour' WHERE race_name = 'Next opener'`);
  assert.equal((await get('/api/season-recap', alice)).json.show_on_homepage, false);
  // Logged out, an old season is not announced as the one that just ended.
  assert.deepEqual((await get('/api/season-recap/latest')).json, { season: null });
});

test('a_season_that_does_not_exist_is_a_404', async () => {
  assert.equal((await get('/api/season-recap/1999/me', alice)).status, 404);
  assert.equal((await get('/api/season-recap/abc/me', alice)).status, 404);
});
