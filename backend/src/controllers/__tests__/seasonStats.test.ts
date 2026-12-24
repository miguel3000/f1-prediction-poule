import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { getSeasonStats } from '../statsController';

let server: Server;
let base = '';

const race = async (season: number, raceType: 'main' | 'sprint') =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES ($1, 1, 'R', 'C', 'T', make_timestamp($1, 3, 14, 15, 0, 0), $2, 'upcoming') RETURNING id`,
      [season, raceType]
    )
  ).rows[0].id;

before(async () => {
  await resetTestDatabase();
  const one = await createTestUser();
  const two = await createTestUser();
  // Two main picks and one sprint pick in the old season, one main pick in the new one
  const oldMain = await race(2026, 'main');
  const oldSprint = await race(2026, 'sprint');
  const newMain = await race(2027, 'main');
  await query('INSERT INTO predictions (user_id, race_id) VALUES ($1, $2), ($3, $2)', [one.id, oldMain, two.id]);
  await query('INSERT INTO sprint_predictions (user_id, race_id) VALUES ($1, $2)', [one.id, oldSprint]);
  await query('INSERT INTO predictions (user_id, race_id) VALUES ($1, $2)', [one.id, newMain]);

  const app = express();
  app.get('/stats/season', getSeasonStats);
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

const predictionsOf = async (season: number) =>
  ((await (await fetch(`${base}/stats/season?season=${season}`)).json()) as any).predictions;

test('a_seasons_statistics_count_only_the_predictions_of_that_season', async () => {
  assert.deepEqual(await predictionsOf(2027), { main_predictions: '1', sprint_predictions: '0' });
  assert.deepEqual(await predictionsOf(2026), { main_predictions: '2', sprint_predictions: '1' });
});
