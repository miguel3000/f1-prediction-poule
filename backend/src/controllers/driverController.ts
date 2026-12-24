import { Request, Response } from 'express';
import { query } from '../config/database';
import * as jolpiService from '../services/jolpiService';
import { seasonFromQuery, seasonToLoad } from '../services/season';
import { loadRoster, saveRoster, type Roster } from '../services/driverRoster';

export const getDrivers = async (req: Request, res: Response) => {
  try {
    const seasonYear = await seasonFromQuery(req.query.season);

    const result = await query(
      'SELECT * FROM drivers WHERE season = $1 ORDER BY total_points DESC',
      [seasonYear]
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Get drivers error:', error);
    res.status(500).json({ error: 'Failed to get drivers' });
  }
};

export const getDriver = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const result = await query('SELECT * FROM drivers WHERE id = $1', [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Get driver error:', error);
    res.status(500).json({ error: 'Failed to get driver' });
  }
};

export const getDriverStandings = async (req: Request, res: Response) => {
  try {
    const seasonYear = await seasonFromQuery(req.query.season);

    // Wins and podiums come from our own stored grand prix results (sprints
    // don't count), which matches the official counts.
    const result = await query(
      `SELECT d.*,
              COALESCE(s.wins, 0)::int AS wins,
              COALESCE(s.podiums, 0)::int AS podiums
       FROM drivers d
       LEFT JOIN (
         SELECT rr.driver_id,
                COUNT(*) FILTER (WHERE rr.position = 1) AS wins,
                COUNT(*) FILTER (WHERE rr.position <= 3) AS podiums
         FROM race_results rr
         JOIN races r ON r.id = rr.race_id
         WHERE r.race_type = 'main' AND r.season = $1
         GROUP BY rr.driver_id
       ) s ON s.driver_id = d.id
       WHERE d.season = $1
       ORDER BY d.total_points DESC, d.name ASC`,
      [seasonYear]
    );

    // Get the most recent update timestamp
    const lastUpdateResult = await query(
      'SELECT MAX(updated_at) as last_updated FROM drivers WHERE season = $1',
      [seasonYear]
    );

    const lastUpdated = lastUpdateResult.rows[0]?.last_updated || null;

    res.json({
      drivers: result.rows,
      lastUpdated
    });
  } catch (error) {
    console.error('Get driver standings error:', error);
    res.status(500).json({ error: 'Failed to get driver standings' });
  }
};

// Official constructor standings (points per team), straight from Jolpi so
// mid-season driver swaps are counted for the team that actually scored.
export const getTeamStandings = async (req: Request, res: Response) => {
  try {
    const seasonYear = await seasonFromQuery(req.query.season);
    const standings = await jolpiService.getConstructorStandings(seasonYear);

    res.json(
      standings.map((s) => ({
        position: parseInt(s.position),
        name: s.Constructor.name,
        points: parseFloat(s.points),
        wins: parseInt(s.wins),
      }))
    );
  } catch (error) {
    console.error('Get team standings error:', error);
    res.status(500).json({ error: 'Failed to get team standings' });
  }
};

export const syncDrivers = async (req: Request, res: Response) => {
  try {
    const season = seasonToLoad(req.query.season);

    // OpenF1 first (services/driverRoster.ts: the latest entry list of the season, or the previous
    // season's carried over while the season has not started); Jolpi when OpenF1 has nothing or fails.
    let roster: Roster;
    try {
      roster = await loadRoster(season);
    } catch (error) {
      console.error('OpenF1 drivers failed, trying Jolpi:', (error as Error)?.message ?? error);
      roster = { source: 'none', fromSeason: season, drivers: [] };
    }
    // Only the season's own OpenF1 entry list knows the numbers on the cars
    const carNumbers = roster.source === 'season';
    if (roster.drivers.length === 0) {
      const jolpiDrivers = await jolpiService.getDrivers(season);
      roster = {
        source: jolpiDrivers.length > 0 ? 'season' : 'none',
        fromSeason: season,
        drivers: jolpiDrivers.map((d) => ({
          number: parseInt(d.permanentNumber),
          name: `${d.givenName} ${d.familyName}`,
          nameAcronym: d.code || d.familyName.substring(0, 3).toUpperCase(),
          team: 'Unknown', // Jolpi doesn't provide team in drivers endpoint
          nationality: d.nationality,
          imageUrl: null,
        })),
      };
    }
    if (roster.drivers.length === 0) {
      return res.status(404).json({ error: `No ${season} drivers yet, neither at OpenF1 nor at Jolpi` });
    }

    const { saved, removed } = await saveRoster(season, roster.drivers, { carNumbers });
    const removedNote = removed > 0 ? ` ${removed} driver(s) who are no longer on the list were removed.` : '';
    const message = roster.source === 'carried_over'
      ? `OpenF1 has no ${season} entry list yet (it appears once the first session of the season has run). ` +
        `Loaded the ${roster.fromSeason} drivers as a provisional ${season} roster: drivers who moved or joined are not in it. ` +
        `Run Sync Drivers again after the first practice.${removedNote}`
      : `Drivers synchronized successfully.${removedNote}`;

    // Fetch and update championship points from Jolpi
    try {
      const standings = await jolpiService.getDriverStandings(season);
      let pointsUpdated = 0;

      for (const standing of standings) {
        const driverNumber = parseInt(standing.Driver.permanentNumber);
        const points = parseInt(standing.points);

        const updateResult = await query(
          `UPDATE drivers
           SET total_points = $1, updated_at = CURRENT_TIMESTAMP
           WHERE driver_number = $2 AND season = $3`,
          [points, driverNumber, season]
        );

        if (updateResult.rowCount && updateResult.rowCount > 0) {
          pointsUpdated++;
        }
      }

      res.json({
        message,
        source: roster.source,
        fromSeason: roster.fromSeason,
        driversCount: saved,
        removed,
        pointsUpdated
      });
    } catch (standingsError) {
      console.error('Error syncing driver points:', standingsError);
      // Still return success for driver info, but note points sync failed
      res.json({
        message: `${message} (basic info only)`,
        source: roster.source,
        fromSeason: roster.fromSeason,
        driversCount: saved,
        removed,
        pointsWarning: 'Failed to sync championship points'
      });
    }
  } catch (error) {
    console.error('Sync drivers error:', error);
    res.status(500).json({ error: 'Failed to sync drivers' });
  }
};

export const syncDriverStandings = async (req: Request, res: Response) => {
  try {
    const season = await seasonFromQuery(req.query.season);
    const standings = await jolpiService.getDriverStandings(season);

    // Fetch all existing drivers for this season (single query)
    const existingDrivers = await query(
      'SELECT id, driver_number, UPPER(name) as name_upper FROM drivers WHERE season = $1',
      [season]
    );
    const driverByNumber = new Map(existingDrivers.rows.map((d: any) => [d.driver_number, d.id]));
    const driverByName = new Map(existingDrivers.rows.map((d: any) => [d.name_upper, d.id]));

    // Build batch update data
    const updatesByNumber: { id: number; points: number; nationality: string }[] = [];
    const updatesByName: { id: number; points: number; nationality: string }[] = [];
    let notFound = 0;

    for (const standing of standings) {
      const driverNumber = parseInt(standing.Driver.permanentNumber);
      const points = parseInt(standing.points);
      const driverName = `${standing.Driver.givenName} ${standing.Driver.familyName}`;
      const nationality = standing.Driver.nationality;

      // Try matching by driver number first
      let driverId = driverByNumber.get(driverNumber);
      if (driverId) {
        updatesByNumber.push({ id: driverId, points, nationality });
      } else {
        // Try matching by name
        driverId = driverByName.get(driverName.toUpperCase());
        if (driverId) {
          updatesByName.push({ id: driverId, points, nationality });
        } else {
          notFound++;
          console.log(`Driver ${driverName} (#${driverNumber}) not found in database`);
        }
      }
    }

    // Batch update using a single query with CASE statements
    const allUpdates = [...updatesByNumber, ...updatesByName];
    if (allUpdates.length > 0) {
      const ids = allUpdates.map(u => u.id);
      const pointsCases = allUpdates.map(u => `WHEN ${u.id} THEN ${u.points}`).join(' ');
      const nationalityCases = allUpdates.map(u => `WHEN ${u.id} THEN '${u.nationality.replace(/'/g, "''")}'`).join(' ');

      await query(
        `UPDATE drivers
         SET total_points = CASE id ${pointsCases} END,
             nationality = CASE id ${nationalityCases} END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ANY($1)`,
        [ids]
      );
    }

    res.json({
      message: 'Driver standings synchronized successfully',
      updated: allUpdates.length,
      notFound,
      nameMatched: updatesByName.length,
      total: standings.length
    });
  } catch (error) {
    console.error('Sync driver standings error:', error);
    res.status(500).json({ error: 'Failed to sync driver standings' });
  }
};
