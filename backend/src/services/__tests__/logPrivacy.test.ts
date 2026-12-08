import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import type { AddressInfo } from 'net';
import { once } from 'events';
import path from 'path';
import { format } from 'util';
import ts from 'typescript';
import express, { Request, Response } from 'express';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import * as mails from '../emailService';
import { sendLogged } from '../emailLog';
import { sendRacePreviews } from '../racePreviewService';
import { listEmailLog } from '../../controllers/adminController';
import { newsletters } from '../../newsletters';
import { errorHandler } from '../../middleware/errorHandler';

// decisions.md section 6: nickname yes, address no. The container log must not carry an email
// address, neither in a "sent" line nor through a mail error: nodemailer quotes the refused address
// in the message and again in the error's properties, all of which console.error prints.

const PLAYER = 'secret.player@example.invalid';
const ADMIN = 'secret.admin@example.invalid';
const NICK = 'Roelonso';
const ANY_ADDRESS = /@example\.invalid/;

const refused = (address: string) =>
  Object.assign(new Error(`Can't send mail - all recipients were rejected: 550 5.1.1 <${address}>: Recipient address rejected`), {
    code: 'EENVELOPE',
    rejected: [address],
    rejectedErrors: [{ recipient: address }],
  });

const accept = async () => ({});
const refuse = async (mail: { to: string | { address: string } }) => {
  throw refused(typeof mail.to === 'string' ? mail.to : mail.to.address);
};

// Runs `run` with the mail server replaced and returns everything it printed to the console
const printedBy = async (sendMail: (mail: any) => Promise<unknown>, run: () => Promise<unknown>): Promise<string> => {
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
  const consoleBefore = methods.map((m) => console[m]);
  const sendBefore = mails.transporter.sendMail;
  const lines: string[] = [];
  methods.forEach((m) => (console[m] = (...args: unknown[]) => void lines.push(format(...args))));
  (mails.transporter as any).sendMail = sendMail;
  try {
    await run();
  } finally {
    methods.forEach((m, i) => (console[m] = consoleBefore[i]));
    (mails.transporter as any).sendMail = sendBefore;
  }
  return lines.join('\n');
};

const picks = [{ driverName: 'Driver One' }];
const idea = { nickname: NICK, kind: 'idea', title: 'Title', description: '' };

const toPlayer: Record<string, () => Promise<unknown>> = {
  sendPredictionConfirmation: () => mails.sendPredictionConfirmation(PLAYER, NICK, 'Test GP', picks),
  sendProvisionalResults: () => mails.sendProvisionalResults(PLAYER, NICK, 'Test GP', [], [], 0),
  sendFinalResults: () => mails.sendFinalResults(PLAYER, NICK, 'Test GP', 0, false),
  sendRaceReminder: () => mails.sendRaceReminder(PLAYER, NICK, 'Test GP', new Date()),
  sendMissedPredictionReminder: () => mails.sendMissedPredictionReminder(PLAYER, NICK, 'Test GP', false, true),
  sendPredictionResetNotice: () => mails.sendPredictionResetNotice(PLAYER, NICK, 'Test GP', false, 'Driver One', null),
  sendPasswordReset: () => mails.sendPasswordReset(PLAYER, NICK, 'https://example.test/reset'),
  sendAutoFillNotice: () => mails.sendAutoFillNotice(PLAYER, NICK, 'Test GP', picks),
  sendResultsAreInEmail: () => mails.sendResultsAreInEmail(PLAYER, NICK, 'Test GP'),
  sendPersonalRaceResults: () => mails.sendPersonalRaceResults(PLAYER, NICK, 'Test GP', 'main', [], [], 0, 0),
  sendBroadcastEmail: () => mails.sendBroadcastEmail(PLAYER, NICK, 'Subject', 'Message'),
  sendNewsletterEmail: () => mails.sendNewsletterEmail(PLAYER, NICK, 'en', Object.values(newsletters)[0]),
  sendRacePreviewEmail: () =>
    mails.sendRacePreviewEmail(PLAYER, NICK, 'en', {
      raceName: 'Test GP', circuitId: 'none', circuitName: 'Circuit', locality: 'Town', country: 'Land',
      sessions: [], predictions: [], lockMinutes: 1,
    }),
  sendSeasonRecapEmail: () =>
    mails.sendSeasonRecapEmail(PLAYER, NICK, 'en', { season: 2026, rank: 1, players: 2, points: 3, exact: 1, winners: 1 }),
  sendWelcomeEmail: () => mails.sendWelcomeEmail(PLAYER, NICK),
};

const toAdmin: Record<string, () => Promise<unknown>> = {
  sendPitwallApproved: () => mails.sendPitwallApproved(idea),
  sendPitwallSubmitted: () => mails.sendPitwallSubmitted(idea),
  sendFlagsDigest: () =>
    mails.sendFlagsDigest(ADMIN, [
      { title: 'Document', kind: null, summary: null, facts: {}, url: '', publishedAt: new Date(), event: null, source: 'fia' },
    ]),
  sendWatcherFailureNotice: () => mails.sendWatcherFailureNotice(ADMIN, null),
  sendMemberNotice: () => mails.sendMemberNotice({ kind: 'joined', nickname: NICK, email: PLAYER, totalMembers: 1 }),
  sendResultsCheckAlert: () =>
    mails.sendResultsCheckAlert({
      raceName: 'Test GP', isSprint: false, season: 2026, mode: 'manual', action: 'hold', reason: 'reason',
      warning: null, scored: 0, driverNames: {}, sources: [], differences: [],
    }),
  sendAdminAlert: () => mails.sendAdminAlert('Subject', 'Message'),
};

const everySend = { ...toPlayer, ...toAdmin };
// These two hand a failure to their caller (services/emailLog.ts), which does the logging
const THROWS = ['sendWelcomeEmail', 'sendMemberNotice'];

before(async () => {
  await resetTestDatabase();
  process.env.ADMIN_EMAIL = ADMIN;
});
after(closeTestDatabase);

test('every_send_function_is_covered_here', () => {
  const exported = Object.entries(mails)
    .filter(([name, value]) => name.startsWith('send') && typeof value === 'function')
    .map(([name]) => name);
  assert.deepEqual(Object.keys(everySend).sort(), exported.sort());
});

test('a_mail_that_goes_out_logs_no_address', async () => {
  const leaking: string[] = [];
  for (const [name, send] of Object.entries(everySend)) {
    if (ANY_ADDRESS.test(await printedBy(accept, send))) leaking.push(name);
  }
  assert.deepEqual(leaking, []);
});

test('a_refused_mail_logs_no_address', async () => {
  const leaking: string[] = [];
  for (const [name, send] of Object.entries(everySend)) {
    const printed = await printedBy(refuse, () => send().catch((error) => assert.ok(THROWS.includes(name), error)));
    if (ANY_ADDRESS.test(printed)) leaking.push(name);
  }
  assert.deepEqual(leaking, []);
});

test('the_log_still_says_which_player_a_mail_was_for', async () => {
  const nameless: string[] = [];
  for (const [name, send] of Object.entries(toPlayer)) {
    if (!(await printedBy(accept, send)).includes(NICK)) nameless.push(`${name} (sent)`);
    if (THROWS.includes(name)) continue;
    if (!(await printedBy(refuse, send)).includes(NICK)) nameless.push(`${name} (refused)`);
  }
  assert.deepEqual(nameless, []);
});

test('a_failed_welcome_mail_still_shows_in_the_pitlane_and_leaves_no_address_in_the_log', async () => {
  const user = await createTestUser({ nickname: NICK, email: PLAYER });

  const printed = await printedBy(refuse, () => sendLogged('welcome', user.id, PLAYER, { nickname: NICK }));

  assert.doesNotMatch(printed, ANY_ADDRESS);
  assert.match(printed, /Email \(welcome, log #\d+\) failed:.*550 5\.1\.1 <\[address\]>/);
  let rows: any[] = [];
  await listEmailLog({} as Request, { json: (body: any[]) => (rows = body) } as unknown as Response);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].nickname, NICK);
  assert.equal(rows[0].status, 'failed');
  assert.equal(rows[0].attempts, 1);
  assert.match(rows[0].last_error, /Recipient address rejected/);
  assert.doesNotMatch(JSON.stringify(rows), ANY_ADDRESS);
});

test('a_race_preview_that_throws_is_logged_by_nickname', async () => {
  await query(`DELETE FROM users`);
  await createTestUser({ nickname: NICK, email: PLAYER });
  await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
     VALUES (2026, 5, 'Due Grand Prix', 'Circuit', 'Land', (NOW() AT TIME ZONE 'UTC') + INTERVAL '72 hours', 'main', 'upcoming')`
  );

  const printed = await printedBy(accept, () =>
    sendRacePreviews({
      getCalendar: async () => [
        {
          season: '2026', round: '5', raceName: 'Due Grand Prix',
          Circuit: { circuitId: 'none', circuitName: 'Circuit', Location: { locality: 'Town', country: 'Land' } },
          date: '2026-11-22', time: '04:00:00Z',
        },
      ],
      send: async (to) => {
        throw refused(to.email);
      },
    })
  );

  assert.match(printed, new RegExp(`Race weekend preview failed for ${NICK}`));
  assert.doesNotMatch(printed, ANY_ADDRESS);
});

// Two ways an address reaches the log without any mail being involved

test('a_database_error_that_quotes_an_address_is_masked_for_the_caller_too', async () => {
  await query('DELETE FROM users');
  await createTestUser({ email: PLAYER });
  let caught: any;

  // What the second of two sign-ups racing each other runs into
  const printed = await printedBy(accept, () =>
    query('INSERT INTO users (nickname, email, password_hash) VALUES ($1, $2, $3)', ['second', PLAYER, 'x']).catch((error) => {
      caught = error;
      console.error('Password registration error:', error); // what the controller does with it
    })
  );

  assert.doesNotMatch(printed, ANY_ADDRESS);
  assert.match(printed, /Key \(email\)=\(\[address\]\) already exists/);
  // Callers tell errors apart by these, so they have to survive
  assert.equal(caught.code, '23505');
  assert.equal(caught.constraint, 'users_email_key');
});

// A small app with the same parser and the same last error handler as server.ts
const posting = async (bodies: string[]): Promise<{ statuses: number[]; printed: string }> => {
  const app = express();
  app.use(express.json());
  app.post('/boom', () => {
    throw new Error('something broke');
  });
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const statuses: number[] = [];
  const printed = await printedBy(accept, async () => {
    for (const body of bodies) {
      const path = body ? '/api/auth/login-password' : '/boom';
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body || '{}',
      });
      statuses.push(response.status);
    }
  });
  server.close();
  return { statuses, printed };
};

test('an_unreadable_request_body_is_logged_without_its_contents', async () => {
  const password = 'made-up-secret-value';

  const { statuses, printed } = await posting([
    `{"email":"${PLAYER}","password":"${password}",}`, // the parser keeps the whole body on the error
    `{"password": ${password}}`, // and for some mistakes quotes a piece of it in the message
  ]);

  assert.deepEqual(statuses, [400, 400]);
  assert.doesNotMatch(printed, ANY_ADDRESS);
  assert.ok(!printed.includes(password.slice(0, 6)), printed);
  assert.match(printed, /Unreadable request body: POST \/api\/auth\/login-password entity\.parse\.failed/);
});

test('any_other_server_error_is_still_logged_in_full', async () => {
  const { statuses, printed } = await posting(['']);

  assert.deepEqual(statuses, [500]);
  assert.match(printed, /Error: Error: something broke\s+at /);
});

// The catch blocks around the send calls (cron scripts, final results) cannot be reached from a
// test, because the send functions swallow their own errors. So the source is read instead: no
// console call may be handed an address or a mail error unless it goes through the masking helpers.
const ADDRESS_VALUE = /^(email|newEmail|adminEmail|account_email|emailError|mailError)$/;
const MASK = /^(maskAddresses|maskedError)$/;
const SRC = path.resolve(__dirname, '../../../src');

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
    return full.endsWith('.ts') ? [full] : [];
  });

const readsAddress = (node: ts.Node): boolean => {
  if (ts.isCallExpression(node) && MASK.test(node.expression.getText())) return false;
  if (ts.isIdentifier(node)) return ADDRESS_VALUE.test(node.text);
  return !!ts.forEachChild(node, (child) => readsAddress(child) || undefined);
};

test('no_console_call_in_the_backend_is_handed_an_address', () => {
  const found: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.getText().startsWith('console.') && node.arguments.some(readsAddress)) {
        found.push(`${path.relative(SRC, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.deepEqual(found, []);
});
