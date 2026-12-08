import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { renderSeasonRecap, sendSeasonRecapEmail, transporter, SeasonRecapMailData } from '../emailService';
import { sendSeasonRecaps, sendSeasonRecapTest, recapMailStatus, RecapMailDeps } from '../seasonRecapMail';
import { SeasonRecapError } from '../seasonRecapService';

const SEASON = 2026;
let alice: { id: number };
let bob: { id: number }; // Dutch, plays only in a group
let carol: { id: number }; // unsubscribed from announcements
let gaston: { id: number }; // the AI

type Sent = { email: string; nickname: string; language: string | null; data: SeasonRecapMailData; unsubscribeUrl?: string };
let sent: Sent[] = [];
let failFor = new Set<string>();

const deps: RecapMailDeps = {
  send: async (to, data, unsubscribeUrl) => {
    if (failFor.has(to.nickname)) return false;
    sent.push({ ...to, data, unsubscribeUrl });
    return true;
  },
};
const names = () => sent.map((s) => s.nickname);
const userIn = (url: string) => (jwt.decode(new URL(url).searchParams.get('token')!) as { userId: number }).userId;
const text = (html: string) =>
  html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

const recap = async (userId: number, rank: number | null, points: number, isAi = false) =>
  query(`INSERT INTO season_recaps (season, user_id, rank, points, is_ai, stats) VALUES ($1, $2, $3, $4, $5, $6)`, [
    SEASON, userId, rank, points, isAi, JSON.stringify({ exact: 31, winners: 7 }),
  ]);

before(async () => {
  await resetTestDatabase();
  alice = await createTestUser({ nickname: 'Alice', email: 'alice@example.invalid' });
  bob = await createTestUser({ nickname: 'Bob', playsInMain: false });
  carol = await createTestUser({ nickname: 'Carol' });
  gaston = await createTestUser({ nickname: 'Gaston Mazzacane -ai-' });
  await createTestUser({ nickname: 'Never Played' });
  await query(`UPDATE users SET language = 'nl' WHERE id = $1`, [bob.id]);
  await query(`UPDATE users SET email_opt_out = TRUE WHERE id = $1`, [carol.id]);
});
after(closeTestDatabase);

beforeEach(async () => {
  sent = [];
  failFor = new Set();
  process.env.ADMIN_EMAIL = 'admin@example.invalid';
  await query('DELETE FROM season_recap_log');
  await query('DELETE FROM season_snapshots');
  await query('INSERT INTO season_snapshots (season, players, main_races, sprint_races) VALUES ($1, 3, 23, 6)', [SEASON]);
  await recap(alice.id, 1, 746);
  await recap(bob.id, null, 300);
  await recap(carol.id, 2, 700);
  await recap(gaston.id, 3, 427, true);
});

// ---- the mail itself ----

const data: SeasonRecapMailData = { season: SEASON, rank: 1, players: 14, points: 746, exact: 31, winners: 11 };

test('the_mail_gives_the_short_version_and_one_button_to_the_recap_page', () => {
  const mail = renderSeasonRecap(data, 'Kimi <b>', 'en', 'https://example.test/unsub');
  assert.equal(mail.subject, 'Your 2026 Poule Position season');
  const t = text(mail.html);
  for (const piece of ['P1', 'of 14 players', '746', '31', '11', 'See your full recap']) {
    assert.ok(t.includes(piece), `"${piece}" is missing`);
  }
  assert.ok(mail.html.includes(`${process.env.FRONTEND_URL}/recap/2026"`), 'button link');
  assert.ok(mail.html.includes('Kimi &lt;b&gt;'), 'nickname is escaped');
  assert.ok(!mail.html.includes('Kimi <b>'));
  assert.ok(mail.html.includes('https://example.test/unsub'));
});

test('the_dutch_mail_is_dutch', () => {
  const mail = renderSeasonRecap(data, 'Kimi', 'nl');
  assert.equal(mail.subject, 'Jouw Poule Position-seizoen 2026');
  const t = text(mail.html);
  for (const piece of ['van 14 spelers', 'punten', 'Bekijk je hele overzicht']) assert.ok(t.includes(piece), piece);
  assert.ok(!t.includes('See your full recap'));
});

test('a_group_only_player_gets_no_main_poule_position', () => {
  const t = text(renderSeasonRecap({ ...data, rank: null }, 'Bob', 'en').html);
  assert.ok(!t.includes('of 14 players'));
  assert.ok(!/\bP1\b/.test(t));
  assert.ok(t.includes('746'));
});

// ---- sending ----

test('it_goes_to_everyone_with_a_recap_except_the_ai_and_the_unsubscribed', async () => {
  const result = await sendSeasonRecaps(SEASON, {}, deps);
  assert.deepEqual(names(), ['Alice', 'Bob']);
  assert.equal(result.sent, 2);
  assert.deepEqual(result.failed, []);
  assert.equal(sent[0].data.rank, 1);
  assert.equal(sent[0].data.points, 746);
  assert.equal(sent[0].data.players, 3);
  assert.equal(sent[0].data.exact, 31);
  assert.equal(sent[1].language, 'nl');
  assert.equal(userIn(sent[0].unsubscribeUrl!), alice.id);
});

test('a_second_run_sends_nothing', async () => {
  await sendSeasonRecaps(SEASON, {}, deps);
  sent = [];
  const again = await sendSeasonRecaps(SEASON, {}, deps);
  assert.equal(again.sent, 0);
  assert.deepEqual(names(), []);
});

test('a_failed_mail_is_tried_again_by_the_next_run', async () => {
  failFor.add('Alice');
  const first = await sendSeasonRecaps(SEASON, {}, deps);
  assert.deepEqual(first.failed, ['Alice']);
  failFor.clear();
  sent = [];
  await sendSeasonRecaps(SEASON, {}, deps);
  assert.deepEqual(names(), ['Alice']);
});

test('a_mail_that_was_started_but_never_confirmed_is_not_sent_again', async () => {
  await query('INSERT INTO season_recap_log (season, user_id) VALUES ($1, $2)', [SEASON, alice.id]);
  await sendSeasonRecaps(SEASON, {}, deps);
  assert.deepEqual(names(), ['Bob']);
  const status = await recapMailStatus(SEASON);
  assert.deepEqual(status.unconfirmed, ['Alice']);
});

test('only_narrows_the_list_and_names_what_it_did_not_find', async () => {
  const result = await sendSeasonRecaps(SEASON, { nicknames: ['bob', 'Nobody'] }, deps);
  assert.deepEqual(names(), ['Bob']);
  assert.deepEqual(result.unknown, ['Nobody']);
});

test('the_status_lists_who_would_get_it_without_sending', async () => {
  const status = await recapMailStatus(SEASON);
  assert.deepEqual(status.waiting, ['Alice', 'Bob']);
  assert.deepEqual(status.optedOut, ['Carol']);
  assert.equal(status.sent, 0);
  assert.deepEqual(names(), []);
});

test('nothing_goes_out_for_a_season_that_is_not_frozen', async () => {
  await assert.rejects(sendSeasonRecaps(2025, {}, deps), SeasonRecapError);
  await assert.rejects(sendSeasonRecapTest(2025, {}, deps), SeasonRecapError);
  assert.deepEqual(names(), []);
});

test('only_picks_the_exact_name_when_two_differ_by_capitals', async () => {
  const lower = await createTestUser({ nickname: 'alice' });
  await recap(lower.id, 4, 5);
  try {
    await sendSeasonRecaps(SEASON, { nicknames: ['alice'] }, deps);
    assert.deepEqual(names(), ['alice']);
    sent = [];
    const result = await sendSeasonRecaps(SEASON, { nicknames: ['ALICE'] }, deps); // could be either
    assert.deepEqual(names(), []);
    assert.deepEqual(result.unknown, ['ALICE']);
    await assert.rejects(sendSeasonRecapTest(SEASON, { as: 'ALICE' }, deps), SeasonRecapError);
  } finally {
    await query('DELETE FROM users WHERE id = $1', [lower.id]);
  }
});

test('a_failed_mail_never_writes_an_email_address_to_the_log', async () => {
  const rejected = () =>
    Object.assign(new Error("Can't send mail: 550 <alice@example.invalid> unknown"), { rejected: ['alice@example.invalid'] });
  const lines: string[] = [];
  const { error, log } = console;
  const { sendMail } = transporter;
  console.error = console.log = (...args: unknown[]) => void lines.push(require('util').format(...args));
  try {
    (transporter as any).sendMail = async () => { throw rejected(); };
    assert.equal(await sendSeasonRecapEmail('alice@example.invalid', 'Alice', 'en', data), false);
    await sendSeasonRecaps(SEASON, { nicknames: ['Alice'] }, { send: async () => { throw rejected(); } });
  } finally {
    console.error = error;
    console.log = log;
    (transporter as any).sendMail = sendMail;
  }
  assert.ok(lines.length >= 2, 'both failures are reported');
  assert.ok(!lines.join('\n').includes('alice@example.invalid'), lines.join('\n'));
});

// ---- the test mail ----

test('a_test_goes_only_to_the_owner_with_a_chosen_players_numbers', async () => {
  await sendSeasonRecapTest(SEASON, { as: 'bob', language: 'en' }, deps);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].email, 'admin@example.invalid');
  assert.equal(sent[0].nickname, 'Bob');
  assert.equal(sent[0].language, 'en');
  assert.equal(sent[0].data.points, 300);
  // An unsubscribe link like the real one, but never the player's own
  assert.notEqual(userIn(sent[0].unsubscribeUrl!), bob.id);
  assert.equal(userIn(sent[0].unsubscribeUrl!), -1);
  assert.equal((await query('SELECT 1 FROM season_recap_log')).rows.length, 0);
});

test('a_test_without_a_name_uses_the_winner', async () => {
  await sendSeasonRecapTest(SEASON, {}, deps);
  assert.equal(sent[0].nickname, 'Alice');
});

test('a_test_needs_the_owners_address_and_a_known_player', async () => {
  await assert.rejects(sendSeasonRecapTest(SEASON, { as: 'Nobody' }, deps), SeasonRecapError);
  delete process.env.ADMIN_EMAIL;
  await assert.rejects(sendSeasonRecapTest(SEASON, {}, deps), SeasonRecapError);
  assert.deepEqual(names(), []);
});
