import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import adminRoutes from '../../routes/admin';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { seedChampionSeason, addPick } from '../../testing/championSeason';

// The Pitlane card: switching the champion pick on, its window, and who has not picked. The owner plays
// too, so it never says what anybody picked.

let server: Server;
let base = '';
let admin: { id: number; nickname: string };
let done: { id: number; nickname: string };
let without: { id: number; nickname: string };

const call = async (method: string, userId: number, body?: unknown) => {
  const token = jwt.sign({ userId, email: 'x@example.invalid' }, process.env.JWT_SECRET!);
  const res = await fetch(`${base}/api/admin/champion`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};
const get = (userId = admin.id) => call('GET', userId);
const put = (body: unknown, userId = admin.id) => call('PUT', userId, body);

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);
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
  admin = await createTestUser({ nickname: 'Owner', isAdmin: true });
  done = await createTestUser({ nickname: 'Done' });
  without = await createTestUser({ nickname: 'Without' });
  await addPick(done.id);
});

test('the card counts and names who is missing, never what was picked', async () => {
  const before = (await get()).body;
  assert.deepEqual([before.season, before.on, before.hasTeamList, before.picked], [2027, false, true, 1]);
  assert.ok(before.opensAt < before.closesAt);

  assert.equal((await put({ enabled: true })).body.on, true);
  const body = (await get()).body;
  assert.equal(body.on, true);
  assert.deepEqual(body.missing, [admin.nickname, without.nickname]);
  assert.doesNotMatch(JSON.stringify(body), /NORRIS|mclaren/i);

  assert.equal((await put({ enabled: false })).body.on, false);
  assert.equal((await put({ enabled: 'yes' })).status, 400);
});

test('a season without a team list cannot be switched on', async () => {
  await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
     VALUES (2028, 1, 'R', 'c', 'x', NOW() + interval '1 year', 'main', 'upcoming')`
  );
  const res = await put({ enabled: true });
  assert.deepEqual([res.status, res.body.error], [400, 'No team list for 2028 yet']);
  assert.equal((await get()).body.hasTeamList, false);
});

test('players cannot open it or switch it', async () => {
  assert.equal((await get(done.id)).status, 403);
  assert.equal((await put({ enabled: true }, done.id)).status, 403);
});
