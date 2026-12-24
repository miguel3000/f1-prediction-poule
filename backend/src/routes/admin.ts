import express from 'express';
import {
  getAllUsers,
  deleteUser,
  getCronJobs,
  triggerDriverStandingsSync,
  triggerRaceResultsSync,
  triggerQualifyingSync,
  getSyncStatus,
  getSyncDiagnosis,
  listResultCheckRaces,
  getResultCheck,
  sendBroadcastToAllUsers,
  sendLastRaceResults,
  getRacePredictionStatus,
  setUserPassword,
  setPitwallAccess,
  setGroupStarter,
  listPitwallIdeas,
  decidePitwallIdea,
  listEmailLog
} from '../controllers/adminController';
import { syncDrivers } from '../controllers/driverController';
import { syncRaces } from '../controllers/raceController';
import { authenticateAdmin } from '../middleware/adminAuth';
import { getChampionAdmin, setChampionAdmin } from '../controllers/championController';
import { adminListGroups, adminDeleteGroup, adminRemoveMember, adminReassignOwner } from '../controllers/groupController';
import { listDriverExclusions, addDriverExclusion, removeDriverExclusion } from '../controllers/driverExclusionController';
import { listFlags, checkNow } from '../controllers/flagsController';
import { runFinalResults, getFinalResultsStatus } from '../controllers/finalResultsController';
import { getRacePreview, setRacePreviewSwitch, testRacePreview } from '../controllers/racePreviewController';

const router = express.Router();

// All admin routes require admin authentication
router.get('/users', authenticateAdmin, getAllUsers);
router.delete('/users/:id', authenticateAdmin, deleteUser);
router.post('/users/:userId/password', authenticateAdmin, setUserPassword);

// Group play: who may start groups, and every group with its owner and members
router.put('/users/:id/group-starter', authenticateAdmin, setGroupStarter);
router.get('/groups', authenticateAdmin, adminListGroups);
router.delete('/groups/:id', authenticateAdmin, adminDeleteGroup);
router.delete('/groups/:id/members/:userId', authenticateAdmin, adminRemoveMember);
router.put('/groups/:id/owner', authenticateAdmin, adminReassignOwner);

// Drivers who are not racing a weekend: left out of the picker, predictions that use them are reset
router.get('/driver-exclusions', authenticateAdmin, listDriverExclusions);
router.post('/driver-exclusions', authenticateAdmin, addDriverExclusion);
router.delete('/driver-exclusions/:round/:driverId', authenticateAdmin, removeDriverExclusion);

// Weekend flags: what the FIA documents watcher has seen, and a manual check
router.get('/flags', authenticateAdmin, listFlags);
router.post('/flags/check', authenticateAdmin, checkNow);

// Thursday race weekend preview: the on/off switch, what is due, and a test mail to the owner's own account
router.get('/race-preview', authenticateAdmin, getRacePreview);
router.put('/race-preview', authenticateAdmin, setRacePreviewSwitch);
router.post('/race-preview/test', authenticateAdmin, testRacePreview);

// Champion picks: the season's switch and who has not picked
router.get('/champion', authenticateAdmin, getChampionAdmin);
router.put('/champion', authenticateAdmin, setChampionAdmin);

// Player Pit Wall: who has access, and reviewing what they submit
router.put('/users/:id/pitwall-access', authenticateAdmin, setPitwallAccess);
router.get('/pitwall-ideas', authenticateAdmin, listPitwallIdeas);
router.put('/pitwall-ideas/:id', authenticateAdmin, decidePitwallIdea);

// Sign-up / departure emails: what was sent, what failed
router.get('/email-log', authenticateAdmin, listEmailLog);

// Cronjob management
router.get('/cronjobs', authenticateAdmin, getCronJobs);
router.post('/cronjobs/sync-driver-standings', authenticateAdmin, triggerDriverStandingsSync);
router.post('/cronjobs/sync-drivers', authenticateAdmin, syncDrivers);
// ?force=true to re-sync races that already have results (recalculates points)
router.post('/cronjobs/sync-qualifying', authenticateAdmin, triggerQualifyingSync)
// ?force=true to re-sync all past races (recalculates points); ?raceId=<id> to target one specific race
router.post('/cronjobs/sync-race-results', authenticateAdmin, triggerRaceResultsSync);
// Re-pull the race calendar (dates, qualifying times) from Jolpi — schedule changes don't auto-refresh otherwise
router.post('/cronjobs/sync-calendar', authenticateAdmin, syncRaces);

// Sync status polling + diagnostics
router.get('/sync-status', authenticateAdmin, getSyncStatus);
router.get('/sync-diagnosis', authenticateAdmin, getSyncDiagnosis);

// Results cross-check: compare the sources for a race (read-only)
router.get('/results-check', authenticateAdmin, listResultCheckRaces);
router.get('/results-check/:raceId', authenticateAdmin, getResultCheck);

// Final standings for one race now, on any day (the scheduled job only runs Sundays and Mondays)
router.post('/races/:raceId/final-results', authenticateAdmin, runFinalResults);
router.get('/final-results/status', authenticateAdmin, getFinalResultsStatus);

// Broadcast email
router.post('/broadcast', authenticateAdmin, sendBroadcastToAllUsers);

// Send personal prediction results for the last race to all players
router.post('/send-last-race-results', authenticateAdmin, sendLastRaceResults);

// Which users have submitted a prediction for a given race
router.get('/races/:raceId/prediction-status', authenticateAdmin, getRacePredictionStatus);

export default router;
