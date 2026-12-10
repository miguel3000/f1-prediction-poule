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
const raceRoutes = require('../../routes/races').default;
const predictionRoutes = require('../../routes/predictions').default;
const sprintRoutes = require('../../routes/sprintPredictions').default;
const { query } = require('../../config/database');
const { resetTestDatabase, closeTestDatabase, createTestUser } = require('../../testing/testDb');
const { f1Cache } = require('../../utils/cache');

// The opening weekend of a season is closed to predictions until 3 days before its main race: the
// homepage keeps the podium and counts down, and the API refuses a prediction. Every other race is
// open as it always was. Real routes, auth and database; the clock is the database's.

const HOUR = 3_600_000;
let server: Server;
let base = '';
let user: { id: number };
let drivers: number[] = [];
const token = () => jwt.sign({ userId: user.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!);

const race = async (o: { season?: number; round: number; type: 'main' | 'sprint'; hours: number; status?: string }) =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES ($1, $2, $3, 'Test Circuit', 'Testland', NOW() + ($4 || ' hours')::interval, $5, $6) RETURNING id, race_date`,
      [o.season ?? 2027, o.round, `Round ${o.round} GP`, String(o.hours), o.type, o.status ?? 'upcoming']
    )
  ).rows[0] as { id: number; race_date: Date };

const get = (path: string) => fetch(base + path);
const post = (path: string, body: unknown) =>
  fetch(base + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const mainPick = (raceId: number) => ({ raceId, positions: drivers.slice(0, 10), dnfPick: drivers[10] });
const sprintPick = (raceId: number) => ({ raceId, positions: drivers.slice(0, 8) });

before(async () => {
  await resetTestDatabase();
  user = await createTestUser();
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
  const app = express();
  app.use(express.json());
  app.use('/api/races', raceRoutes);
  app.use('/api/predictions', predictionRoutes);
  app.use('/api/sprint-predictions', sprintRoutes);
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
  f1Cache.clear();
  sent.length = 0;
  await query('DELETE FROM predictions');
  await query('DELETE FROM sprint_predictions');
  await query('DELETE FROM races');
});

// ---- the homepage's "is there a race to predict" ----

test('upcoming_says_there_is_nothing_while_the_opening_weekend_is_far_away', async () => {
  await race({ round: 1, type: 'sprint', hours: 29 * 24 });
  await race({ round: 1, type: 'main', hours: 30 * 24 });
  assert.equal((await get('/api/races/upcoming')).status, 404);
});

test('upcoming_is_still_closed_a_minute_before_the_three_day_mark', async () => {
  await race({ round: 1, type: 'main', hours: 72 + 1 / 60 });
  assert.equal((await get('/api/races/upcoming')).status, 404);
});

test('upcoming_lists_the_whole_opening_weekend_once_it_is_open', async () => {
  await race({ round: 1, type: 'sprint', hours: 36 });
  await race({ round: 1, type: 'main', hours: 71 });
  const res = await get('/api/races/upcoming');
  assert.equal(res.status, 200);
  const rows = (await res.json()) as any[];
  assert.deepEqual(rows.map((r) => r.race_type), ['sprint', 'main']);
});

test('later_races_are_listed_however_far_away_they_are', async () => {
  await race({ round: 1, type: 'main', hours: -24 * 20, status: 'completed' });
  await race({ round: 2, type: 'main', hours: 24 * 14 });
  const res = await get('/api/races/upcoming');
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as any[])[0].round, 2);
});

// ---- the prediction endpoints ----

test('a_main_race_prediction_for_the_opening_race_is_refused_before_it_opens', async () => {
  const main = await race({ round: 1, type: 'main', hours: 30 * 24 });
  const res = await post('/api/predictions', mainPick(main.id));
  assert.equal(res.status, 400);
  assert.match(((await res.json()) as any).error, /open 3 days before/);
  assert.equal((await query('SELECT 1 FROM predictions')).rows.length, 0, 'nothing stored');
  assert.equal(sent.length, 0, 'no confirmation mail for a refused prediction');
});

test('a_main_race_prediction_is_accepted_once_the_opening_race_is_within_three_days', async () => {
  const main = await race({ round: 1, type: 'main', hours: 71 });
  const res = await post('/api/predictions', mainPick(main.id));
  assert.equal(res.status, 200);
  assert.equal((await query('SELECT 1 FROM predictions')).rows.length, 1);
});

test('a_sprint_prediction_for_the_opening_weekend_is_refused_before_it_opens', async () => {
  const sprint = await race({ round: 1, type: 'sprint', hours: 30 * 24 - 24 });
  await race({ round: 1, type: 'main', hours: 30 * 24 });
  const res = await post('/api/sprint-predictions', sprintPick(sprint.id));
  assert.equal(res.status, 400);
  assert.equal((await query('SELECT 1 FROM sprint_predictions')).rows.length, 0);
});

test('the_opening_sprint_opens_with_the_main_race_even_though_it_starts_earlier', async () => {
  // Main race in 71 h is inside the window; the sprint, a day earlier, is therefore open too.
  const sprint = await race({ round: 1, type: 'sprint', hours: 47 });
  await race({ round: 1, type: 'main', hours: 71 });
  const res = await post('/api/sprint-predictions', sprintPick(sprint.id));
  assert.equal(res.status, 200);
});

test('a_race_after_the_opener_can_be_predicted_weeks_ahead_as_before', async () => {
  await race({ round: 1, type: 'main', hours: -24 * 20, status: 'completed' });
  const second = await race({ round: 2, type: 'main', hours: 24 * 14 });
  assert.equal((await post('/api/predictions', mainPick(second.id))).status, 200);
});

// ---- the countdown ----

test('the_countdown_runs_from_our_own_calendar_while_the_opening_weekend_is_closed', async () => {
  await race({ round: 1, type: 'sprint', hours: 29 * 24 });
  const main = await race({ round: 1, type: 'main', hours: 30 * 24 });
  const res = await get('/api/races/season-opener');
  assert.equal(res.status, 200);
  const opener = (await res.json()) as any;
  assert.equal(opener.season, 2027);
  assert.equal(opener.race_name, 'Round 1 GP');
  assert.equal(opener.race_start, new Date(main.race_date).toISOString());
  assert.equal(opener.predictions_open, new Date(new Date(main.race_date).getTime() - 72 * HOUR).toISOString());
  assert.equal(opener.has_sprint, true);
});

test('the_countdown_is_gone_once_predictions_are_open', async () => {
  await race({ round: 1, type: 'main', hours: 71 });
  assert.equal((await get('/api/races/season-opener')).status, 404);
});

test('mid_season_there_is_no_countdown', async () => {
  await race({ round: 1, type: 'main', hours: -24 * 20, status: 'completed' });
  await race({ round: 2, type: 'main', hours: 24 * 14 });
  assert.equal((await get('/api/races/season-opener')).status, 404);
});
