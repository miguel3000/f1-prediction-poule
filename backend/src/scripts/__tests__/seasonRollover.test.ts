import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'net';
import path from 'path';
import { spawn } from 'child_process';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser, seedSeason, addPrediction } from '../../testing/testDb';

// The cron scripts work on whichever race is in their time window, also in a season that has not
// started yet. A copied prediction never crosses seasons: driver rows are per season, so a pick of
// last year can never match a result. Run for real against the test database, with a mail server
// that only collects what the scripts send.

const mails: string[] = [];
const sockets = new Set<net.Socket>();
const smtp = net.createServer((socket) => {
  sockets.add(socket);
  let inData = false;
  let buffer = '';
  let message = '';
  socket.on('error', () => undefined);
  socket.write('220 test\r\n');
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (inData) {
        if (line !== '.') {
          message += `${line}\n`;
          continue;
        }
        mails.push(message.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
        message = '';
        inData = false;
        socket.write('250 ok\r\n');
      } else if (/^DATA/i.test(line)) {
        inData = true;
        socket.write('354 go\r\n');
      } else if (/^QUIT/i.test(line)) {
        socket.end('221 bye\r\n');
      } else {
        socket.write('250 ok\r\n');
      }
    }
  });
});

// Not spawnSync: that would block the mail server this process is running
const run = async (script: string) => {
  const child = spawn('node', [path.join(__dirname, '..', `${script}.js`)], {
    env: {
      ...process.env,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String((smtp.address() as net.AddressInfo).port),
      SMTP_SECURE: 'false',
      SMTP_USER: 'test',
      SMTP_PASS: 'test',
      EMAIL_FROM: 'poule@example.invalid',
    },
  });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const status = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(status, 0, `${script} failed: ${output}`);
};

const mailTo = (email: string) => mails.filter((m) => m.includes(email));

let drivers2026: number[] = [];
const drivers2027: number[] = [];
let race2026 = 0;
let sprint2026 = 0;

before(async () => {
  await resetTestDatabase();
  const season = await seedSeason();
  drivers2026 = season.driverIds;
  race2026 = season.pastRaceId;
  sprint2026 = season.pastSprintId;
  for (let n = 1; n <= 10; n++) {
    const d = await query(
      `INSERT INTO drivers (driver_number, name, name_acronym, team, season) VALUES ($1, $2, $3, 'Team', 2027) RETURNING id`,
      [n, `New Driver ${n}`, `N${String(n).padStart(2, '0')}`]
    );
    drivers2027.push(d.rows[0].id);
  }
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
});
after(async () => {
  sockets.forEach((s) => s.destroy());
  smtp.close();
  await closeTestDatabase();
});

// A race of 2027 starting this many seconds from now (negative: already run)
const addRace2027 = async (round: number, type: 'main' | 'sprint', startsInSeconds: number): Promise<number> =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES (2027, $1, $2, 'Test Circuit', 'Testland', NOW() + ($3 || ' seconds')::interval, $4, $5) RETURNING id`,
      [round, `Round ${round} ${type}`, String(startsInSeconds), type, startsInSeconds < -3600 ? 'completed' : 'upcoming']
    )
  ).rows[0].id as number;

const JUST_LOCKED = 30; // the copy window is 1 to 10 minutes after the lock, one minute before the start
const IN_AN_HOUR = 60 * 60; // the reminder window is 55 to 65 minutes before the start
const LAST_WEEK = -7 * 24 * 60 * 60;

const player = async (language: 'en' | 'nl' = 'en') => {
  const email = `rollover-${Math.random().toString(36).slice(2, 10)}@example.invalid`;
  const user = await createTestUser({ email });
  await query('UPDATE users SET language = $1 WHERE id = $2', [language, user.id]);
  return { id: user.id, email };
};

const picksFor = async (table: 'predictions' | 'sprint_predictions', userId: number, raceId: number) =>
  (await query(`SELECT * FROM ${table} WHERE user_id = $1 AND race_id = $2`, [userId, raceId])).rows;

const clear2027 = async () => {
  await query('DELETE FROM races WHERE season = 2027');
  await query('DELETE FROM users');
  mails.length = 0;
};

test('nothing_is_copied_from_the_season_before', async () => {
  await clear2027();
  const veteran = await player();
  await addPrediction(veteran.id, race2026, drivers2026, 40, drivers2026[3]);
  await addPrediction(veteran.id, sprint2026, drivers2026, 20);
  const main = await addRace2027(1, 'main', JUST_LOCKED);
  const sprint = await addRace2027(1, 'sprint', JUST_LOCKED);

  await run('copyMissingPredictions');

  assert.equal((await picksFor('predictions', veteran.id, main)).length, 0);
  assert.equal((await picksFor('sprint_predictions', veteran.id, sprint)).length, 0);
  assert.equal(mailTo(veteran.email).length, 0, 'no auto-fill notice either');
});

test('a_player_who_forgot_gets_this_seasons_last_prediction_copied_in', async () => {
  await clear2027();
  const veteran = await player();
  await addPrediction(veteran.id, race2026, drivers2026, 40, drivers2026[3]);
  const first = await addRace2027(1, 'main', LAST_WEEK);
  await addPrediction(veteran.id, first, drivers2027, 30, drivers2027[4]);
  const second = await addRace2027(2, 'main', JUST_LOCKED);
  const sprint = await addRace2027(2, 'sprint', JUST_LOCKED);

  await run('copyMissingPredictions');

  const [copied] = await picksFor('predictions', veteran.id, second);
  assert.equal(copied.position_1, drivers2027[0]);
  assert.equal(copied.dnf_pick, drivers2027[4]);
  // The sprint has no earlier sprint of this season, so the main pick of this season counts
  const [copiedSprint] = await picksFor('sprint_predictions', veteran.id, sprint);
  assert.equal(copiedSprint.position_1, drivers2027[0]);
  assert.equal(copiedSprint.position_8, drivers2027[7]);
});

test('the_reminder_only_promises_a_copy_that_will_happen', async () => {
  await clear2027();
  const veteran = await player();
  const dutchVeteran = await player('nl');
  const regular = await player();
  await addPrediction(veteran.id, race2026, drivers2026, 40);
  await addPrediction(dutchVeteran.id, race2026, drivers2026, 40);
  const first = await addRace2027(1, 'main', LAST_WEEK);
  await addPrediction(regular.id, first, drivers2027, 30);
  const second = await addRace2027(2, 'main', IN_AN_HOUR);

  await run('sendMissedPredictionReminders');

  const [toVeteran] = mailTo(veteran.email);
  assert.match(toVeteran, /no earlier prediction we can copy in/);
  assert.doesNotMatch(toVeteran, /will be copied in/);
  const [toDutch] = mailTo(dutchVeteran.email);
  assert.match(toDutch, /geen eerdere voorspelling die we voor deze race kunnen overnemen/);
  const [toRegular] = mailTo(regular.email);
  assert.match(toRegular, /will be copied in/);
  assert.doesNotMatch(toRegular, /no earlier prediction/);
  const row = await query('SELECT reminder_sent FROM races WHERE id = $1', [second]);
  assert.equal(row.rows[0].reminder_sent, true);
});

test('no_copy_is_promised_when_the_last_pick_has_a_driver_who_is_not_racing', async () => {
  await clear2027();
  const regular = await player();
  const first = await addRace2027(1, 'main', LAST_WEEK);
  await addPrediction(regular.id, first, drivers2027, 30);
  await addRace2027(2, 'main', IN_AN_HOUR);
  await query('INSERT INTO driver_exclusions (season, round, driver_id) VALUES (2027, 2, $1)', [drivers2027[0]]);

  await run('sendMissedPredictionReminders');

  assert.match(mailTo(regular.email)[0], /no earlier prediction we can copy in/);
  await query('DELETE FROM driver_exclusions WHERE season = 2027');
});
