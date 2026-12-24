import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import championRoutes from '../../routes/champion';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { seedChampionSeason, addPick } from '../../testing/championSeason';
import { setChampionSwitch } from '../../services/championWindow';
import { getPick } from '../../services/championService';
import { saveRoster } from '../../services/driverRoster';

// Saving and reading champion picks: only inside the window, hidden from everybody else until the
// deadline, and out of reach of the driver sync. Real routes, auth and database.

let server: Server;
let base = '';
let me: { id: number };
let other: { id: number };

const call = async (method: string, path: string, userId: number, body?: unknown) => {
  const token = jwt.sign({ userId, email: 'x@example.invalid' }, process.env.JWT_SECRET!);
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};
const get = (path: string, userId = me.id) => call('GET', path, userId);
const put = (body: unknown, userId = me.id) => call('PUT', '/api/champion', userId, body);
const lockTheSprint = () => query(`UPDATE races SET race_date = NOW() - interval '1 hour' WHERE race_type = 'sprint'`);

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/champion', championRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve();
    });
  });
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeTestDatabase();
});
beforeEach(async () => {
  await resetTestDatabase();
  await seedChampionSeason(24);
  me = await createTestUser();
  other = await createTestUser();
});

test('switched off with no picks, the feature does not exist', async () => {
  assert.equal((await get('/api/champion')).status, 404);
  assert.equal((await get('/api/champion/poule')).status, 404);
  assert.deepEqual((await get('/api/champion/status')).body, { season: null });
  assert.equal((await put({ driver: 'Lando NORRIS', team: 'mclaren' })).body.error, 'Champion picks are closed');
});

test('a pick is stored as the driver table spells it, and only from this season', async () => {
  await setChampionSwitch(2027);
  const info = (await get('/api/champion')).body;
  assert.equal(info.open, true);
  assert.equal(info.pick, null);
  assert.equal(info.teams.length, 11);
  assert.equal(info.drivers.length, 12);
  assert.deepEqual(info.points, { driver: 100, team: 50 });
  assert.equal((await put({ driver: 'kimi antonelli', team: 'mercedes' })).body.driver, 'Kimi ANTONELLI');
  assert.equal((await put({ driver: 'Nobody', team: 'mercedes' })).body.error, 'Choose a driver of this season');
  assert.equal((await put({ driver: 'Lando NORRIS', team: 'brawn' })).body.error, 'Choose a team of this season');
  assert.equal((await put({})).body.error, 'Choose a driver of this season');
  // a second save replaces the first
  await put({ driver: 'Lando NORRIS', team: 'mclaren' });
  assert.deepEqual((await query('SELECT driver_name, team_key FROM season_picks')).rows, [
    { driver_name: 'Lando NORRIS', team_key: 'mclaren' },
  ]);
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
  assert.equal((await get('/api/champion')).body.pick, null);
  await lockTheSprint();
  const after = (await get('/api/champion/poule')).body;
  assert.equal(after.revealed, true);
  assert.equal(after.scored, false);
  assert.deepEqual(
    after.picks.map((p: any) => [p.userId, p.driver, p.teamName]),
    [[other.id, 'Kimi ANTONELLI', 'Mercedes']]
  );
});

test('after the deadline a pick can no longer be made or changed', async () => {
  await setChampionSwitch(2027);
  await put({ driver: 'Lando NORRIS', team: 'mclaren' });
  await lockTheSprint();
  assert.equal((await put({ driver: 'Kimi ANTONELLI', team: 'mercedes' })).body.error, 'Champion picks are closed');
  assert.equal((await put({ driver: 'Kimi ANTONELLI', team: 'mercedes' }, other.id)).status, 400);
  assert.equal((await get('/api/champion')).body.pick.driver, 'Lando NORRIS');
});

test('a group list holds only its members', async () => {
  const outsider = await createTestUser();
  const group = (
    await query(`INSERT INTO groups (name, name_key, owner_id, invite_code) VALUES ('Pit', 'pit', $1, 'code1') RETURNING id`, [me.id])
  ).rows[0].id;
  await query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2), ($1, $3)', [group, me.id, other.id]);
  await setChampionSwitch(2027);
  await addPick(other.id);
  await addPick(outsider.id);
  await lockTheSprint();
  assert.deepEqual(
    (await get(`/api/champion/poule?poule=${group}`)).body.picks.map((p: any) => p.userId),
    [other.id]
  );
  assert.equal((await get(`/api/champion/poule?poule=${group}`, outsider.id)).status, 404);
});

test('switched off after a pick, it stays readable and cannot change', async () => {
  await setChampionSwitch(2027);
  await put({ driver: 'Lando NORRIS', team: 'mclaren' });
  await setChampionSwitch(null);
  const info = (await get('/api/champion')).body;
  assert.deepEqual([info.season, info.open, info.pick.driver], [2027, false, 'Lando NORRIS']);
  assert.deepEqual((await get('/api/champion/status')).body, { season: 2027 });
  assert.equal((await put({ driver: 'Kimi ANTONELLI', team: 'mercedes' })).body.error, 'Champion picks are closed');
  assert.equal((await get('/api/champion?season=2026')).status, 404);
});

test('deleting the account deletes the pick', async () => {
  await addPick(me.id);
  await query('DELETE FROM users WHERE id = $1', [me.id]);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM season_picks')).rows[0].n, 0);
});

test('a driver sync can neither delete nor move a pick', async () => {
  await addPick(me.id, 'Kimi ANTONELLI', 'mercedes');
  // a full grid without him, in which a newcomer takes number 12
  const grid = Array.from({ length: 20 }, (_, i) => ({
    number: i + 2,
    name: `New ${i + 2}`,
    nameAcronym: 'NEW',
    team: 'T',
    nationality: null,
    imageUrl: null,
  }));
  await saveRoster(2027, grid);
  const pick = (await getPick(me.id, 2027))!;
  assert.deepEqual([pick.driver, pick.driverOnGrid], ['Kimi ANTONELLI', false]);
  // back on the list under another number: the same pick is valid again
  await saveRoster(2027, [
    ...grid,
    { number: 30, name: 'Kimi ANTONELLI', nameAcronym: 'ANT', team: 'T', nationality: null, imageUrl: null },
  ]);
  assert.equal((await getPick(me.id, 2027))!.driverOnGrid, true);
});
