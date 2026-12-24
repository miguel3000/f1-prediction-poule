// The command line of scripts/seasonRecap.ts. It can mail every player, so it is strict: a word it
// does not know, a flag that does not belong to the action or a missing value stops it. Ignoring any
// of those could turn "mail this one player" into "mail everyone".

import type { ChampionOverrides } from '../services/championScoring';

export type RecapCommand =
  | { season: number; action: 'dry-run'; champion?: ChampionOverrides }
  | { season: number; action: 'freeze'; replace: boolean; champion?: ChampionOverrides }
  | { season: number; action: 'test'; as?: string; language?: 'en' | 'nl' }
  | { season: number; action: 'send'; only?: string[] };

const CHAMPION_FLAGS = ['--champion-driver', '--champion-team']; // a dry run or --freeze
const WITH_VALUE = ['--season', '--as', '--lang', '--only', ...CHAMPION_FLAGS];
const ALONE = ['--freeze', '--replace', '--test', '--send'];
// Which action each extra flag belongs to
const BELONGS_TO: Record<string, string> = { '--replace': '--freeze', '--as': '--test', '--lang': '--test', '--only': '--send' };

export const parseRecapArgs = (args: string[]): RecapCommand => {
  const given = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!WITH_VALUE.includes(flag) && !ALONE.includes(flag)) throw new Error(`Do not understand: ${flag}`);
    if (given.has(flag)) throw new Error(`${flag} twice`);
    if (ALONE.includes(flag)) {
      given.set(flag, '');
      continue;
    }
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    given.set(flag, value);
  }

  const season = given.get('--season') ?? '';
  if (!/^\d{4}$/.test(season)) throw new Error('Which season? Add --season 2026');

  const actions = ['--freeze', '--test', '--send'].filter((a) => given.has(a));
  if (actions.length > 1) throw new Error(`One at a time: ${actions.join(' ')}`);
  for (const [flag, action] of Object.entries(BELONGS_TO)) {
    if (given.has(flag) && !given.has(action)) throw new Error(`${flag} only goes with ${action}`);
  }

  const championFlag = CHAMPION_FLAGS.find((flag) => given.has(flag));
  if (championFlag && (given.has('--test') || given.has('--send'))) {
    throw new Error(`${championFlag} only goes with a dry run or --freeze`);
  }
  const champion: ChampionOverrides = {};
  if (given.has('--champion-driver')) {
    champion.driver = given.get('--champion-driver')!.split(',').map((n) => n.trim()).filter(Boolean);
    if (champion.driver.length === 0) throw new Error('--champion-driver needs a name');
  }
  if (given.has('--champion-team')) {
    champion.team = given.get('--champion-team')!.trim();
    if (!champion.team) throw new Error('--champion-team needs a team');
  }
  const named = championFlag ? { champion } : {};

  const year = Number(season);
  if (given.has('--freeze')) return { season: year, action: 'freeze', replace: given.has('--replace'), ...named };
  if (given.has('--test')) {
    const language = given.get('--lang');
    if (language !== undefined && language !== 'en' && language !== 'nl') throw new Error('--lang is en or nl');
    return {
      season: year,
      action: 'test',
      ...(given.has('--as') ? { as: given.get('--as') } : {}),
      ...(language ? { language } : {}),
    };
  }
  if (given.has('--send')) {
    const only = given.get('--only')?.split(',').map((n) => n.trim()).filter(Boolean);
    if (only && only.length === 0) throw new Error('--only needs a nickname');
    return { season: year, action: 'send', only };
  }
  return { season: year, action: 'dry-run', ...named };
};
