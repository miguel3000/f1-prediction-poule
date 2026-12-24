import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

// A fake mail transport, installed before anything imports the email service.
(nodemailer as any).createTransport = () => ({ use: () => {}, sendMail: async () => {} });
/* eslint-disable @typescript-eslint/no-var-requires */
const predictionRoutes = require('../../routes/predictions').default;
const sprintRoutes = require('../../routes/sprintPredictions').default;
const { query } = require('../../config/database');
const { resetTestDatabase, closeTestDatabase, createTestUser } = require('../../testing/testDb');
const { seedChampionSeason, addPick } = require('../../testing/championSeason');
const { setChampionSwitch } = require('../../services/championWindow');

// While the champion pick is open, a race prediction needs the champions first. Nobody who is too late
// for the champions is ever kept from a race. Real routes, auth and database.

let server: Server;
let base = '';
let user: { id: number };
let drivers: number[] = [];

const post = (path: string, body: unknown) =>
  fetch(base + path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt.sign({ userId: user.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
const mainPick = (raceId: number) => ({ raceId, positions: drivers.slice(0, 10), dnfPick: drivers[10] });
const sprintPick = (raceId: number) => ({ raceId, positions: drivers.slice(0, 8) });

const seed = async (hoursToSprint: number): Promise<{ sprintId: number; mainId: number }> => {
  await resetTestDatabase();
  const season = await seedChampionSeason(hoursToSprint);
  drivers = season.drivers;
  user = await createTestUser();
  return season;
};

before(async () => {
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
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeTestDatabase();
});

test('while the window is open both endpoints ask for champions first', async () => {
  const { sprintId, mainId } = await seed(24);
  await setChampionSwitch(2027);
  for (const res of [
    await post('/api/sprint-predictions', sprintPick(sprintId)),
    await post('/api/predictions', mainPick(mainId)),
  ]) {
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as any).error, 'Pick your champions first');
  }
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM predictions')).rows[0].n, 0);
  await addPick(user.id);
  assert.equal((await post('/api/sprint-predictions', sprintPick(sprintId))).status, 200);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
});

test('switched off, or for another season, nothing is asked', async () => {
  const { mainId } = await seed(24);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
  await setChampionSwitch(2028);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
});

test('a late player is never blocked', async () => {
  const { mainId } = await seed(-1); // sprint locked, Grand Prix tomorrow
  await setChampionSwitch(2027);
  assert.equal((await post('/api/predictions', mainPick(mainId))).status, 200);
});

test('switching on mid-window keeps a saved sprint and asks at the next save', async () => {
  const { sprintId } = await seed(24);
  assert.equal((await post('/api/sprint-predictions', sprintPick(sprintId))).status, 200);
  await setChampionSwitch(2027);
  assert.equal((await post('/api/sprint-predictions', sprintPick(sprintId))).status, 400);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM sprint_predictions')).rows[0].n, 1);
});
