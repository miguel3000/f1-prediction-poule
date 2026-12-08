import { query } from '../config/database';
import { sendSeasonRecapEmail, SeasonRecapMailData } from './emailService';
import { SeasonRecapError } from './seasonRecapService';
import { normalizeLang } from './emailI18n';
import { unsubscribeUrlFor } from '../utils/unsubscribeLink';
import { maskedError } from '../utils/maskAddresses';

// The recap mail (decisions.md, "Season wrap-up"): once per player per season, sent by hand with
// scripts/seasonRecap.ts, never by cron. It reads only the frozen season.
//
// A row in season_recap_log is claimed before the mail leaves and confirmed after. A failure frees
// the claim, so the next run tries again. A run that dies in between leaves the claim unconfirmed:
// that player is not mailed again by itself, because the mail may well have gone.

type To = { email: string; nickname: string; language: string | null };

export interface RecapMailDeps {
  send?: (to: To, data: SeasonRecapMailData, unsubscribeUrl?: string) => Promise<boolean>;
}

const sender = (deps: RecapMailDeps) =>
  deps.send ?? ((to, data, url) => sendSeasonRecapEmail(to.email, to.nickname, to.language, data, url));

interface Row {
  user_id: number;
  email: string;
  nickname: string;
  language: string | null;
  email_opt_out: boolean;
  rank: number | null;
  points: number;
  is_ai: boolean;
  stats: { exact: number; winners: number };
  claimed: boolean;
  sent: boolean;
}

const frozenRecaps = async (season: number): Promise<{ players: number; rows: Row[] }> => {
  const snapshot = (await query('SELECT players FROM season_snapshots WHERE season = $1', [season])).rows[0];
  if (!snapshot) throw new SeasonRecapError(`${season} is not frozen yet: run --freeze first`);
  const rows = (
    await query(
      `SELECT s.user_id, u.email, u.nickname, u.language, u.email_opt_out, s.rank, s.points, s.is_ai, s.stats,
              l.user_id IS NOT NULL AS claimed, l.sent_at IS NOT NULL AS sent
       FROM season_recaps s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN season_recap_log l ON l.season = s.season AND l.user_id = s.user_id
       WHERE s.season = $1 ORDER BY u.nickname`,
      [season]
    )
  ).rows as Row[];
  return { players: snapshot.players, rows };
};

const dataFor = (season: number, players: number, row: Row): SeasonRecapMailData => ({
  season,
  rank: row.rank,
  players,
  points: row.points,
  exact: row.stats.exact,
  winners: row.stats.winners,
});

// The player a typed nickname means: the exact one, else the only one that differs in capitals alone.
// Sign-up allows "Kimi" and "kimi" side by side, and a name that could be either picks neither.
const playerNamed = (rows: Row[], typed: string): Row | undefined => {
  const name = typed.trim();
  const exact = rows.find((r) => r.nickname === name);
  if (exact) return exact;
  const alike = rows.filter((r) => r.nickname.toLowerCase() === name.toLowerCase());
  return alike.length === 1 ? alike[0] : undefined;
};

// What a send would do, by nickname, without doing it.
export const recapMailStatus = async (season: number) => {
  const { rows } = await frozenRecaps(season);
  const names = (keep: (r: Row) => boolean) => rows.filter(keep).map((r) => r.nickname);
  return {
    waiting: names((r) => !r.is_ai && !r.email_opt_out && !r.claimed),
    optedOut: names((r) => !r.is_ai && r.email_opt_out && !r.claimed),
    unconfirmed: names((r) => r.claimed && !r.sent),
    sent: rows.filter((r) => r.sent).length,
  };
};

export const sendSeasonRecaps = async (
  season: number,
  opts: { nicknames?: string[] } = {},
  deps: RecapMailDeps = {}
): Promise<{ sent: number; failed: string[]; unknown: string[] }> => {
  const { players, rows } = await frozenRecaps(season);
  const wanted = opts.nicknames && new Set(opts.nicknames.map((n) => playerNamed(rows, n)?.user_id));
  const unknown = (opts.nicknames ?? []).filter((n) => !playerNamed(rows, n));

  const send = sender(deps);
  let sent = 0;
  const failed: string[] = [];
  for (const who of rows) {
    if (who.is_ai || who.email_opt_out || who.claimed) continue;
    if (wanted && !wanted.has(who.user_id)) continue;

    const claim = await query(
      'INSERT INTO season_recap_log (season, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING user_id',
      [season, who.user_id]
    );
    if (claim.rows.length === 0) continue; // another run has this player

    let ok = false;
    try {
      ok = await send(who, dataFor(season, players, who), unsubscribeUrlFor(who.user_id));
    } catch (error) {
      console.error('Season recap failed for', who.nickname, maskedError(error));
    }
    if (ok) {
      sent++;
      await query('UPDATE season_recap_log SET sent_at = NOW() WHERE season = $1 AND user_id = $2', [season, who.user_id]);
    } else {
      failed.push(who.nickname);
      await query('DELETE FROM season_recap_log WHERE season = $1 AND user_id = $2', [season, who.user_id]);
    }
  }
  return { sent, failed, unknown };
};

// The mail with one player's numbers, to the owner's own address and nowhere else, recorded nowhere.
// Its unsubscribe link belongs to no account, so trying it changes nothing.
export const sendSeasonRecapTest = async (
  season: number,
  opts: { as?: string; language?: string } = {},
  deps: RecapMailDeps = {}
): Promise<{ as: string; language: 'en' | 'nl' }> => {
  const owner = process.env.ADMIN_EMAIL;
  if (!owner) throw new SeasonRecapError('ADMIN_EMAIL is not set, so there is nowhere to send a test');

  const { players, rows } = await frozenRecaps(season);
  const who = opts.as
    ? playerNamed(rows, opts.as)
    : rows.filter((r) => !r.is_ai && r.rank !== null).sort((a, b) => a.rank! - b.rank!)[0] ?? rows[0];
  if (!who) throw new SeasonRecapError(`There is no ${season} recap for ${opts.as ?? 'anyone'}`);

  const language = normalizeLang(opts.language ?? who.language);
  const ok = await sender(deps)(
    { email: owner, nickname: who.nickname, language },
    dataFor(season, players, who),
    unsubscribeUrlFor(-1)
  );
  if (!ok) throw new SeasonRecapError('The test mail could not be sent');
  return { as: who.nickname, language };
};
