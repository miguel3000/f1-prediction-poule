import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRecapArgs } from '../seasonRecapArgs';

// The script mails real players, so anything it does not fully understand must stop it.

const parse = (line: string[]) => parseRecapArgs(['--season', '2026', ...line]);
const refused = (line: string[], why: RegExp) => assert.throws(() => parse(line), why, line.join(' '));

test('the_four_commands_are_understood', () => {
  assert.deepEqual(parse([]), { season: 2026, action: 'dry-run' });
  assert.deepEqual(parse(['--freeze']), { season: 2026, action: 'freeze', replace: false });
  assert.deepEqual(parse(['--freeze', '--replace']), { season: 2026, action: 'freeze', replace: true });
  assert.deepEqual(parse(['--test', '--as', 'Kimi Raikkonen', '--lang', 'nl']), {
    season: 2026, action: 'test', as: 'Kimi Raikkonen', language: 'nl',
  });
  assert.deepEqual(parse(['--send']), { season: 2026, action: 'send', only: undefined });
  assert.deepEqual(parse(['--send', '--only', 'Ann, Bo ']), { season: 2026, action: 'send', only: ['Ann', 'Bo'] });
});

test('a_test_flag_on_a_send_stops_it_instead_of_mailing_everyone', () => {
  refused(['--send', '--as', 'Ann'], /--as only goes with --test/);
  refused(['--send', '--lang', 'nl'], /--lang only goes with --test/);
  refused(['--send', '--replace'], /--replace only goes with --freeze/);
  refused(['--only', 'Ann'], /--only only goes with --send/);
});

test('a_mistyped_only_stops_it_instead_of_mailing_everyone', () => {
  refused(['--send', '-only', 'Ann'], /Do not understand: -only/);
  refused(['--send', 'only', 'Ann'], /Do not understand: only/);
  refused(['--send', '—only', 'Ann'], /Do not understand/);
  refused(['--send', '--onyl', 'Ann'], /Do not understand: --onyl/);
  refused(['--send', '--only'], /--only needs a value/);
  refused(['--send', '--only', ' , '], /--only needs a nickname/);
  refused(['--send', '--only', 'Ann', 'Bo'], /Do not understand: Bo/);
  refused(['--send', '--only', 'Ann', '--only', 'Bo'], /--only twice/);
});

test('one_action_a_real_season_and_a_known_language', () => {
  refused(['--send', '--test'], /One at a time/);
  refused(['--test', '--lang', 'de'], /--lang is en or nl/);
  assert.throws(() => parseRecapArgs(['--send']), /--season/);
  assert.throws(() => parseRecapArgs(['--season', 'next', '--send']), /--season/);
});

test('champion_flags_go_with_a_dry_run_or_a_freeze_only', () => {
  assert.deepEqual(parse(['--freeze', '--champion-driver', 'A, B', '--champion-team', 'mercedes']), {
    season: 2026, action: 'freeze', replace: false, champion: { driver: ['A', 'B'], team: 'mercedes' },
  });
  assert.deepEqual(parse(['--champion-team', 'ferrari']), { season: 2026, action: 'dry-run', champion: { team: 'ferrari' } });
  refused(['--send', '--champion-team', 'mercedes'], /--champion-team only goes with/);
  refused(['--test', '--champion-driver', 'A'], /--champion-driver only goes with/);
  refused(['--freeze', '--champion-driver', ' , '], /--champion-driver needs a name/);
  refused(['--freeze', '--champion-driver'], /--champion-driver needs a value/);
});
