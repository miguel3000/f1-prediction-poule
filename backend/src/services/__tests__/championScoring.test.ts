import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser, addPrediction } from '../../testing/testDb';
import { seedChampionSeason, addPick } from '../../testing/championSeason';
import { championReport, findChampions, matchChampionDriver, scoreChampions } from '../championScoring';
import { computeSeason, freezeSeason } from '../seasonRecapService';
import { sendSeasonRecapTest } from '../seasonRecapMail';
import { transporter } from '../emailService';
import { getSeasonTotal } from '../seasonPoints';
import type { FinalStandings } from '../jolpiService';

// What the champion picks pay, decided at the season freeze: matched against the final standings, paid
// once, and refused rather than guessed when the standings or the names do not fit.

after(closeTestDatabase);

const GRID = [
  { name: 'Kimi ANTONELLI', name_acronym: 'ANT' },
  { name: 'Lando NORRIS', name_acronym: 'NOR' },
  { name: 'Mick SCHUMACHER', name_acronym: 'MSC' },
  { name: 'Ralf SCHUMACHER', name_acronym: 'RSC' },
];

test('the champion is found however the source spells the name', () => {
  assert.equal(matchChampionDriver({ givenName: 'Andrea Kimi', familyName: 'Antonelli', code: 'ANT' }, GRID), 'Kimi ANTONELLI');
  assert.equal(matchChampionDriver({ givenName: 'Ralf', familyName: 'Schumacher', code: 'RSC' }, GRID), 'Ralf SCHUMACHER');
  assert.equal(matchChampionDriver({ givenName: 'X', familyName: 'Schumacher' }, GRID), null);
  assert.equal(matchChampionDriver({ givenName: 'Max', familyName: 'Verstappen', code: 'VER' }, GRID), null);
});

const standings = (round = 1) => async (): Promise<FinalStandings> => ({
  driverRound: round,
  teamRound: round,
  teamId: 'mercedes',
  driver: {
    driverId: 'antonelli',
    permanentNumber: '12',
    code: 'ANT',
    givenName: 'Andrea Kimi',
    familyName: 'Antonelli',
    nationality: 'Italian',
  },
});

// Round 1 of 2027 over: a scored 40 in the race, b 30, onlyPick only picked champions.
const finishedSeason = async () => {
  await resetTestDatabase();
  const { sprintId, mainId, drivers } = await seedChampionSeason(-200);
  await query(`UPDATE races SET status = 'completed'`);
  await query('INSERT INTO race_results (race_id, driver_id, position, points) VALUES ($1, $2, 1, 25)', [mainId, drivers[0]]);
  await query('INSERT INTO sprint_results (race_id, driver_id, position, points) VALUES ($1, $2, 1, 8)', [sprintId, drivers[0]]);
  const a = await createTestUser({ nickname: 'Ann' });
  const b = await createTestUser({ nickname: 'Bo' });
  const onlyPick = await createTestUser({ nickname: 'OnlyPick' });
  await addPrediction(a.id, mainId, drivers.slice(0, 10), 40);
  await addPrediction(b.id, mainId, drivers.slice(0, 10), 30);
  await addPick(a.id, 'Kimi ANTONELLI', 'mercedes');
  await addPick(b.id, 'Lando NORRIS', 'mercedes');
  await addPick(onlyPick.id, 'Kimi ANTONELLI', 'mclaren');
  return { a, b, onlyPick };
};

const points = (id: number) => getSeasonTotal(id, 2027);
const snapshots = async () => (await query('SELECT COUNT(*)::int AS n FROM season_snapshots')).rows[0].n;

test('the freeze pays both champions once', async () => {
  const { a, b, onlyPick } = await finishedSeason();
  const snap = await freezeSeason(2027, { standings: standings() });
  assert.deepEqual([await points(a.id), await points(b.id), await points(onlyPick.id)], [190, 80, 100]);

  const winner = snap.players.find((p) => p.userId === a.id)!;
  assert.deepEqual([winner.points, winner.rank], [190, 1]);
  assert.deepEqual(winner.stats.champion, { driver: 'Kimi ANTONELLI', team: 'Mercedes', driverPoints: 100, teamPoints: 50 });
  assert.deepEqual(
    [winner.stats.climb.at(-1)!.champions, winner.stats.climb.at(-1)!.race_name, winner.stats.climb.at(-1)!.rank],
    [true, 'Champions', 1]
  );

  const only = snap.players.find((p) => p.userId === onlyPick.id)!;
  assert.deepEqual([only.points, only.rank, only.stats.predictions, only.stats.average], [100, 2, { main: 0, sprint: 0 }, null]);
  assert.equal(only.stats.climb.length, 1);
});

test('a second freeze replaces the champion points', async () => {
  const { a, b, onlyPick } = await finishedSeason();
  await freezeSeason(2027, { standings: standings() });
  await freezeSeason(2027, { replace: true, champion: { driver: ['Lando NORRIS'], team: 'mclaren' } });
  assert.deepEqual([await points(a.id), await points(b.id), await points(onlyPick.id)], [40, 130, 50]);
});

test('standings that are a round behind refuse the freeze and write nothing', async () => {
  const { a } = await finishedSeason();
  await assert.rejects(freezeSeason(2027, { standings: standings(0) }), /stop at round 0 of 1/);
  assert.equal(await points(a.id), 40);
  assert.equal(await snapshots(), 0);
});

test('standings that cannot be read point at the flags and write nothing', async () => {
  await finishedSeason();
  const down = async (): Promise<FinalStandings> => {
    throw new Error('timeout');
  };
  await assert.rejects(freezeSeason(2027, { standings: down }), /timeout.*--champion-driver/s);
  assert.equal(await snapshots(), 0);
});

test('a pick stored under an older spelling refuses the freeze instead of paying nothing', async () => {
  const { a } = await finishedSeason();
  // the driver sync respelled him and dropped the old row; the picks still carry the old name
  await query(`UPDATE drivers SET name = 'Andrea Kimi ANTONELLI' WHERE name = 'Kimi ANTONELLI'`);
  await assert.rejects(freezeSeason(2027, { standings: standings() }), /Kimi ANTONELLI.*--champion-driver/s);
  assert.equal(await snapshots(), 0);
  await freezeSeason(2027, { standings: standings(), champion: { driver: ['Andrea Kimi ANTONELLI', 'Kimi ANTONELLI'] } });
  assert.equal(await points(a.id), 190);
});

test('a name or team on a flag that fits nothing refuses the freeze', async () => {
  await finishedSeason();
  await assert.rejects(
    freezeSeason(2027, { standings: standings(), champion: { driver: ['Lando Noris'] } }),
    /Lando Noris.*--champion-driver/s
  );
  await assert.rejects(
    freezeSeason(2027, { standings: standings(), champion: { team: 'brawn' } }),
    /brawn.*--champion-team/s
  );
  assert.equal(await snapshots(), 0);
});

test('a dry run stores nothing', async () => {
  const { a } = await finishedSeason();
  const report = await championReport(2027, {}, standings());
  assert.match(report.lines.join('\n'), /Andrea Kimi Antonelli.*Kimi ANTONELLI/);
  assert.match(report.lines.join('\n'), /Kimi ANTONELLI: 2/);
  const snap = await computeSeason(2027, report.scores);
  assert.equal(snap.players.find((p) => p.userId === a.id)!.points, 190);
  assert.deepEqual(await scoreChampions(2027, await findChampions(2027, {}, standings())), report.scores);
  assert.equal(await points(a.id), 40);
});

test('before the deadline the dry run names no pick', async () => {
  await resetTestDatabase();
  await seedChampionSeason(24);
  const player = await createTestUser();
  await addPick(player.id, 'Kimi ANTONELLI', 'mercedes');
  const report = await championReport(2027, {}, standings());
  assert.equal(report.scores, undefined);
  assert.doesNotMatch(report.lines.join('\n'), /ANTONELLI|mercedes/i);
  const snap = await computeSeason(2027);
  assert.deepEqual(snap.players, []);
});

test('a season without picks freezes without asking Jolpi', async () => {
  await finishedSeason();
  await query('DELETE FROM season_picks');
  const snap = await freezeSeason(2027, {
    standings: async () => {
      throw new Error('asked');
    },
  });
  assert.equal(snap.players.length, 2);
  assert.ok(snap.players.every((p) => p.stats.champion === undefined && !p.stats.climb.some((c) => c.champions)));
});

test('the recap mail of a pick-only player has no blanks', async () => {
  await finishedSeason();
  await freezeSeason(2027, { standings: standings() });
  const { sendMail } = transporter;
  const bodies: string[] = [];
  (transporter as any).sendMail = async (mail: any) => {
    bodies.push(mail.html);
  };
  try {
    for (const language of ['en', 'nl']) await sendSeasonRecapTest(2027, { as: 'OnlyPick', language });
  } finally {
    (transporter as any).sendMail = sendMail;
  }
  assert.equal(bodies.length, 2);
  for (const html of bodies) assert.doesNotMatch(html.replace(/<style[\s\S]*?<\/style>/g, ''), /\bnull\b|NaN|undefined/);
});
