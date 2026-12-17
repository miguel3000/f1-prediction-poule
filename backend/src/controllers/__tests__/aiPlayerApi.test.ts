import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import aiPlayerRoutes from '../../routes/aiPlayer';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';

// The AI player tells the app it is ready for a race; nobody else can. Real route, auth and database.

let server: Server;
let base = '';
let ai: { id: number };
let human: { id: number };
let namesake: { id: number };
let race = 0;

const report = (user: { id: number } | null, body: unknown) =>
  fetch(`${base}/ai-player/ready`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(user
        ? { Authorization: `Bearer ${jwt.sign({ userId: user.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!)}` }
        : {}),
    },
    body: JSON.stringify(body),
  });

const readyAt = async () => (await query('SELECT ai_ready_at FROM races WHERE id = $1', [race])).rows[0].ai_ready_at;

before(async () => {
  await resetTestDatabase();
  ai = await createTestUser({ nickname: 'Gaston Mazzacane -ai-' });
  human = await createTestUser({ nickname: 'Alice' });
  namesake = await createTestUser({ nickname: 'Gaston Mazzacane fan' });
  race = (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES (2027, 2, 'Round 2 GP', 'Test Circuit', 'Testland', NOW() + INTERVAL '2 hours', 'main', 'upcoming') RETURNING id`
    )
  ).rows[0].id;
  const app = express();
  app.use(express.json());
  app.use('/ai-player', aiPlayerRoutes);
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
  await query('UPDATE races SET ai_ready_at = NULL');
});

test('the_ai_player_reports_ready', async () => {
  const res = await report(ai, { raceId: race });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.notEqual(await readyAt(), null);
});

test('nobody_else_can_report_ready', async () => {
  assert.equal((await report(human, { raceId: race })).status, 403);
  assert.equal((await report(namesake, { raceId: race })).status, 403);
  assert.equal(await readyAt(), null);
});

test('a_report_needs_a_token_and_a_real_race', async () => {
  assert.equal((await report(null, { raceId: race })).status, 401);
  assert.equal((await report(ai, {})).status, 400);
  assert.equal((await report(ai, { raceId: 999999 })).status, 404);
});
