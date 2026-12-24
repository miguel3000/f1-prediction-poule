import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import leaderboardRoutes from '../../routes/leaderboard';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser, addPrediction } from '../../testing/testDb';
import { seedChampionSeason, addPick } from '../../testing/championSeason';
import { getRaceTotals, getSeasonTotal } from '../../services/seasonPoints';

// Champion points are part of a season's total, shown once as their own step in the season replay, and
// are not race points: the average per race leaves them out. Real routes, auth and database.

let server: Server;
let base = '';
let user: { id: number };

const get = async (path: string) => {
  const token = jwt.sign({ userId: user.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!);
  const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as any };
};

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/leaderboard', leaderboardRoutes);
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

test('champion points count once in the total and not in the average', async () => {
  await resetTestDatabase();
  const { mainId, drivers } = await seedChampionSeason(-200);
  await query(`UPDATE races SET status = 'completed'`);
  user = await createTestUser();
  await addPrediction(user.id, mainId, drivers.slice(0, 10), 40);
  await addPick(user.id);

  // picks without points (before the season freeze) change nothing
  assert.equal(await getSeasonTotal(user.id, 2027), 40);
  let history = (await get('/api/leaderboard/season-history?season=2027')).body;
  assert.equal(history.races.length, 2);

  await query('UPDATE season_picks SET driver_points = 100, team_points = 50');
  assert.equal(await getSeasonTotal(user.id, 2027), 190);
  assert.equal((await getRaceTotals([user.id], 2027)).get(user.id), 40);
  assert.equal(Number((await get('/api/leaderboard?season=2027')).body[0].total_points), 190);
  const stats = (await get('/api/leaderboard/player-stats?season=2027')).body[0];
  assert.deepEqual([stats.total_points, stats.avg_points_per_race], [190, 40]);

  history = (await get('/api/leaderboard/season-history?season=2027')).body;
  assert.deepEqual(
    [history.races.at(-1).race_type, history.races.at(-1).name, history.races.at(-1).id],
    ['champions', 'Champions', 0]
  );
  assert.equal(history.users[0].points_per_race.length, history.races.length);
  assert.equal(history.users[0].points_per_race.at(-1), 150);
});

test('a player with champions and no race has champion points and no average', async () => {
  await resetTestDatabase();
  const { mainId, drivers } = await seedChampionSeason(-200);
  await query(`UPDATE races SET status = 'completed'`);
  user = await createTestUser();
  const racer = await createTestUser();
  await addPrediction(racer.id, mainId, drivers.slice(0, 10), 30);
  await addPick(user.id);
  await query('UPDATE season_picks SET driver_points = 100');

  const stats = (await get('/api/leaderboard/player-stats?season=2027')).body.find((s: any) => s.id === user.id);
  assert.deepEqual([stats.total_points, stats.avg_points_per_race, stats.predictions_made], [100, 0, 0]);
  const history = (await get('/api/leaderboard/season-history?season=2027')).body;
  const byId = new Map<number, number[]>(history.users.map((u: any) => [u.id, u.points_per_race]));
  assert.deepEqual([byId.get(user.id)!.at(-1), byId.get(racer.id)!.at(-1)], [100, 0]);
});
