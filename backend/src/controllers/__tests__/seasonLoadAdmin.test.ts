import test, { before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { authenticateAdmin } from '../../middleware/adminAuth';
import { syncRaces, getQualifyingOrder } from '../raceController';
import { syncDrivers } from '../driverController';
import { f1Cache } from '../../utils/cache';

// Pitlane "Sync Race Calendar" and "Sync Drivers" for a season that Jolpi has not published yet, with
// the outbound calls to OpenF1 and Jolpi faked and everything else (routes, auth, database) real.

const THIS_YEAR = new Date().getUTCFullYear();
const NEXT = THIS_YEAR + 1;
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

const meeting = (key: number, name: string, offsetDays: number, year: number) => ({
  meeting_key: key, meeting_name: name, meeting_official_name: name, location: 'X',
  country_name: `${name} Land`, circuit_short_name: `${name} Circuit`, date_start: iso(offsetDays), year, is_cancelled: false,
});
const session = (key: number, meetingKey: number, name: string, offsetDays: number) => ({
  session_key: key, session_name: name, date_start: iso(offsetDays), date_end: iso(offsetDays + 0.08), meeting_key: meetingKey,
});
const grid = Array.from({ length: 20 }, (_, i) => ({
  driver_number: i + 1, full_name: `Driver Number${i + 1}`, name_acronym: `D${String(i + 1).padStart(2, '0')}`,
  team_name: 'Team A', country_code: null, session_key: 1, headshot_url: null,
}));

// What the fake OpenF1 knows. `jolpiRaces` is what the fake Jolpi lists for any season.
let openF1: { meetings: Record<number, any[]>; sessions: Record<number, any[]>; drivers: Record<number, any[]> };
let jolpiRaces: any[] = [];
const realGet = axios.get;
const notFound = () => Object.assign(new Error('Request failed with status code 404'), { isAxiosError: true, response: { status: 404, data: { detail: 'No results found.' } } });

const fakeNetwork = () => {
  (axios as any).get = async (url: string, config?: { params?: Record<string, number> }) => {
    if (url.includes('openf1')) {
      const year = config?.params?.year;
      const rows = url.endsWith('/meetings') ? openF1.meetings[year!]
        : url.endsWith('/sessions') ? openF1.sessions[year!]
        : url.endsWith('/drivers') ? openF1.drivers[config!.params!.session_key]
        : undefined;
      if (!rows || rows.length === 0) throw notFound();
      return { data: rows };
    }
    if (url.endsWith('/drivers.json')) return { data: { MRData: { DriverTable: { Drivers: [] } } } };
    if (url.endsWith('/driverStandings.json')) return { data: { MRData: { StandingsTable: { StandingsLists: [] } } } };
    return { data: { MRData: { RaceTable: { Races: jolpiRaces } } } };
  };
};

let server: Server;
let base = '';
let admin: { id: number };
const token = (u: { id: number }) => jwt.sign({ userId: u.id, email: 'x@example.invalid' }, process.env.JWT_SECRET!);
const post = (path: string) =>
  fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${token(admin)}` } });

before(async () => {
  await resetTestDatabase();
  admin = await createTestUser({ nickname: 'Boss', isAdmin: true, email: 'boss@example.invalid' } as any);
  const app = express();
  app.use(express.json());
  app.post('/sync-calendar', authenticateAdmin, syncRaces);
  app.post('/sync-drivers', authenticateAdmin, syncDrivers);
  app.get('/races/:id/qualifying', getQualifyingOrder);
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
  jolpiRaces = [];
  openF1 = {
    meetings: {
      [THIS_YEAR]: [meeting(10, 'Last Grand Prix', -20, THIS_YEAR)],
      [NEXT]: [
        meeting(20, 'Pre-Season Testing', 60, NEXT),
        meeting(21, 'Opening Grand Prix', 90, NEXT),
        meeting(22, 'Second Grand Prix', 97, NEXT),
      ],
    },
    sessions: {
      [THIS_YEAR]: [session(101, 10, 'Race', -19)],
      [NEXT]: [
        session(201, 20, 'Day 1', 60),
        session(211, 21, 'Qualifying', 91), session(212, 21, 'Sprint', 91.5), session(213, 21, 'Race', 92),
        session(221, 22, 'Qualifying', 98), session(222, 22, 'Race', 99),
      ],
    },
    drivers: { 101: grid },
  };
  fakeNetwork();
  await query('DELETE FROM races');
  await query('DELETE FROM drivers');
});
afterEach(() => {
  (axios as any).get = realGet;
});

// ---- Sync Race Calendar -----------------------------------------------------------------------

test('a_season_jolpi_has_not_published_is_loaded_from_openf1_and_the_message_says_so', async () => {
  const res = await post(`/sync-calendar?season=${NEXT}`);
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.source, 'openf1');
  assert.equal(body.mainRaces, 2);
  assert.equal(body.totalWithSprints, 3);
  assert.match(body.message, /OpenF1/);
  assert.match(body.message, /Jolpi/);
  const rows = (await query(`SELECT round, race_type, race_name FROM races WHERE season = $1 ORDER BY round, race_type`, [NEXT])).rows;
  assert.deepEqual(rows.map((r: any) => [r.round, r.race_type, r.race_name]), [
    [1, 'main', 'Opening Grand Prix'],
    [1, 'sprint', 'Opening Grand Prix Sprint'],
    [2, 'main', 'Second Grand Prix'],
  ]);
});

test('once_the_site_has_the_calendar_the_next_race_is_round_one_with_its_sprint', async () => {
  await post(`/sync-calendar?season=${NEXT}`);
  const next = (await query(`SELECT season, round FROM races WHERE race_date > NOW() AND status = 'upcoming' ORDER BY race_date LIMIT 1`)).rows[0];
  assert.deepEqual([next.season, next.round], [NEXT, 1]);
});

test('jolpi_still_wins_when_it_has_the_season', async () => {
  jolpiRaces = [{
    season: String(NEXT), round: '1', raceName: 'Official Grand Prix',
    Circuit: { circuitId: 'c', circuitName: 'Official Circuit', Location: { locality: 'L', country: 'Official Land' } },
    date: iso(92).slice(0, 10), time: '15:00:00Z',
  }];
  const body: any = await (await post(`/sync-calendar?season=${NEXT}`)).json();
  assert.equal(body.source, 'jolpi');
  assert.equal(body.message, 'Races synchronized successfully');
  const row = (await query(`SELECT race_name FROM races WHERE season = $1`, [NEXT])).rows[0];
  assert.equal(row.race_name, 'Official Grand Prix');
});

test('no_calendar_anywhere_is_a_clear_404_and_stores_nothing', async () => {
  openF1.meetings[NEXT] = [];
  const res = await post(`/sync-calendar?season=${NEXT}`);
  assert.equal(res.status, 404);
  assert.match(((await res.json()) as any).error, /No \d{4} race calendar yet/);
  assert.equal((await query(`SELECT 1 FROM races`)).rows.length, 0);
});

test('a_weekend_openf1_has_no_race_session_for_stops_the_load_and_stores_nothing', async () => {
  openF1.sessions[NEXT] = openF1.sessions[NEXT].filter((s) => !(s.meeting_key === 22 && s.session_name === 'Race'));
  const res = await post(`/sync-calendar?season=${NEXT}`);
  assert.equal(res.status, 502);
  assert.match(((await res.json()) as any).error, /Second Grand Prix/);
  assert.equal((await query(`SELECT 1 FROM races`)).rows.length, 0, 'half a calendar would renumber the rounds');
});

// ---- Sync Drivers -----------------------------------------------------------------------------

test('a_season_that_has_not_started_gets_last_seasons_drivers_as_a_provisional_roster', async () => {
  const res = await post(`/sync-drivers?season=${NEXT}`);
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.source, 'carried_over');
  assert.equal(body.fromSeason, THIS_YEAR);
  assert.equal(body.driversCount, 20);
  assert.match(body.message, /provisional/);
  assert.match(body.message, /again after the first practice/);
  assert.equal((await query(`SELECT 1 FROM drivers WHERE season = $1`, [NEXT])).rows.length, 20);
});

test('after_both_syncs_the_prediction_screen_offers_every_carried_over_driver_for_round_one', async () => {
  await post(`/sync-calendar?season=${NEXT}`);
  await post(`/sync-drivers?season=${NEXT}`);
  const round1 = (await query(`SELECT id FROM races WHERE season = $1 AND round = 1 AND race_type = 'main'`, [NEXT])).rows[0].id;
  const res = await fetch(`${base}/races/${round1}/qualifying`);
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.source, 'championship', 'no qualifying and no earlier race yet: every driver of the season');
  assert.equal(body.drivers.length, 20);
  const sprint = (await query(`SELECT id FROM races WHERE season = $1 AND round = 1 AND race_type = 'sprint'`, [NEXT])).rows[0].id;
  assert.equal(((await (await fetch(`${base}/races/${sprint}/qualifying`)).json()) as any).drivers.length, 20);
});

test('a_carried_over_roster_does_not_put_back_last_seasons_car_number', async () => {
  await query(
    `INSERT INTO drivers (driver_number, name, team, season) VALUES (99, 'Driver Number1', 'Team A', $1)`,
    [NEXT]
  );
  const res = await post(`/sync-drivers?season=${NEXT}`);
  assert.equal(res.status, 200);
  const rows = (await query(`SELECT driver_number FROM drivers WHERE season = $1 AND name = 'Driver Number1'`, [NEXT])).rows;
  assert.deepEqual(rows.map((r: any) => r.driver_number), [99]);
});

test('no_drivers_anywhere_is_a_clear_404', async () => {
  openF1.drivers = {};
  const res = await post(`/sync-drivers?season=${NEXT}`);
  assert.equal(res.status, 404);
  assert.match(((await res.json()) as any).error, /No \d{4} drivers yet/);
});
