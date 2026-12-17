import { query } from '../config/database';
import { sendAdminAlert } from './emailService';
import { aiPlayerId } from './aiPlayer';

type Send = (subject: string, message: string) => Promise<boolean>;

interface RaceRow {
  id: number;
  race_name: string;
  race_type: 'main' | 'sprint';
}

const raceLabel = (r: RaceRow) => (r.race_type === 'sprint' ? `${r.race_name} (Sprint)` : r.race_name);

// One warning per race: the flag is set only once the mail has gone, so a failed send is tried again.
const warn = async (
  races: RaceRow[],
  flag: 'ai_ready_alert_sent' | 'ai_pick_alert_sent',
  send: Send,
  subject: (race: string) => string,
  message: (race: string) => string
): Promise<void> => {
  for (const race of races) {
    if (await send(subject(raceLabel(race)), message(raceLabel(race)))) {
      await query(`UPDATE races SET ${flag} = TRUE WHERE id = $1`, [race.id]);
    }
  }
};

/**
 * Warns the owner when the AI player is not ready an hour before a start, while there is time to
 * repair it, and when it has no pick a few minutes before, while PREDICTION can still be used.
 */
export const checkAiPlayerAlerts = async (send: Send = sendAdminAlert): Promise<void> => {
  const ai = await aiPlayerId();
  if (ai === null) return;

  const notReady = await query(
    `SELECT id, race_name, race_type FROM races
     WHERE status = 'upcoming'
       AND race_date - INTERVAL '65 minutes' <= NOW()
       AND race_date - INTERVAL '20 minutes' > NOW()
       AND ai_ready_at IS NULL
       AND ai_ready_alert_sent = FALSE
     ORDER BY race_date`
  );
  await warn(
    notReady.rows,
    'ai_ready_alert_sent',
    send,
    (race) => `Gaston is not ready for ${race}`,
    (race) =>
      `Gaston has not reported ready for ${race}. He normally reports ready about two hours before the start. ` +
      `There is still time to repair him: check "journalctl --user -u gaston" on the Pi.`
  );

  const noPick = await query(
    `SELECT r.id, r.race_name, r.race_type FROM races r
     WHERE r.status = 'upcoming'
       AND r.race_date - INTERVAL '8 minutes' <= NOW()
       AND r.race_date - INTERVAL '2 minutes' > NOW()
       AND r.ai_pick_alert_sent = FALSE
       AND NOT EXISTS (
         SELECT 1 FROM predictions p WHERE r.race_type <> 'sprint' AND p.user_id = $1 AND p.race_id = r.id
         UNION ALL
         SELECT 1 FROM sprint_predictions s WHERE r.race_type = 'sprint' AND s.user_id = $1 AND s.race_id = r.id
       )
     ORDER BY r.race_date`,
    [ai]
  );
  await warn(
    noPick.rows,
    'ai_pick_alert_sent',
    send,
    (race) => `Gaston has no pick for ${race}`,
    (race) =>
      `Gaston has no pick for ${race}. Send PREDICTION now and fill in his form. ` +
      `Predictions lock 1 minute before the start.`
  );
};
