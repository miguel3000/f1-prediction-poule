import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

// A fake mail transport, installed before anything imports the email service.
const sent: any[] = [];
(nodemailer as any).createTransport = () => ({
  use: () => {},
  sendMail: async (options: any) => {
    sent.push(options);
  },
});
/* eslint-disable @typescript-eslint/no-var-requires */
const predictionRoutes = require('../../routes/predictions').default;
const sprintRoutes = require('../../routes/sprintPredictions').default;
const { query } = require('../../config/database');
const { resetTestDatabase, closeTestDatabase, createTestUser } = require('../../testing/testDb');

// The AI player's pick must not reach anyone before the lock, so saving it mails nothing.
// Real routes, auth and database.

let server: Server;
let base = '';
let ai: { id: number };
let human: { id: number };
const drivers: number[] = [];
let main = 0;
let sprint = 0;

const addRace = async (type: 'main' | 'sprint', hours: number) =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES (2027, 2, 'Round 2 GP', 'Test Circuit', 'Testland', NOW() + ($1 || ' hours')::interval, $2, 'upcoming') RETURNING id`,
      [String(hours), type]
    )
  ).rows[0].id as number;

const postAs = (user: { id: number }, path: string, body: unknown) =>
  fetch(base + path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt.sign({ userId: user.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

before(async () => {
  await resetTestDatabase();
  ai = await createTestUser({ nickname: 'Gaston Mazzacane -ai-' });
  human = await createTestUser({ nickname: 'Alice' });
  for (let n = 1; n <= 12; n++) {
    drivers.push(
      (
        await query(
          `INSERT INTO drivers (driver_number, name, name_acronym, team, season) VALUES ($1, $2, $3, 'Team', 2027) RETURNING id`,
          [n, `Driver ${n}`, `D${String(n).padStart(2, '0')}`]
        )
      ).rows[0].id
    );
  }
  sprint = await addRace('sprint', 24);
  main = await addRace('main', 48);
  const app = express();
  app.use(express.json());
  app.use('/predictions', predictionRoutes);
  app.use('/sprint-predictions', sprintRoutes);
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
beforeEach(() => {
  sent.length = 0;
});

test('the_ai_player_gets_no_confirmation_mail_and_others_still_do', async () => {
  const mainPick = { raceId: main, positions: drivers.slice(0, 10), dnfPick: drivers[10] };
  const sprintPick = { raceId: sprint, positions: drivers.slice(0, 8) };

  assert.equal((await postAs(ai, '/predictions', mainPick)).status, 200);
  assert.equal((await postAs(ai, '/sprint-predictions', sprintPick)).status, 200);
  assert.equal(sent.length, 0);

  assert.equal((await postAs(human, '/predictions', mainPick)).status, 200);
  assert.equal((await postAs(human, '/sprint-predictions', sprintPick)).status, 200);
  assert.equal(sent.length, 2);
});
