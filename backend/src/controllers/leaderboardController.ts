import { Request, Response } from 'express';
import { query } from '../config/database';
import { resolvePoule } from '../services/pouleScope';
import { sendGroupError } from './groupController';
import { GroupError } from '../services/groupService';
import { isDnfStatus } from '../utils/resultStatus';
import { seasonFromQuery } from '../services/season';
import { seasonPointsCte, getSeasonTotals, getRaceTotals } from '../services/seasonPoints';

// Which poule a request is about (?poule=main or a group id); see services/pouleScope.ts
const pouleOf = (req: Request): string | undefined => (typeof req.query.poule === 'string' ? req.query.poule : undefined);

export const getLeaderboard = async (req: Request, res: Response) => {
  try {
    const scope = await resolvePoule((req as any).userId, pouleOf(req));
    const season = await seasonFromQuery(req.query.season);
    const result = await query(
      `WITH last_completed_race AS (
        SELECT id FROM races
        WHERE status IN ('completed', 'provisional')
          AND season = $2
        ORDER BY race_date DESC
        LIMIT 1
      ),
      last_race_points AS (
        SELECT user_id, points_earned
        FROM predictions WHERE race_id = (SELECT id FROM last_completed_race) AND user_id = ANY($1)
        UNION ALL
        SELECT user_id, points_earned
        FROM sprint_predictions WHERE race_id = (SELECT id FROM last_completed_race) AND user_id = ANY($1)
      ),
      last_race_ranked AS (
        SELECT user_id, points_earned,
          RANK() OVER (ORDER BY points_earned DESC) as last_race_rank
        FROM last_race_points
      ),
      best_race AS (
        SELECT DISTINCT ON (user_id)
          user_id, points_earned as best_points, race_id
        FROM (
          SELECT p.user_id, p.points_earned, p.race_id
          FROM predictions p
          JOIN races r ON p.race_id = r.id
          WHERE p.points_earned > 0 AND r.season = $2
          UNION ALL
          SELECT sp.user_id, sp.points_earned, sp.race_id
          FROM sprint_predictions sp
          JOIN races r ON sp.race_id = r.id
          WHERE sp.points_earned > 0 AND r.season = $2
        ) all_preds
        ORDER BY user_id, points_earned DESC
      ),
      ${seasonPointsCte('$2')}
      SELECT
        u.id, u.nickname, u.avatar_url, COALESCE(spt.points, 0) AS total_points,
        ROW_NUMBER() OVER (ORDER BY COALESCE(spt.points, 0) DESC, u.nickname ASC) as rank,
        COALESCE(lr.points_earned, 0) as last_race_points,
        lr.last_race_rank,
        COALESCE(br.best_points, 0) as best_race_points,
        r.race_name as best_race_name,
        MAX(COALESCE(spt.points, 0)) OVER () - COALESCE(spt.points, 0) as diff_to_leader
      FROM users u
      LEFT JOIN season_points spt ON spt.user_id = u.id
      LEFT JOIN last_race_ranked lr ON u.id = lr.user_id
      LEFT JOIN best_race br ON u.id = br.user_id
      LEFT JOIN races r ON br.race_id = r.id
      WHERE u.id = ANY($1)
      ORDER BY COALESCE(spt.points, 0) DESC, u.nickname ASC`,
      [scope.userIds, season]
    );

    res.json(result.rows);
  } catch (error) {
    if (error instanceof GroupError) return sendGroupError(res, error);
    console.error('Get leaderboard error:', error);
    res.status(500).json({ error: 'Failed to get leaderboard' });
  }
};

export const getTopThree = async (req: Request, res: Response) => {
  try {
    const scope = await resolvePoule((req as any).userId, pouleOf(req));
    const season = await seasonFromQuery(req.query.season);
    const result = await query(
      `WITH ${seasonPointsCte('$2')}
       SELECT
        u.id, u.nickname, u.avatar_url, COALESCE(spt.points, 0) AS total_points,
        ROW_NUMBER() OVER (ORDER BY COALESCE(spt.points, 0) DESC) as rank
       FROM users u
       LEFT JOIN season_points spt ON spt.user_id = u.id
       WHERE u.id = ANY($1)
       ORDER BY COALESCE(spt.points, 0) DESC, u.nickname ASC
       LIMIT 3`,
      [scope.userIds, season]
    );

    res.json(result.rows);
  } catch (error) {
    if (error instanceof GroupError) return sendGroupError(res, error);
    console.error('Get top three error:', error);
    res.status(500).json({ error: 'Failed to get top three' });
  }
};

export const getUserRank = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const scope = await resolvePoule(userId, pouleOf(req));
    const season = await seasonFromQuery(req.query.season);

    // Use window function for efficient rank calculation (handles ties properly)
    const result = await query(
      `WITH ${seasonPointsCte('$3')}
       SELECT id, nickname, avatar_url, total_points, rank FROM (
        SELECT
          u.id, u.nickname, u.avatar_url, COALESCE(spt.points, 0) AS total_points,
          DENSE_RANK() OVER (ORDER BY COALESCE(spt.points, 0) DESC) as rank
        FROM users u
        LEFT JOIN season_points spt ON spt.user_id = u.id
        WHERE u.id = ANY($2)
      ) ranked
      WHERE id = $1`,
      [userId, scope.userIds, season]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    if (error instanceof GroupError) return sendGroupError(res, error);
    console.error('Get user rank error:', error);
    res.status(500).json({ error: 'Failed to get user rank' });
  }
};

export const getSeasonHistory = async (req: Request, res: Response) => {
  try {
    const scope = await resolvePoule((req as any).userId, pouleOf(req));
    const season = await seasonFromQuery(req.query.season);
    const result = await query(
      `WITH season_races AS (
        SELECT id, race_name, country, race_date, race_type, round
        FROM races
        WHERE season = $2
          AND status IN ('completed', 'provisional')
        ORDER BY race_date ASC
      ),
      all_predictions AS (
        SELECT p.user_id, p.race_id, p.points_earned
        FROM predictions p
        JOIN season_races sr ON p.race_id = sr.id
        UNION ALL
        SELECT sp.user_id, sp.race_id, sp.points_earned
        FROM sprint_predictions sp
        JOIN season_races sr ON sp.race_id = sr.id
      )
      SELECT
        u.id AS user_id,
        u.nickname,
        u.avatar_url,
        sr.id AS race_id,
        sr.race_name,
        sr.country,
        sr.race_date,
        sr.race_type,
        sr.round,
        COALESCE(ap.points_earned, 0) AS points_earned
      FROM users u
      CROSS JOIN season_races sr
      LEFT JOIN all_predictions ap ON ap.user_id = u.id AND ap.race_id = sr.id
      WHERE u.id = ANY($1)
      ORDER BY sr.race_date ASC, u.nickname ASC`,
      [scope.userIds, season]
    );

    // Pivot rows into { races[], users[] } structure
    const racesMap = new Map<number, { id: number; name: string; country: string; date: string; race_type: string; round: number }>();
    const usersMap = new Map<number, { id: number; nickname: string; avatar_url: string | null; points_per_race: number[] }>();

    for (const row of result.rows) {
      if (!racesMap.has(row.race_id)) {
        racesMap.set(row.race_id, {
          id: row.race_id,
          name: row.race_name,
          country: row.country,
          date: row.race_date,
          race_type: row.race_type,
          round: row.round
        });
      }
      if (!usersMap.has(row.user_id)) {
        usersMap.set(row.user_id, {
          id: row.user_id,
          nickname: row.nickname,
          avatar_url: row.avatar_url,
          points_per_race: []
        });
      }
      usersMap.get(row.user_id)!.points_per_race.push(parseInt(row.points_earned));
    }

    // Champion points, once the season freeze has written them, are one more step after the last race
    const champions = await query(
      `SELECT user_id, driver_points + team_points AS points FROM season_picks
       WHERE season = $2 AND user_id = ANY($1) AND driver_points + team_points > 0`,
      [scope.userIds, season]
    );
    const races = Array.from(racesMap.values());
    if (champions.rows.length > 0 && races.length > 0) {
      const last = races[races.length - 1];
      races.push({ id: 0, name: 'Champions', country: '', date: last.date, race_type: 'champions', round: last.round });
      const points = new Map(champions.rows.map((r: any) => [r.user_id, Number(r.points)]));
      for (const user of usersMap.values()) user.points_per_race.push(points.get(user.id) ?? 0);
    }

    res.json({
      races,
      users: Array.from(usersMap.values())
    });
  } catch (error) {
    if (error instanceof GroupError) return sendGroupError(res, error);
    console.error('Get season history error:', error);
    res.status(500).json({ error: 'Failed to get season history' });
  }
};

// Deeper per-player breakdown than the standings table shows: prediction
// accuracy, exact-pick count, and a current scoring streak — computed from
// the same position-by-position comparison calculateRacePoints uses, since
// points_earned is only the summed total per prediction, not a breakdown.
export const getPlayerStats = async (req: Request, res: Response) => {
  try {
    const scope = await resolvePoule((req as any).userId, pouleOf(req));
    const season = await seasonFromQuery(req.query.season);
    const racesResult = await query(
      `SELECT id, race_name, race_type, race_date
       FROM races
       WHERE season = $1
         AND status IN ('completed', 'provisional')
       ORDER BY race_date ASC`,
      [season]
    );
    const races = racesResult.rows;

    if (races.length === 0) {
      return res.json([]);
    }

    const raceIds = races.map((r) => r.id);
    const raceById = new Map(races.map((r) => [r.id, r]));

    const [resultsResult, predictionsResult, sprintPredictionsResult, usersResult] = await Promise.all([
      query(
        `SELECT race_id, driver_id, position, 'main' as kind FROM race_results WHERE race_id = ANY($1)
         UNION ALL
         SELECT race_id, driver_id, position, 'sprint' as kind FROM sprint_results WHERE race_id = ANY($1)`,
        [raceIds]
      ),
      query(`SELECT * FROM predictions WHERE race_id = ANY($1)`, [raceIds]),
      query(`SELECT * FROM sprint_predictions WHERE race_id = ANY($1)`, [raceIds]),
      query(`SELECT id, nickname FROM users WHERE id = ANY($1)`, [scope.userIds]),
    ]);
    const seasonTotals = await getSeasonTotals(scope.userIds, season);
    const raceTotals = await getRaceTotals(scope.userIds, season); // the average is per race

    // resultsByRace[kind][raceId] -> [{ driver_id, position }]
    const resultsByRace: Record<'main' | 'sprint', Map<number, { driver_id: number; position: number }[]>> = {
      main: new Map(),
      sprint: new Map(),
    };
    for (const row of resultsResult.rows) {
      const kind = row.kind as 'main' | 'sprint';
      const list = resultsByRace[kind].get(row.race_id) ?? [];
      list.push({ driver_id: row.driver_id, position: row.position });
      resultsByRace[kind].set(row.race_id, list);
    }

    interface UserAgg {
      predictionsMade: number;
      positionsGuessed: number;
      exactPicks: number;
      bestRace: { name: string; points: number } | null;
      raceLog: { date: string; points: number }[];
    }
    const aggByUser = new Map<number, UserAgg>();
    const getAgg = (userId: number): UserAgg => {
      let agg = aggByUser.get(userId);
      if (!agg) {
        agg = { predictionsMade: 0, positionsGuessed: 0, exactPicks: 0, bestRace: null, raceLog: [] };
        aggByUser.set(userId, agg);
      }
      return agg;
    };

    const tally = (rows: any[], kind: 'main' | 'sprint', maxPositions: number, scoringPositions: number) => {
      for (const row of rows) {
        const race = raceById.get(row.race_id);
        if (!race) continue;

        const agg = getAgg(row.user_id);
        const results = resultsByRace[kind].get(row.race_id) ?? [];
        const pointsEarned = Number(row.points_earned) || 0;

        agg.predictionsMade += 1;
        agg.raceLog.push({ date: race.race_date, points: pointsEarned });
        if (!agg.bestRace || pointsEarned > agg.bestRace.points) {
          agg.bestRace = { name: race.race_name, points: pointsEarned };
        }

        for (let pos = 1; pos <= maxPositions; pos++) {
          const driverId = row[`position_${pos}`];
          if (driverId == null) continue;
          agg.positionsGuessed += 1;
          const actual = results.find((r) => r.driver_id === driverId);
          if (actual && actual.position <= scoringPositions && actual.position === pos) {
            agg.exactPicks += 1;
          }
        }
      }
    };

    tally(predictionsResult.rows, 'main', 10, 10);
    tally(sprintPredictionsResult.rows, 'sprint', 8, 8);

    const stats = usersResult.rows.map((user) => {
      const agg = aggByUser.get(user.id);
      if (!agg || agg.predictionsMade === 0) {
        return {
          id: user.id,
          nickname: user.nickname,
          total_points: seasonTotals.get(user.id) ?? 0,
          predictions_made: 0,
          avg_points_per_race: 0,
          accuracy_pct: 0,
          exact_picks: 0,
          current_streak: 0,
          best_race: null as { name: string; points: number } | null,
        };
      }

      const total = seasonTotals.get(user.id) ?? 0;
      const sortedLog = [...agg.raceLog].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
      let currentStreak = 0;
      for (const entry of sortedLog) {
        if (entry.points > 0) currentStreak += 1;
        else break;
      }

      return {
        id: user.id,
        nickname: user.nickname,
        total_points: total,
        predictions_made: agg.predictionsMade,
        avg_points_per_race: Math.round(((raceTotals.get(user.id) ?? 0) / agg.predictionsMade) * 10) / 10,
        accuracy_pct: agg.positionsGuessed > 0 ? Math.round((agg.exactPicks / agg.positionsGuessed) * 1000) / 10 : 0,
        exact_picks: agg.exactPicks,
        current_streak: currentStreak,
        best_race: agg.bestRace,
      };
    });

    stats.sort((a, b) => b.total_points - a.total_points);

    res.json(stats);
  } catch (error) {
    if (error instanceof GroupError) return sendGroupError(res, error);
    console.error('Get player stats error:', error);
    res.status(500).json({ error: 'Failed to get player stats' });
  }
};

// F1 points systems
const mainPointsMap: { [key: number]: number } = {
  1: 25, 2: 18, 3: 15, 4: 12, 5: 10, 6: 8, 7: 6, 8: 4, 9: 2, 10: 1
};

const sprintPointsMap: { [key: number]: number } = {
  1: 8, 2: 7, 3: 6, 4: 5, 5: 4, 6: 3, 7: 2, 8: 1
};

// Calculate points for all users after a race is completed
export const calculateRacePoints = async (raceId: number) => {
  try {
    // Get race info to determine type
    const raceQuery = await query('SELECT race_type FROM races WHERE id = $1', [raceId]);
    if (raceQuery.rows.length === 0) {
      console.log('Race not found:', raceId);
      return;
    }
    const raceType = raceQuery.rows[0].race_type || 'main';
    const isSprint = raceType === 'sprint';

    // Get race results from the correct table
    const resultsTable = isSprint ? 'sprint_results' : 'race_results';
    const resultsQuery = await query(
      `SELECT * FROM ${resultsTable} WHERE race_id = $1 ORDER BY position ASC`,
      [raceId]
    );

    const results = resultsQuery.rows;

    if (results.length === 0) {
      console.log('No race results found for race:', raceId);
      return;
    }

    // Get predictions from appropriate table
    const predictionTable = isSprint ? 'sprint_predictions' : 'predictions';
    const predictionsQuery = await query(
      `SELECT * FROM ${predictionTable} WHERE race_id = $1`,
      [raceId]
    );

    const predictions = predictionsQuery.rows;

    // Use appropriate points system
    const pointsMap = isSprint ? sprintPointsMap : mainPointsMap;
    const maxPositions = isSprint ? 8 : 10;
    const scoringPositions = isSprint ? 8 : 10;

    // First-retirement bonus (main race only): among drivers who DNF'd, the one
    // classified last completed the fewest laps — i.e. retired earliest. There's
    // no lap-of-retirement column to go on, so this is the best signal available.
    let firstOutDriverId: number | null = null;
    if (!isSprint) {
      const dnfResults = results.filter((r: any) => isDnfStatus(r.status));
      if (dnfResults.length > 0) {
        firstOutDriverId = dnfResults.reduce((worst: any, r: any) =>
          r.position > worst.position ? r : worst, dnfResults[0]).driver_id;
      }
    }

    // Calculate points for all predictions
    const predictionUpdates: { id: number; points: number; dnfBonus: number; userId: number }[] = [];

    for (const prediction of predictions) {
      let pointsEarned = 0;

      // Check each position
      for (let predictedPos = 1; predictedPos <= maxPositions; predictedPos++) {
        const predictedDriverId = prediction[`position_${predictedPos}`];

        // Find the actual position of the predicted driver
        const actualResult = results.find((r: any) => r.driver_id === predictedDriverId);

        if (actualResult && actualResult.position <= scoringPositions) {
          const basePoints = pointsMap[predictedPos] || 0;
          const posDiff = Math.abs(predictedPos - actualResult.position);

          if (posDiff === 0) {
            pointsEarned += basePoints;
          } else if (posDiff === 1) {
            pointsEarned += Math.round(basePoints * 0.5);
          }
        }
      }

      const dnfBonus = firstOutDriverId != null && prediction.dnf_pick === firstOutDriverId ? 25 : 0;
      pointsEarned += dnfBonus;

      predictionUpdates.push({ id: prediction.id, points: pointsEarned, dnfBonus, userId: prediction.user_id });
    }

    // Batch update predictions (single query instead of N queries)
    if (predictionUpdates.length > 0) {
      const predictionIds = predictionUpdates.map(p => p.id);
      const pointsCases = predictionUpdates.map(p => `WHEN ${p.id} THEN ${p.points}`).join(' ');
      // sprint_predictions has no dnf_pick/dnf_bonus_points columns — the bonus is main-race only
      const dnfSetClause = !isSprint
        ? `, dnf_bonus_points = CASE id ${predictionUpdates.map(p => `WHEN ${p.id} THEN ${p.dnfBonus}`).join(' ')} END`
        : '';

      await query(
        `UPDATE ${predictionTable}
         SET points_earned = CASE id ${pointsCases} END,
             is_locked = TRUE
             ${dnfSetClause}
         WHERE id = ANY($1)`,
        [predictionIds]
      );
      // No running total is kept: a season's total is summed from points_earned when it is shown
      // (services/seasonPoints.ts), so scoring a race can never mix two seasons.
    }

    console.log(`Points calculated for ${predictions.length} ${raceType} predictions for race ${raceId}`);
  } catch (error) {
    console.error('Calculate race points error:', error);
    throw error;
  }
};
