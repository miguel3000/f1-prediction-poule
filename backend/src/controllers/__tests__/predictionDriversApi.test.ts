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

// Scoring judges each position on its own, so one driver named in three positions would score for
// all three. The web form cannot send that; a hand-made request can, and the API must refuse it.

const BAD_POSITIONS = 'Each position needs a different driver of this season. Reload the page and pick again.';

let server: Server;
let base = '';
let user: { id: number };
let drivers: number[] = []; // 2026, the season of the races
let lastYear = 0; // a driver row of 2025
let mainId = 0;
let sprintId = 0;
const token = () => jwt.sign({ userId: user.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!);

const driver = async (season: number, number: number) =>
  (
    await query(
      `INSERT INTO drivers (driver_number, name, name_acronym, team, season) VALUES ($1, $2, $3, 'Team', $4) RETURNING id`,
      [number, `Driver ${number} of ${season}`, `D${String(number).padStart(2, '0')}`, season]
    )
  ).rows[0].id as number;

const race = async (type: 'main' | 'sprint', days: number) =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES (2026, 6, 'Weekend GP', 'Test Circuit', 'Testland', NOW() + ($1 || ' days')::interval, $2, 'upcoming') RETURNING id`,
      [String(days), type]
    )
  ).rows[0].id as number;

before(async () => {
  await resetTestDatabase();
  user = await createTestUser();
  for (let n = 1; n <= 12; n++) drivers.push(await driver(2026, n));
  lastYear = await driver(2025, 1);
  sprintId = await race('sprint', 8);
  mainId = await race('main', 9);

  const app = express();
  app.use(express.json());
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
  server.closeAllConnections();
  server.close();
  await closeTestDatabase();
});
beforeEach(async () => {
  sent.length = 0;
  await query('DELETE FROM predictions');
  await query('DELETE FROM sprint_predictions');
});

const post = async (path: string, body: unknown) => {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
};
const main = (positions: unknown, dnfPick: unknown = drivers[11]) =>
  post('/api/predictions', { raceId: mainId, positions, dnfPick });
const sprint = (positions: unknown) => post('/api/sprint-predictions', { raceId: sprintId, positions });

const ten = () => drivers.slice(0, 10);
const eight = () => drivers.slice(0, 8);
// The same list with one slot (0-based) replaced
const swap = (list: unknown[], slot: number, value: unknown): unknown[] => list.map((id, i) => (i === slot ? value : id));

const stored = async (table: 'predictions' | 'sprint_predictions') =>
  (await query(`SELECT * FROM ${table} WHERE user_id = $1`, [user.id])).rows;

const assertRefused = async (res: { status: number; json: any }, error = BAD_POSITIONS) => {
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.equal(res.json.error, error);
  assert.equal((await stored('predictions')).length, 0, 'nothing stored');
  assert.equal((await stored('sprint_predictions')).length, 0, 'nothing stored');
  assert.equal(sent.length, 0, 'no confirmation mail');
};

// ---- main race ----

test('a_main_prediction_naming_one_driver_three_times_is_refused', async () => {
  await assertRefused(await main(swap(swap(ten(), 1, drivers[0]), 2, drivers[0])));
});

test('a_driver_written_once_as_a_number_and_once_as_text_still_counts_twice', async () => {
  await assertRefused(await main(swap(ten(), 1, String(drivers[0]))));
});

test('a_main_prediction_with_a_driver_of_another_season_is_refused', async () => {
  await assertRefused(await main(swap(ten(), 4, lastYear)));
});

test('a_main_prediction_with_an_id_no_driver_has_is_refused', async () => {
  await assertRefused(await main(swap(ten(), 4, 3_000_000_000)));
});

test('a_main_prediction_with_an_empty_position_is_refused', async () => {
  await assertRefused(await main(swap(ten(), 4, null)));
});

test('positions_that_are_not_a_list_are_refused', async () => {
  await assertRefused(await main('abcdefghij'), 'Race ID and 10 positions are required');
});

test('a_first_retirement_pick_of_another_season_is_refused', async () => {
  await assertRefused(await main(ten(), lastYear), 'Invalid DNF pick');
});

test('the_first_retirement_pick_may_repeat_a_driver_from_the_positions', async () => {
  const res = await main(ten(), drivers[0]);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const [row] = await stored('predictions');
  assert.equal(row.position_1, drivers[0]);
  assert.equal(row.dnf_pick, drivers[0]);
});

test('a_refused_change_leaves_the_saved_prediction_as_it_was', async () => {
  assert.equal((await main(ten())).status, 200);
  const res = await main(swap(ten(), 1, drivers[0]));
  assert.equal(res.status, 400);
  const [row] = await stored('predictions');
  assert.equal(row.position_2, drivers[1]);
});

// ---- sprint ----

test('a_sprint_prediction_naming_one_driver_twice_is_refused', async () => {
  await assertRefused(await sprint(swap(eight(), 7, drivers[0])));
});

test('a_sprint_prediction_with_a_driver_of_another_season_is_refused', async () => {
  await assertRefused(await sprint(swap(eight(), 0, lastYear)));
});

test('sprint_positions_that_are_not_a_list_are_refused', async () => {
  await assertRefused(await sprint('abcdefgh'), 'Race ID and 8 positions are required for sprint predictions');
});

test('a_sprint_prediction_with_eight_different_drivers_is_saved', async () => {
  const res = await sprint(eight());
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const [row] = await stored('sprint_predictions');
  assert.equal(row.position_8, drivers[7]);
});
