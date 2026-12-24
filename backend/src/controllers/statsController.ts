import { Request, Response } from 'express';
import * as jolpiService from '../services/jolpiService';
import * as openF1Service from '../services/openF1Service';
import { query } from '../config/database';
import { savePracticeRows } from '../services/practiceResultsService';
import { seasonFromQuery } from '../services/season';
import { seasonPointsCte } from '../services/seasonPoints';

interface PracticeResultRow {
  position: number;
  driver_number: number;
  driver_name: string;
  driver_code: string | null;
  team: string | null;
  best_time: string | null;
  laps: number | null;
}

const formatPracticeRows = (rows: PracticeResultRow[]) =>
  rows.map((r) => ({
    position: r.position,
    driverNumber: String(r.driver_number),
    driverName: r.driver_name,
    driverCode: r.driver_code || '',
    team: r.team || 'Unknown',
    time: r.best_time || 'No time',
    laps: r.laps || 0,
  }));

// Practice session results. Jolpi has no practice endpoint at all, so the
// source of truth is practice_results — filled from the live timing feed
// while a session runs (liveTimingService) — with OpenF1 as a backfill for
// sessions the server missed (e.g. it was down), saved back for next time.
export const getPracticeResults = async (req: Request, res: Response) => {
  try {
    const { round, session } = req.params;
    const season = await seasonFromQuery(req.query.season);
    const roundNum = parseInt(round);
    const sessionNum = parseInt(session);

    if (![1, 2, 3].includes(sessionNum) || Number.isNaN(roundNum)) {
      return res.status(400).json({ error: 'Session must be 1, 2, or 3' });
    }

    const stored = await query(
      `SELECT position, driver_number, driver_name, driver_code, team, best_time, laps
       FROM practice_results
       WHERE season = $1 AND round = $2 AND session = $3
       ORDER BY position ASC`,
      [season, roundNum, sessionNum]
    );
    if (stored.rows.length > 0) {
      return res.json(formatPracticeRows(stored.rows));
    }

    const raceRow = await query(
      `SELECT race_date FROM races WHERE season = $1 AND round = $2 AND race_type = 'main'`,
      [season, roundNum]
    );
    if (raceRow.rows.length === 0) return res.json([]);

    const backfill = await openF1Service.getPracticeResults(season, sessionNum, raceRow.rows[0].race_date);
    if (backfill.rows.length === 0 || !backfill.rows.some((r) => r.best_time)) return res.json([]);

    // Only mark it final when the session has really ended — a final row set
    // can no longer be updated by the live feed.
    await savePracticeRows(season, roundNum, sessionNum, backfill.rows, backfill.over, 'openf1');
    res.json(formatPracticeRows(backfill.rows));
  } catch (error) {
    console.error('Get practice results error:', error);
    res.status(500).json({ error: 'Failed to get practice results' });
  }
};

// Get qualifying results for a race
export const getQualifyingResults = async (req: Request, res: Response) => {
  try {
    const { round } = req.params;
    const season = await seasonFromQuery(req.query.season);

    const results = await jolpiService.getQualifyingResults(season, parseInt(round));

    const formattedResults = results.map((r: any) => ({
      position: parseInt(r.position),
      driverNumber: r.number,
      driverName: `${r.Driver.givenName} ${r.Driver.familyName}`,
      driverCode: r.Driver.code,
      team: r.Constructor?.name || 'Unknown',
      q1: r.Q1 || null,
      q2: r.Q2 || null,
      q3: r.Q3 || null
    }));

    res.json(formattedResults);
  } catch (error) {
    console.error('Get qualifying results error:', error);
    res.status(500).json({ error: 'Failed to get qualifying results' });
  }
};

// Get race results for a race
export const getRaceResultsFromApi = async (req: Request, res: Response) => {
  try {
    const { round } = req.params;
    const season = await seasonFromQuery(req.query.season);

    const results = await jolpiService.getRaceResults(season, parseInt(round));

    const formattedResults = results.map((r: any) => ({
      position: parseInt(r.position),
      driverNumber: r.number,
      driverName: `${r.Driver.givenName} ${r.Driver.familyName}`,
      driverCode: r.Driver.code,
      team: r.Constructor?.name || 'Unknown',
      points: parseFloat(r.points),
      status: r.status,
      time: r.Time?.time || null,
      fastestLap: r.FastestLap?.Time?.time || null,
      fastestLapRank: r.FastestLap?.rank ? parseInt(r.FastestLap.rank) : null
    }));

    res.json(formattedResults);
  } catch (error) {
    console.error('Get race results error:', error);
    res.status(500).json({ error: 'Failed to get race results' });
  }
};

// Get sprint results for a race
export const getSprintResultsFromApi = async (req: Request, res: Response) => {
  try {
    const { round } = req.params;
    const season = await seasonFromQuery(req.query.season);

    const results = await jolpiService.getSprintResults(season, parseInt(round));

    const formattedResults = results.map((r: any) => ({
      position: parseInt(r.position),
      driverNumber: r.number,
      driverName: `${r.Driver.givenName} ${r.Driver.familyName}`,
      driverCode: r.Driver.code,
      team: r.Constructor?.name || 'Unknown',
      points: parseFloat(r.points),
      status: r.status,
      time: r.Time?.time || null
    }));

    res.json(formattedResults);
  } catch (error) {
    console.error('Get sprint results error:', error);
    res.status(500).json({ error: 'Failed to get sprint results' });
  }
};

// Get completed races, plus the current race weekend while it's still in
// progress (status='upcoming' but within a few days of race_date) — so FP1/2/3
// and qualifying results show up on the Stats page as they're driven instead
// of only appearing once the whole weekend is marked completed.
export const getCompletedRaces = async (req: Request, res: Response) => {
  try {
    const season = await seasonFromQuery(req.query.season);

    const result = await query(
      `SELECT id, round, race_name, circuit_name, country, race_date, race_type, status
       FROM races
       WHERE season = $1
         AND (
           status IN ('completed', 'provisional')
           OR (status = 'upcoming' AND race_date <= NOW() + INTERVAL '4 days')
         )
       ORDER BY round ASC, race_type DESC`,
      [season]
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Get completed races error:', error);
    res.status(500).json({ error: 'Failed to get completed races' });
  }
};

// Get season statistics summary
export const getSeasonStats = async (req: Request, res: Response) => {
  try {
    const season = await seasonFromQuery(req.query.season);

    // Get race counts
    const racesResult = await query(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('completed', 'provisional') AND race_type = 'main') as completed_races,
         COUNT(*) FILTER (WHERE status = 'upcoming' AND race_type = 'main') as upcoming_races,
         COUNT(*) FILTER (WHERE status IN ('completed', 'provisional') AND race_type = 'sprint') as completed_sprints,
         COUNT(*) FILTER (WHERE status = 'upcoming' AND race_type = 'sprint') as upcoming_sprints
       FROM races WHERE season = $1`,
      [season]
    );

    // Get top prediction scorers
    const topScorersResult = await query(
      `WITH ${seasonPointsCte('$1')}
       SELECT u.nickname, spt.points AS total_points
       FROM users u
       JOIN season_points spt ON spt.user_id = u.id
       WHERE spt.points > 0 AND u.plays_in_main = TRUE
       ORDER BY spt.points DESC
       LIMIT 5`,
      [season]
    );

    // Get total predictions made this season
    const predictionsResult = await query(
      `SELECT
         (SELECT COUNT(*) FROM predictions p JOIN races r ON r.id = p.race_id WHERE r.season = $1) as main_predictions,
         (SELECT COUNT(*) FROM sprint_predictions p JOIN races r ON r.id = p.race_id WHERE r.season = $1) as sprint_predictions`,
      [season]
    );

    res.json({
      races: racesResult.rows[0],
      topScorers: topScorersResult.rows,
      predictions: predictionsResult.rows[0]
    });
  } catch (error) {
    console.error('Get season stats error:', error);
    res.status(500).json({ error: 'Failed to get season stats' });
  }
};

// Get sprint qualifying results (SQ) for a round — DB first, Jolpi fallback
export const getSprintQualifyingResultsFromApi = async (req: Request, res: Response) => {
  try {
    const { round } = req.params;
    const season = await seasonFromQuery(req.query.season);
    const roundNum = parseInt(round);

    // SQ results are stored in qualifying_results with race_type='sprint'
    const dbResult = await query(
      `SELECT qr.position, qr.q1, qr.q2, qr.q3,
              d.driver_number, d.name, d.name_acronym, d.team
       FROM qualifying_results qr
       JOIN drivers d ON qr.driver_id = d.id
       JOIN races r ON qr.race_id = r.id
       WHERE r.season = $1 AND r.round = $2 AND r.race_type = 'sprint'
       ORDER BY qr.position ASC`,
      [season, roundNum]
    );

    if (dbResult.rows.length > 0) {
      return res.json(dbResult.rows.map((r: any) => ({
        position: r.position,
        driverNumber: String(r.driver_number),
        driverName: r.name,
        driverCode: r.name_acronym || '',
        team: r.team,
        q1: r.q1 || null,
        q2: r.q2 || null,
        q3: r.q3 || null,
      })));
    }

    // Fallback: Jolpi/Ergast has no Sprint Qualifying endpoint at all (confirmed:
    // /sprintQualifying.json 400s for every round). OpenF1 does carry this session,
    // so look it up there and cache it into qualifying_results for next time.
    const sprintRaceResult = await query(
      `SELECT id, race_date FROM races WHERE season = $1 AND round = $2 AND race_type = 'sprint'`,
      [season, roundNum]
    );

    if (sprintRaceResult.rows.length === 0) return res.json([]);

    const sprintRace = sprintRaceResult.rows[0];
    const sessionKey = await openF1Service.getSprintQualifyingSessionKey(season, sprintRace.race_date);

    if (!sessionKey) return res.json([]);

    const openF1Results = await openF1Service.getQualifyingResults(sessionKey);
    if (openF1Results.length === 0) return res.json([]);

    const driverNumbers = openF1Results.map(r => r.driver_number);
    const driversResult = await query(
      'SELECT id, driver_number, name, name_acronym, team FROM drivers WHERE driver_number = ANY($1) AND season = $2',
      [driverNumbers, season]
    );
    const driverMap = new Map(driversResult.rows.map((d: any) => [d.driver_number, d]));

    const formattedResults = [];
    for (const r of openF1Results) {
      const driver = driverMap.get(r.driver_number);
      if (!driver) continue;

      await query(
        `INSERT INTO qualifying_results (race_id, driver_id, position, q1, q2, q3)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (race_id, driver_id) DO UPDATE SET
           position = EXCLUDED.position,
           q1 = EXCLUDED.q1,
           q2 = EXCLUDED.q2,
           q3 = EXCLUDED.q3`,
        [sprintRace.id, driver.id, r.position, r.q1, r.q2, r.q3]
      );

      formattedResults.push({
        position: r.position,
        driverNumber: String(r.driver_number),
        driverName: driver.name,
        driverCode: driver.name_acronym || '',
        team: driver.team,
        q1: r.q1,
        q2: r.q2,
        q3: r.q3,
      });
    }

    formattedResults.sort((a, b) => a.position - b.position);
    res.json(formattedResults);
  } catch (error) {
    console.error('Get sprint qualifying results error:', error);
    res.status(500).json({ error: 'Failed to get sprint qualifying results' });
  }
};

// Fun and interesting season stats computed from the DB
export const getFunStats = async (req: Request, res: Response) => {
  try {
    const season = await seasonFromQuery(req.query.season);

    const [poles, wins, predictedWinners, crystalBall, biggestUpset, bestLap, consistency] =
      await Promise.all([
        // Most poles (qualifying P1, main races only)
        query(
          `SELECT d.name, d.name_acronym, d.team, COUNT(*) as count
           FROM qualifying_results qr
           JOIN drivers d ON qr.driver_id = d.id
           JOIN races r ON qr.race_id = r.id
           WHERE r.season = $1 AND r.race_type = 'main' AND qr.position = 1
           GROUP BY d.id, d.name, d.name_acronym, d.team
           ORDER BY count DESC LIMIT 5`,
          [season]
        ),

        // Most race wins
        query(
          `SELECT d.name, d.name_acronym, d.team, COUNT(*) as count
           FROM race_results rr
           JOIN drivers d ON rr.driver_id = d.id
           JOIN races r ON rr.race_id = r.id
           WHERE r.season = $1 AND rr.position = 1
           GROUP BY d.id, d.name, d.name_acronym, d.team
           ORDER BY count DESC LIMIT 5`,
          [season]
        ),

        // Driver most commonly picked as race winner (P1) by poule players
        query(
          `SELECT d.name, d.name_acronym, d.team, COUNT(*) as count
           FROM predictions p
           JOIN drivers d ON p.position_1 = d.id
           JOIN races r ON p.race_id = r.id
           WHERE r.season = $1
           GROUP BY d.id, d.name, d.name_acronym, d.team
           ORDER BY count DESC LIMIT 5`,
          [season]
        ),

        // Crystal ball: users who correctly predicted the race winner most often
        query(
          `SELECT u.nickname, COUNT(*) as count
           FROM predictions p
           JOIN users u ON p.user_id = u.id
           JOIN races r ON p.race_id = r.id
           JOIN race_results rr ON p.race_id = rr.race_id AND rr.position = 1
           WHERE p.position_1 = rr.driver_id AND r.season = $1 AND u.plays_in_main = TRUE
           GROUP BY u.id, u.nickname
           ORDER BY count DESC LIMIT 5`,
          [season]
        ),

        // Biggest upset: race where fewest poule players predicted the actual winner
        query(
          `WITH race_accuracy AS (
             SELECT p.race_id,
                    COUNT(*) as total,
                    SUM(CASE WHEN p.position_1 = rr.driver_id THEN 1 ELSE 0 END) as correct
             FROM predictions p
             JOIN races r ON p.race_id = r.id
             JOIN race_results rr ON p.race_id = rr.race_id AND rr.position = 1
             WHERE r.season = $1
             GROUP BY p.race_id
             HAVING COUNT(*) >= 2
           )
           SELECT r.race_name, r.round,
                  ra.total, ra.correct,
                  ROUND(100.0 * ra.correct / ra.total, 1) as accuracy_pct,
                  d.name as winner_name, d.name_acronym as winner_acronym, d.team as winner_team
           FROM race_accuracy ra
           JOIN races r ON ra.race_id = r.id
           JOIN race_results rr ON ra.race_id = rr.race_id AND rr.position = 1
           JOIN drivers d ON rr.driver_id = d.id
           ORDER BY accuracy_pct ASC LIMIT 1`,
          [season]
        ),

        // Season's fastest qualifying lap (best Q3 across all main race qualifying sessions)
        query(
          `SELECT d.name, d.name_acronym, d.team, r.race_name, r.round, qr.q3 as lap_time
           FROM qualifying_results qr
           JOIN drivers d ON qr.driver_id = d.id
           JOIN races r ON qr.race_id = r.id
           WHERE r.season = $1 AND r.race_type = 'main' AND qr.q3 IS NOT NULL
           ORDER BY qr.q3 ASC LIMIT 1`,
          [season]
        ),

        // Most consistent poule predictor (avg points/race, min 2 completed races)
        query(
          `SELECT u.nickname,
                  COUNT(*) as races,
                  ROUND(AVG(p.points_earned), 1) as avg_points,
                  MAX(p.points_earned) as best_race
           FROM predictions p
           JOIN users u ON p.user_id = u.id
           JOIN races r ON p.race_id = r.id
           WHERE r.season = $1 AND r.status IN ('completed', 'provisional') AND u.plays_in_main = TRUE
           GROUP BY u.id, u.nickname
           HAVING COUNT(*) >= 2
           ORDER BY avg_points DESC LIMIT 5`,
          [season]
        ),
      ]);

    res.json({
      poles: poles.rows,
      wins: wins.rows,
      predictedWinners: predictedWinners.rows,
      crystalBall: crystalBall.rows,
      biggestUpset: biggestUpset.rows[0] || null,
      bestLap: bestLap.rows[0] || null,
      consistency: consistency.rows,
    });
  } catch (error) {
    console.error('Get fun stats error:', error);
    res.status(500).json({ error: 'Failed to get fun stats' });
  }
};
