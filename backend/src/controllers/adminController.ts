import { decideRace, applyDecision, notifyAdminOfDecision, compareRace } from '../services/resultCheckService';
import { markResultsSynced } from '../services/raceStatus';
import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { query } from '../config/database';
import * as jolpiService from '../services/jolpiService';
import * as openF1Service from '../services/openF1Service';
import { calculateRacePoints } from './leaderboardController';
import { sendBroadcastEmail, sendPersonalRaceResults, sendPitwallApproved } from '../services/emailService';
import { f1Cache } from '../utils/cache';
import { maskedError } from '../utils/maskAddresses';
import { activeSeason, seasonFromQuery } from '../services/season';
import { seasonPointsCte, getSeasonTotals } from '../services/seasonPoints';

const SALT_ROUNDS = 10;

// Store last run info in memory (persists until server restart)
const cronJobStatus: {
  [key: string]: {
    lastRun: Date | null;
    lastStatus: 'success' | 'error' | 'running' | null;
    lastMessage: string | null;
    isRunning: boolean;
  };
} = {
  syncDriverStandings: { lastRun: null, lastStatus: null, lastMessage: null, isRunning: false },
  syncRaceResults: { lastRun: null, lastStatus: null, lastMessage: null, isRunning: false },
  copyMissingPredictions: { lastRun: null, lastStatus: null, lastMessage: null, isRunning: false },
  sendProvisionalResults: { lastRun: null, lastStatus: null, lastMessage: null, isRunning: false },
  processFinalResults: { lastRun: null, lastStatus: null, lastMessage: null, isRunning: false },
};

export const getAllUsers = async (req: Request, res: Response) => {
  try {
    const season = await seasonFromQuery(req.query.season);
    const result = await query(
      `WITH ${seasonPointsCte('$1')}
       SELECT u.id, u.nickname, u.email, u.avatar_url, COALESCE(spt.points, 0) AS total_points, u.is_admin, u.pitwall_access,
              u.can_start_groups, u.plays_in_main, u.created_at
       FROM users u
       LEFT JOIN season_points spt ON spt.user_id = u.id
       ORDER BY u.created_at DESC`,
      [season]
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Get all users error:', error);
    res.status(500).json({ error: 'Failed to get users' });
  }
};

// Grant or revoke a player's access to the player Pit Wall.
export const setPitwallAccess = async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { enabled } = req.body || {};

    if (Number.isNaN(id) || typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'A user id and enabled (true/false) are required' });
    }

    const result = await query(
      'UPDATE users SET pitwall_access = $1 WHERE id = $2 RETURNING id, nickname, pitwall_access',
      [enabled, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Set pit wall access error:', error);
    res.status(500).json({ error: 'Failed to update Pit Wall access' });
  }
};

// Lets one player start groups (group play). Off by default; only the owner of the site switches it.
export const setGroupStarter = async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { enabled } = req.body || {};

    if (Number.isNaN(id) || typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'A user id and enabled (true/false) are required' });
    }

    const result = await query(
      'UPDATE users SET can_start_groups = $1 WHERE id = $2 RETURNING id, nickname, can_start_groups',
      [enabled, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Set group starter error:', error);
    res.status(500).json({ error: 'Failed to update group access' });
  }
};

// Everyone's submitted ideas, pending first, for the admin to review.
export const listPitwallIdeas = async (req: Request, res: Response) => {
  try {
    const result = await query(
      `SELECT i.id, i.kind, i.title, i.description, i.status, i.admin_note,
              i.created_at, i.decided_at, u.nickname
       FROM pitwall_ideas i
       JOIN users u ON u.id = i.user_id
       ORDER BY (i.status = 'pending') DESC, i.created_at DESC`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('List pit wall ideas (admin) error:', error);
    res.status(500).json({ error: 'Failed to load Pit Wall ideas' });
  }
};

// Approve or decline a pending idea, or mark a pending message handled. The WHERE status = 'pending'
// makes the decision happen exactly once, so a double click can't send two emails or flip a decline
// into an approval. A message is only ever handled, an idea only approved or declined.
export const decidePitwallIdea = async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { status } = req.body || {};
    const adminNote =
      typeof req.body?.adminNote === 'string' && req.body.adminNote.trim()
        ? req.body.adminNote.trim().slice(0, 1000)
        : null;

    if (Number.isNaN(id) || !['approved', 'declined', 'handled'].includes(status)) {
      return res.status(400).json({ error: 'status must be approved, declined or handled' });
    }

    const result = await query(
      `UPDATE pitwall_ideas
       SET status = $1, admin_note = $2, decided_at = NOW()
       WHERE id = $3 AND status = 'pending' AND (kind = 'message') = $4
       RETURNING id, user_id, kind, title, description, status, admin_note, created_at, decided_at`,
      [status, adminNote, id, status === 'handled']
    );
    if (result.rows.length === 0) {
      // Still waiting means the status did not fit its kind; anything else was decided before or is gone.
      const current = await query('SELECT kind, status FROM pitwall_ideas WHERE id = $1', [id]);
      if (current.rows[0]?.status === 'pending') {
        return res.status(400).json({
          error:
            current.rows[0].kind === 'message'
              ? 'A message can only be marked handled'
              : 'An idea can only be approved or declined',
        });
      }
      return res.status(409).json({ error: 'That idea was already reviewed, or no longer exists' });
    }
    const idea = result.rows[0];

    // The decision is already saved; a mail problem must not undo or fail it.
    if (status === 'approved') {
      try {
        const owner = await query('SELECT nickname FROM users WHERE id = $1', [idea.user_id]);
        await sendPitwallApproved({
          nickname: owner.rows[0]?.nickname || 'A player',
          kind: idea.kind,
          title: idea.title,
          description: idea.description,
          adminNote: idea.admin_note,
        });
      } catch (mailError) {
        console.error('Pit Wall approval email failed:', maskedError(mailError));
      }
    }

    res.json(idea);
  } catch (error) {
    console.error('Decide pit wall idea error:', error);
    res.status(500).json({ error: 'Failed to save the decision' });
  }
};

export const deleteUser = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // Check if user exists
    const userResult = await query('SELECT * FROM users WHERE id = $1', [id]);

    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = userResult.rows[0];

    if (user.is_admin) {
      return res.status(400).json({ error: 'Cannot delete an admin account' });
    }

    // Delete user (cascade will handle related records)
    await query('DELETE FROM users WHERE id = $1', [id]);

    res.json({
      message: 'User deleted successfully',
      deletedUser: {
        id: user.id,
        nickname: user.nickname,
        email: user.email
      }
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
};

// Get cronjob status and configuration
export const getCronJobs = async (req: Request, res: Response) => {
  try {
    const season = await activeSeason();

    // Get last sync times from database
    const driverLastUpdate = await query(
      'SELECT MAX(updated_at) as last_updated FROM drivers WHERE season = $1',
      [season]
    );
    const raceLastUpdate = await query(
      'SELECT MAX(updated_at) as last_updated FROM races WHERE season = $1',
      [season]
    );

    // Get count of completed races and pending races
    const raceStats = await query(
      `SELECT
        COUNT(*) FILTER (WHERE status = 'completed') as completed_races,
        COUNT(*) FILTER (WHERE status = 'provisional') as provisional_races,
        COUNT(*) FILTER (WHERE status = 'upcoming' AND race_date < NOW()) as pending_races,
        COUNT(*) FILTER (WHERE status = 'upcoming' AND race_date > NOW()) as upcoming_races
       FROM races WHERE season = $1`,
      [season]
    );

    // Get races needing provisional results (finished 5min-3hrs ago, not sent yet)
    const provisionalPending = await query(
      `SELECT COUNT(*) as count FROM races
       WHERE season = $1
         AND race_date < NOW() - INTERVAL '5 minutes'
         AND race_date > NOW() - INTERVAL '3 hours'
         AND provisional_results_sent = FALSE
         AND status = 'upcoming'`,
      [season]
    );

    // Get races needing final results (24+ hours old, provisional status)
    const finalPending = await query(
      `SELECT COUNT(*) as count FROM races
       WHERE season = $1
         AND race_date < NOW() - INTERVAL '24 hours'
         AND final_results_processed = FALSE
         AND status = 'provisional'`,
      [season]
    );

    // Get races that just locked (for copy missing predictions)
    const copyPredictionsPending = await query(
      `SELECT COUNT(*) as count FROM races
       WHERE season = $1
         AND race_date - INTERVAL '1 minute' < NOW()
         AND race_date - INTERVAL '1 minute' > NOW() - INTERVAL '10 minutes'
         AND status = 'upcoming'`,
      [season]
    );

    const cronJobs = [
      {
        id: 'syncDriverStandings',
        name: 'Sync Driver Standings',
        description: 'Updates F1 championship points from Jolpi Ergast API',
        schedule: '0 9 * * 1,4',
        scheduleHuman: 'Monday & Thursday at 09:00 UTC',
        lastDataUpdate: driverLastUpdate.rows[0]?.last_updated || null,
        canTrigger: true,
        ...cronJobStatus.syncDriverStandings
      },
      {
        id: 'syncRaceResults',
        name: 'Sync Race Results',
        description: 'Imports race results and calculates prediction points',
        schedule: '15 9 * * 1,4',
        scheduleHuman: 'Monday & Thursday at 09:15 UTC',
        lastDataUpdate: raceLastUpdate.rows[0]?.last_updated || null,
        pendingRaces: parseInt(raceStats.rows[0]?.pending_races || '0'),
        canTrigger: true,
        ...cronJobStatus.syncRaceResults
      },
      {
        id: 'copyMissingPredictions',
        name: 'Copy Missing Predictions',
        description: 'Copies last prediction for users who forgot to submit before race lock',
        schedule: '*/2 12-18 * * 0',
        scheduleHuman: 'Sundays 12:00-18:00 UTC (every 2 min)',
        lastDataUpdate: null,
        pendingRaces: parseInt(copyPredictionsPending.rows[0]?.count || '0'),
        canTrigger: false,
        ...cronJobStatus.copyMissingPredictions
      },
      {
        id: 'sendProvisionalResults',
        name: 'Send Provisional Results',
        description: 'Sends provisional results email ~5 minutes after race ends',
        schedule: '*/5 12-20 * * 0',
        scheduleHuman: 'Sundays 12:00-20:00 UTC (every 5 min)',
        lastDataUpdate: null,
        pendingRaces: parseInt(provisionalPending.rows[0]?.count || '0'),
        canTrigger: false,
        ...cronJobStatus.sendProvisionalResults
      },
      {
        id: 'processFinalResults',
        name: 'Process Final Results',
        description: 'Recalculates points 24h after race (accounts for DQs/penalties), sends final email. Results Check can run it for one race on any day',
        schedule: '0 2-22 * * 0,1',
        scheduleHuman: 'Sundays and Mondays 02:00-22:00 UTC (hourly)',
        lastDataUpdate: null,
        pendingRaces: parseInt(finalPending.rows[0]?.count || '0'),
        canTrigger: false,
        ...cronJobStatus.processFinalResults
      }
    ];

    res.json({
      cronJobs,
      stats: {
        completedRaces: parseInt(raceStats.rows[0]?.completed_races || '0'),
        provisionalRaces: parseInt(raceStats.rows[0]?.provisional_races || '0'),
        pendingRaces: parseInt(raceStats.rows[0]?.pending_races || '0'),
        upcomingRaces: parseInt(raceStats.rows[0]?.upcoming_races || '0')
      }
    });
  } catch (error) {
    console.error('Get cron jobs error:', error);
    res.status(500).json({ error: 'Failed to get cron job status' });
  }
};

// Manually trigger driver standings sync
export const triggerDriverStandingsSync = async (req: Request, res: Response) => {
  if (cronJobStatus.syncDriverStandings.isRunning) {
    return res.status(409).json({ error: 'Sync is already running' });
  }

  cronJobStatus.syncDriverStandings.isRunning = true;
  cronJobStatus.syncDriverStandings.lastStatus = 'running';

  // Run async but respond immediately
  res.json({ message: 'Driver standings sync started', status: 'running' });

  try {
    const season = await seasonFromQuery(req.query.season);
    const standings = await jolpiService.getDriverStandings(season);

    // Fetch all existing drivers for this season
    const existingDrivers = await query(
      'SELECT id, driver_number, UPPER(name) as name_upper FROM drivers WHERE season = $1',
      [season]
    );
    const driverByNumber = new Map(existingDrivers.rows.map((d: any) => [d.driver_number, d.id]));
    const driverByName = new Map(existingDrivers.rows.map((d: any) => [d.name_upper, d.id]));

    const updates: { id: number; points: number; nationality: string }[] = [];
    let notFound = 0;

    for (const standing of standings) {
      const driverNumber = parseInt(standing.Driver.permanentNumber);
      const points = parseInt(standing.points);
      const driverName = `${standing.Driver.givenName} ${standing.Driver.familyName}`;
      const nationality = standing.Driver.nationality;

      let driverId = driverByNumber.get(driverNumber);
      if (!driverId) {
        driverId = driverByName.get(driverName.toUpperCase());
      }

      if (driverId) {
        updates.push({ id: driverId, points, nationality });
      } else {
        notFound++;
      }
    }

    // Batch update
    if (updates.length > 0) {
      const ids = updates.map(u => u.id);
      const pointsCases = updates.map(u => `WHEN ${u.id} THEN ${u.points}`).join(' ');
      const nationalityCases = updates.map(u => `WHEN ${u.id} THEN '${u.nationality.replace(/'/g, "''")}'`).join(' ');

      await query(
        `UPDATE drivers
         SET total_points = CASE id ${pointsCases} END,
             nationality = CASE id ${nationalityCases} END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ANY($1)`,
        [ids]
      );
    }

    cronJobStatus.syncDriverStandings.lastRun = new Date();
    cronJobStatus.syncDriverStandings.lastStatus = 'success';
    cronJobStatus.syncDriverStandings.lastMessage = `Updated ${updates.length} drivers, ${notFound} not found`;
    cronJobStatus.syncDriverStandings.isRunning = false;

    console.log(`[ADMIN] Driver standings sync completed: ${updates.length} updated, ${notFound} not found`);
  } catch (error: any) {
    cronJobStatus.syncDriverStandings.lastRun = new Date();
    cronJobStatus.syncDriverStandings.lastStatus = 'error';
    cronJobStatus.syncDriverStandings.lastMessage = error.message || 'Unknown error';
    cronJobStatus.syncDriverStandings.isRunning = false;

    console.error('[ADMIN] Driver standings sync error:', error);
  }
};

// Return lightweight sync status (for frontend polling)
export const getSyncStatus = async (req: Request, res: Response) => {
  res.json(cronJobStatus);
};

// Diagnostic endpoint: shows races needing sync and tests Jolpi API connectivity
export const getSyncDiagnosis = async (req: Request, res: Response) => {
  try {
    const season = await seasonFromQuery(req.query.season);

    // Races that have passed and have NO results yet
    const pendingResult = await query(
      `SELECT r.id, r.season, r.round, r.race_name, r.race_date, r.race_type, r.status
       FROM races r
       WHERE r.season = $1
         AND r.race_date < NOW()
         AND (
           (r.race_type = 'main' AND NOT EXISTS (SELECT 1 FROM race_results WHERE race_id = r.id))
           OR
           (r.race_type = 'sprint' AND NOT EXISTS (SELECT 1 FROM sprint_results WHERE race_id = r.id))
         )
       ORDER BY r.race_date DESC`,
      [season]
    );

    // Races that have results already
    const syncedResult = await query(
      `SELECT r.id, r.round, r.race_name, r.race_type, r.status,
              (SELECT COUNT(*) FROM race_results WHERE race_id = r.id) as main_result_count,
              (SELECT COUNT(*) FROM sprint_results WHERE race_id = r.id) as sprint_result_count
       FROM races r
       WHERE r.season = $1
         AND r.race_date < NOW()
       ORDER BY r.race_date DESC`,
      [season]
    );

    // Test Jolpi API availability for the most recent pending round
    const apiTests: any[] = [];
    const testRaces = pendingResult.rows.slice(0, 3);
    for (const race of testRaces) {
      try {
        const isSprint = race.race_type === 'sprint';
        const results = isSprint
          ? await jolpiService.getSprintResults(race.season, race.round)
          : await jolpiService.getRaceResults(race.season, race.round);
        apiTests.push({
          race: race.race_name,
          round: race.round,
          type: race.race_type,
          apiReturned: results.length,
          status: results.length > 0 ? 'available' : 'no_data'
        });
      } catch (err: any) {
        apiTests.push({
          race: race.race_name,
          round: race.round,
          type: race.race_type,
          apiReturned: 0,
          status: 'error',
          error: err.message
        });
      }
    }

    // Cache stats
    const cacheStats = f1Cache.stats();

    res.json({
      pendingSync: pendingResult.rows,
      syncedRaces: syncedResult.rows,
      apiTests,
      cacheStats,
      lastSyncStatus: cronJobStatus.syncRaceResults
    });
  } catch (error: any) {
    console.error('[ADMIN] Sync diagnosis error:', error);
    res.status(500).json({ error: error.message || 'Diagnosis failed' });
  }
};

// Manually trigger race results sync
// Pass ?force=true to re-sync ALL past races that already have results (recalculates points)
// Pass ?raceId=<id> to target one specific race regardless of force/existing-results state
export const triggerRaceResultsSync = async (req: Request, res: Response) => {
  if (cronJobStatus.syncRaceResults.isRunning) {
    return res.status(409).json({ error: 'Sync is already running' });
  }

  const force = req.query.force === 'true';
  const raceIdRaw = req.query.raceId as string | undefined;
  const raceId = raceIdRaw ? parseInt(raceIdRaw, 10) : null;

  if (raceIdRaw && (raceId === null || isNaN(raceId) || raceId <= 0)) {
    return res.status(400).json({ error: 'raceId must be a positive integer' });
  }

  cronJobStatus.syncRaceResults.isRunning = true;
  cronJobStatus.syncRaceResults.lastStatus = 'running';

  // Respond immediately; sync runs in background
  res.json({ message: 'Race results sync started', status: 'running', force, raceId });

  try {
    const season = await seasonFromQuery(req.query.season);

    let racesResult;
    if (raceId) {
      // Target one specific race — picking it is itself the "please recalculate" signal
      racesResult = await query(
        `SELECT r.id, r.season, r.round, r.race_name, r.race_date, r.race_type
         FROM races r
         WHERE r.season = $1 AND r.id = $2 AND r.race_date < NOW()`,
        [season, raceId]
      );
    } else if (force) {
      // Force: grab ALL past races regardless of existing results
      racesResult = await query(
        `SELECT r.id, r.season, r.round, r.race_name, r.race_date, r.race_type
         FROM races r
         WHERE r.season = $1 AND r.race_date < NOW()
         ORDER BY r.race_date DESC`,
        [season]
      );
    } else {
      // Normal: only races with no results yet
      racesResult = await query(
        `SELECT r.id, r.season, r.round, r.race_name, r.race_date, r.race_type
         FROM races r
         WHERE r.season = $1
           AND r.race_date < NOW()
           AND (
             (r.race_type = 'main' AND NOT EXISTS (SELECT 1 FROM race_results WHERE race_id = r.id))
             OR
             (r.race_type = 'sprint' AND NOT EXISTS (SELECT 1 FROM sprint_results WHERE race_id = r.id))
           )
         ORDER BY r.race_date DESC`,
        [season]
      );
    }

    const races = racesResult.rows;

    if (races.length === 0) {
      cronJobStatus.syncRaceResults.lastRun = new Date();
      cronJobStatus.syncRaceResults.lastStatus = 'success';
      cronJobStatus.syncRaceResults.lastMessage = raceId
        ? 'Race not found, or it has not happened yet.'
        : 'No races found to sync. All past races already have results. Use Force Re-sync to recalculate points.';
      cronJobStatus.syncRaceResults.isRunning = false;
      return;
    }

    let totalInserted = 0;
    let racesProcessed = 0;
    let racesSkipped = 0;
    const raceLog: string[] = [];

    for (const race of races) {
      try {
        const isSprint = race.race_type === 'sprint';
        const resultsTable = isSprint ? 'sprint_results' : 'race_results';

        // Compare Jolpi, OpenF1 and the F1 live feed. Confirmed results are applied;
        // when the sources disagree nothing changes unless this sync was forced (or
        // aimed at this one race), in which case the first source in priority order is used.
        const decision = await decideRace(race, 'manual', { force: force || !!raceId });
        await notifyAdminOfDecision(race, 'manual', decision);

        if (decision.action !== 'apply') {
          const label = `${race.race_name}${isSprint ? ' (Sprint)' : ''}`;
          console.log(`[ADMIN] ${label}: ${decision.reason}`);
          raceLog.push(
            decision.action === 'hold'
              ? `⚠ ${label}: sources disagree — nothing changed. Compare them below, then Force Re-sync this race.`
              : `⚠ ${label}: ${decision.reason}`
          );
          racesSkipped++;
          continue;
        }

        const dataSource = decision.rowsFrom as string;
        const applied = await applyDecision(race, decision);
        const insertedCount = applied.inserted;
        totalInserted += insertedCount;
        if (decision.warning) raceLog.push(`⚠ ${race.race_name}: ${decision.warning}`);

        // Update race status (a race still waiting for its final run stays provisional)
        await markResultsSynced(race.id);

        // Calculate points using the unified function (handles both main and sprint)
        await calculateRacePoints(race.id);
        racesProcessed++;

        const topThree = applied.podium.slice(0, 3).map(r => `P${r.position}:${r.driverName}`).join(', ');
        raceLog.push(`✓ ${race.race_name} (${isSprint ? 'Sprint' : 'Main'}) [${dataSource}]: ${insertedCount} results — ${topThree}`);
        console.log(`[ADMIN] Synced ${race.race_name}: ${insertedCount} results`);

      } catch (error: any) {
        raceLog.push(`✗ ${race.race_name}: ${error.message}`);
        console.error(`[ADMIN] Error syncing race ${race.race_name}:`, error);
      }
    }

    cronJobStatus.syncRaceResults.lastRun = new Date();
    cronJobStatus.syncRaceResults.lastStatus = 'success';
    cronJobStatus.syncRaceResults.lastMessage = [
      `Processed ${racesProcessed} race(s), inserted ${totalInserted} results, skipped ${racesSkipped}`,
      ...raceLog
    ].join('\n');
    cronJobStatus.syncRaceResults.isRunning = false;

    console.log(`[ADMIN] Race results sync completed: ${racesProcessed} races, ${totalInserted} results`);
  } catch (error: any) {
    cronJobStatus.syncRaceResults.lastRun = new Date();
    cronJobStatus.syncRaceResults.lastStatus = 'error';
    cronJobStatus.syncRaceResults.lastMessage = error.message || 'Unknown error';
    cronJobStatus.syncRaceResults.isRunning = false;

    console.error('[ADMIN] Race results sync error:', error);
  }
};

// Send broadcast email to all users
export const sendBroadcastToAllUsers = async (req: Request, res: Response) => {
  try {
    const { subject, message } = req.body;

    if (!subject || !message) {
      return res.status(400).json({ error: 'Subject and message are required' });
    }

    if (subject.length > 100) {
      return res.status(400).json({ error: 'Subject must be 100 characters or less' });
    }

    if (message.length > 5000) {
      return res.status(400).json({ error: 'Message must be 5000 characters or less' });
    }

    // Get all users who haven't opted out of announcement emails
    const usersResult = await query('SELECT id, email, nickname, language FROM users WHERE email_opt_out = FALSE ORDER BY nickname');
    const users = usersResult.rows;

    if (users.length === 0) {
      return res.status(400).json({ error: 'No subscribed users found' });
    }

    // Send emails to all users
    let successCount = 0;
    let failCount = 0;
    const failures: string[] = [];

    for (const user of users) {
      const unsubscribeToken = jwt.sign({ userId: user.id, purpose: 'unsubscribe' }, process.env.JWT_SECRET!);
      const unsubscribeUrl = `${process.env.FRONTEND_URL}/api/auth/unsubscribe?token=${unsubscribeToken}`;
      const success = await sendBroadcastEmail(user.email, user.nickname, subject, message, unsubscribeUrl, user.language);
      if (success) {
        successCount++;
      } else {
        failCount++;
        failures.push(user.nickname);
      }
    }

    console.log(`[ADMIN] Broadcast email sent: ${successCount} success, ${failCount} failed`);

    res.json({
      message: `Broadcast sent to ${successCount} user(s)`,
      successCount,
      failCount,
      failures: failures.length > 0 ? failures : undefined
    });
  } catch (error) {
    console.error('Send broadcast error:', error);
    res.status(500).json({ error: 'Failed to send broadcast' });
  }
};

// Send personal prediction results email for the last completed race to all players
export const sendLastRaceResults = async (req: Request, res: Response) => {
  try {
    // Find the most recently completed race (in January that is still last season's final race)
    const raceResult = await query(
      `SELECT * FROM races
       WHERE status IN ('completed', 'provisional')
       ORDER BY race_date DESC LIMIT 1`
    );

    if (raceResult.rows.length === 0) {
      return res.status(404).json({ error: 'No completed races found' });
    }

    const race = raceResult.rows[0];
    const isSprint = race.race_type === 'sprint';
    const maxPositions = isSprint ? 8 : 10;
    const resultsTable = isSprint ? 'sprint_results' : 'race_results';
    const predictionsTable = isSprint ? 'sprint_predictions' : 'predictions';

    // Get actual race results with driver names
    const actualsResult = await query(
      `SELECT rr.position, d.name AS driver_name
       FROM ${resultsTable} rr
       JOIN drivers d ON rr.driver_id = d.id
       WHERE rr.race_id = $1
       ORDER BY rr.position ASC`,
      [race.id]
    );
    const actuals = actualsResult.rows.map((r: any) => ({ position: r.position, driverName: r.driver_name }));

    // Get all users with predictions for this race
    const posColumns = Array.from({ length: maxPositions }, (_, i) => `p.position_${i + 1}`).join(', ');
    const predictionsResult = await query(
      `SELECT p.user_id, u.email, u.nickname, u.language, p.points_earned, ${posColumns}
       FROM ${predictionsTable} p
       JOIN users u ON p.user_id = u.id
       WHERE p.race_id = $1`,
      [race.id]
    );
    const seasonTotals = await getSeasonTotals(predictionsResult.rows.map((r: any) => r.user_id), race.season);

    if (predictionsResult.rows.length === 0) {
      return res.status(404).json({ error: `No predictions found for ${race.race_name}` });
    }

    // Collect all driver IDs we need to resolve
    const allDriverIds = new Set<number>();
    for (const pred of predictionsResult.rows) {
      for (let i = 1; i <= maxPositions; i++) {
        const driverId = pred[`position_${i}`];
        if (driverId) allDriverIds.add(driverId);
      }
    }

    const driversResult = await query(
      `SELECT id, name, team FROM drivers WHERE id = ANY($1)`,
      [Array.from(allDriverIds)]
    );
    const driverInfoMap = new Map<number, { name: string; team: string }>(
      driversResult.rows.map((d: any) => [d.id, { name: d.name, team: d.team }])
    );

    // Send email to each user
    let successCount = 0;
    let failCount = 0;

    for (const pred of predictionsResult.rows) {
      const predictions = [];
      for (let i = 1; i <= maxPositions; i++) {
        const driverId = pred[`position_${i}`];
        const driverInfo = driverId ? driverInfoMap.get(driverId) : undefined;
        predictions.push({
          position: i,
          driverName: driverInfo?.name || 'Unknown',
          team: driverInfo?.team
        });
      }

      const ok = await sendPersonalRaceResults(
        pred.email,
        pred.nickname,
        race.race_name,
        race.race_type,
        predictions,
        actuals,
        pred.points_earned || 0,
        seasonTotals.get(pred.user_id) ?? 0,
        pred.language
      );

      if (ok) successCount++; else failCount++;
    }

    console.log(`[ADMIN] Personal race results emails sent for ${race.race_name}: ${successCount} success, ${failCount} failed`);

    res.json({
      message: `Emails sent for ${race.race_name}`,
      raceName: race.race_name,
      sent: successCount,
      failed: failCount,
      total: predictionsResult.rows.length
    });
  } catch (error) {
    console.error('Send last race results error:', error);
    res.status(500).json({ error: 'Failed to send race results emails' });
  }
};

// Get which users have (and haven't) submitted a prediction for a given race
export const getRacePredictionStatus = async (req: Request, res: Response) => {
  try {
    const { raceId } = req.params;

    const raceResult = await query(`SELECT * FROM races WHERE id = $1`, [raceId]);
    if (raceResult.rows.length === 0) {
      return res.status(404).json({ error: 'Race not found' });
    }

    const race = raceResult.rows[0];
    const predictionsTable = race.race_type === 'sprint' ? 'sprint_predictions' : 'predictions';

    const statusResult = await query(
      `SELECT u.id, u.nickname, u.email, (p.user_id IS NOT NULL) AS "hasPredicted"
       FROM users u
       LEFT JOIN ${predictionsTable} p ON p.user_id = u.id AND p.race_id = $1
       ORDER BY (p.user_id IS NULL) DESC, u.nickname ASC`,
      [race.id]
    );

    res.json({
      raceName: race.race_name,
      raceType: race.race_type,
      predicted: statusResult.rows.filter((r: any) => r.hasPredicted).length,
      total: statusResult.rows.length,
      users: statusResult.rows
    });
  } catch (error) {
    console.error('Get race prediction status error:', error);
    res.status(500).json({ error: 'Failed to get race prediction status' });
  }
};

// Set password for a user (admin function)
export const setUserPassword = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { password } = req.body;

    if (!password) {
      return res.status(400).json({ error: 'Password is required' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    // Check if user exists
    const userResult = await query('SELECT id, nickname, email FROM users WHERE id = $1', [userId]);

    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = userResult.rows[0];

    // Hash password
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    // Update user with password
    await query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, userId]);

    console.log(`[ADMIN] Password set for user ${user.nickname}`);

    res.json({
      message: `Password set for ${user.nickname}`,
      user: {
        id: user.id,
        nickname: user.nickname,
        email: user.email
      }
    });
  } catch (error) {
    console.error('Set user password error:', error);
    res.status(500).json({ error: 'Failed to set password' });
  }
};

export const triggerQualifyingSync = async (req: Request, res: Response) => {
  const force = req.query.force === 'true';
  const season = await seasonFromQuery(req.query.season);

  try {
    // qualifying_date is not populated — use race_date - 1 day as proxy
    const racesResult = await query(
      `SELECT r.id, r.season, r.round, r.race_name, r.race_date
       FROM races r
       WHERE r.season = $1
         AND r.race_type = 'main'
         AND r.race_date - INTERVAL '1 day' < NOW()
         ${force ? '' : 'AND NOT EXISTS (SELECT 1 FROM qualifying_results WHERE race_id = r.id)'}
       ORDER BY r.race_date DESC
       LIMIT 1`,
      [season]
    );

    if (racesResult.rows.length === 0) {
      return res.json({
        message: force
          ? 'No past races found for this season yet.'
          : 'Qualifying already synced for all past races. Use "Force re-sync" to overwrite.',
        synced: 0,
      });
    }

    const race = racesResult.rows[0];
    jolpiService.clearRaceCache(race.season, race.round);

    // ── Fetch from both sources in parallel ──────────────────────────────────
    const [jolpiResults, openF1SessionKey] = await Promise.all([
      jolpiService.getQualifyingResults(race.season, race.round).catch(() => []),
      openF1Service.getQualifyingSessionKey(race.season, race.race_date),
    ]);

    const openF1Results = openF1SessionKey
      ? await openF1Service.getQualifyingResults(openF1SessionKey).catch(() => [])
      : [];

    // ── Cross-verify top 10 ───────────────────────────────────────────────────
    const conflicts: string[] = [];
    const top10 = Math.min(10, jolpiResults.length, openF1Results.length);

    for (let i = 0; i < top10; i++) {
      const jolpiNum  = parseInt((jolpiResults[i] as any).number);
      const openF1Num = openF1Results[i]?.driver_number;
      if (openF1Num && jolpiNum !== openF1Num) {
        conflicts.push(`P${i + 1}: Jolpi=#${jolpiNum} vs OpenF1=#${openF1Num}`);
      }
    }

    // ── Use Jolpi as primary (historical data), OpenF1 as fallback ────────────
    const primaryResults = jolpiResults.length > 0 ? jolpiResults : null;

    if (!primaryResults || primaryResults.length === 0) {
      const openF1Only = openF1Results.length > 0;
      if (!openF1Only) {
        return res.json({
          message: `No qualifying results available yet for ${race.race_name} (Round ${race.round}). Neither Jolpi nor OpenF1 has data yet.`,
          synced: 0,
          race: race.race_name,
          jolpiResults: 0,
          openF1Results: 0,
        });
      }
      // Fallback: use OpenF1 only
      return res.json({
        message: `Jolpi has no data yet — OpenF1 has ${openF1Results.length} results but they cannot be inserted without driver number mapping. Try again later.`,
        synced: 0,
        race: race.race_name,
        jolpiResults: 0,
        openF1Results: openF1Results.length,
      });
    }

    // ── Map driver numbers → DB driver IDs ───────────────────────────────────
    const driverNumbers = primaryResults.map((q: any) => parseInt(q.number));
    const driversResult = await query(
      'SELECT id, driver_number, name FROM drivers WHERE driver_number = ANY($1) AND season = $2',
      [driverNumbers, race.season]
    );
    const driverMap = new Map(driversResult.rows.map((d: any) => [d.driver_number, d]));

    // Merge Q times: prefer OpenF1 if it has data, fall back to Jolpi
    const openF1ByNumber = new Map(openF1Results.map(r => [r.driver_number, r]));

    let inserted = 0;
    let notFound = 0;
    const grid: string[] = [];

    for (const result of primaryResults) {
      const driverNumber = parseInt((result as any).number);
      const driver = driverMap.get(driverNumber);
      const of1 = openF1ByNumber.get(driverNumber);

      if (driver) {
        const q1 = (result as any).Q1 || of1?.q1 || null;
        const q2 = (result as any).Q2 || of1?.q2 || null;
        const q3 = (result as any).Q3 || of1?.q3 || null;
        const position = parseInt((result as any).position);

        await query(
          `INSERT INTO qualifying_results (race_id, driver_id, position, q1, q2, q3)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (race_id, driver_id) DO UPDATE SET
             position = EXCLUDED.position,
             q1 = EXCLUDED.q1,
             q2 = EXCLUDED.q2,
             q3 = EXCLUDED.q3`,
          [race.id, driver.id, position, q1, q2, q3]
        );
        inserted++;
        grid.push(`P${position}: ${driver.name}`);
      } else {
        notFound++;
      }
    }

    const verified = conflicts.length === 0 && openF1Results.length > 0;

    res.json({
      message: [
        `Synced ${inserted} qualifying results for ${race.race_name}.`,
        verified
          ? `✅ Verified: Jolpi and OpenF1 agree on the top ${top10}.`
          : conflicts.length > 0
          ? `⚠️ ${conflicts.length} position conflict(s) detected — Jolpi used as primary.`
          : openF1Results.length === 0
          ? `ℹ️ OpenF1 had no data for this session yet (cross-check skipped).`
          : '',
        notFound > 0 ? `${notFound} driver(s) not in DB.` : '',
      ].filter(Boolean).join(' '),
      race: race.race_name,
      round: race.round,
      synced: inserted,
      notFound,
      verified,
      conflicts,
      sources: {
        jolpi: jolpiResults.length,
        openF1: openF1Results.length,
        openF1SessionKey,
      },
      grid,
    });
  } catch (error) {
    console.error('Qualifying sync error:', error);
    res.status(500).json({ error: 'Failed to sync qualifying results', details: String(error) });
  }
};


// Past races with how many results are stored and the latest cross-check verdict —
// the picker for the Pitlane's source comparison.
export const listResultCheckRaces = async (_req: Request, res: Response) => {
  try {
    const result = await query(
      `SELECT r.id, r.round, r.race_name, r.race_type, r.status, r.race_date,
              CASE WHEN r.race_type = 'sprint'
                   THEN (SELECT COUNT(*) FROM sprint_results WHERE race_id = r.id)
                   ELSE (SELECT COUNT(*) FROM race_results WHERE race_id = r.id) END AS stored_results,
              rc.verdict AS last_verdict
       FROM races r
       LEFT JOIN result_checks rc ON rc.race_id = r.id
       WHERE r.season = $1 AND r.race_date < NOW()
       ORDER BY r.race_date DESC`,
      [await seasonFromQuery(_req.query.season)]
    );
    res.json(result.rows);
  } catch (error: any) {
    console.error('[ADMIN] List result check races error:', error);
    res.status(500).json({ error: 'Failed to load races' });
  }
};

// Fetches every source for one race and compares them. Read-only.
export const getResultCheck = async (req: Request, res: Response) => {
  try {
    const raceId = parseInt(req.params.raceId, 10);
    if (!Number.isInteger(raceId) || raceId <= 0) {
      return res.status(400).json({ error: 'raceId must be a positive integer' });
    }
    const race = await query(
      `SELECT id, season, round, race_name, race_date, race_type, status FROM races WHERE id = $1 AND race_date < NOW()`,
      [raceId]
    );
    if (race.rows.length === 0) return res.status(404).json({ error: 'Race not found, or it has not happened yet' });

    res.json(await compareRace(race.rows[0]));
  } catch (error: any) {
    console.error('[ADMIN] Result check error:', error);
    res.status(500).json({ error: 'Failed to compare sources' });
  }
};

// Latest sign-up / departure emails and whether they went out (see services/emailLog.ts)
export const listEmailLog = async (req: Request, res: Response) => {
  try {
    const result = await query(
      `SELECT l.id, l.kind, l.status, l.attempts, l.last_error, l.created_at, l.updated_at,
              l.payload->>'nickname' AS nickname
       FROM email_log l
       ORDER BY l.created_at DESC, l.id DESC
       LIMIT 40`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('List email log error:', error);
    res.status(500).json({ error: 'Failed to load the email log' });
  }
};
