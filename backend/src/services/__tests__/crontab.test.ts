import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The race-day jobs only run in set hours. A start outside them gets no reminder and no copied pick.
// Race starts run from 01:00 UTC (Australia's 2027 sprint) to 20:00 UTC, on a Saturday or a Sunday.

const crontab = readFileSync(path.resolve(__dirname, '../../../../crontab'), 'utf8');

const values = (field: string, max: number): number[] =>
  field.split(',').flatMap((part) => {
    const [range, step = '1'] = part.split('/');
    const [from, to = from] = range === '*' ? [0, max] : range.split('-').map(Number);
    const out: number[] = [];
    for (let v = from; v <= to; v += Number(step)) out.push(v);
    return out;
  });

// Does the job run at least once strictly between `after` and `before` minutes from the start?
const runsWithin = (script: string, start: Date, after: number, before: number): boolean => {
  const line = crontab.split('\n').find((l) => l.includes(script) && !l.startsWith('#'));
  assert.ok(line, `${script} is not in the crontab`);
  const [minute, hour, , , day] = line.split(/\s+/);
  for (let offset = after + 1; offset < before; offset++) {
    const at = new Date(start.getTime() + offset * 60_000);
    if (
      values(minute, 59).includes(at.getUTCMinutes()) &&
      values(hour, 23).includes(at.getUTCHours()) &&
      values(day, 6).includes(at.getUTCDay())
    ) {
      return true;
    }
  }
  return false;
};

// 3 and 4 April 2027 are a Saturday and a Sunday
const starts = [3, 4].flatMap((date) =>
  Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2027, 3, date, i + 1)))
);

const missed = (script: string, after: number, before: number): string[] =>
  starts.filter((s) => !runsWithin(script, s, after, before)).map((s) => s.toISOString().slice(0, 16));

test('the one-hour reminder runs for every race-day start', () => {
  assert.deepEqual(missed('send-missed-prediction-reminders.sh', -65, -55), []);
});

test('missing predictions are copied after every race-day start', () => {
  assert.deepEqual(missed('copy-missing-predictions.sh', -1, 9), []);
});
