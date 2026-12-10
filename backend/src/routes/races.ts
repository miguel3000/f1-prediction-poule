import express from 'express';
import {
  getRaces,
  getRace,
  getNextRace,
  getUpcomingRaces,
  getNextSeasonOpener,
  getRaceResults,
  getQualifyingOrder,
  getRaceWeekends,
  getSeasons,
  syncRaces
} from '../controllers/raceController';
import { authenticateAdmin } from '../middleware/adminAuth';
import { getPoulePredictions } from '../controllers/poulePredictionsController';
import { authenticate } from '../middleware/auth';

const router = express.Router();

// Public: the logged-out homepage banner needs this for its countdown
router.get('/upcoming', getUpcomingRaces);
// Public too: the countdown to next season's first race, while our calendar has no race to come
router.get('/season-opener', getNextSeasonOpener);

router.get('/', authenticate, getRaces);
router.get('/next', authenticate, getNextRace);
// Before '/:id' so "weekends" is not taken for a race id
router.get('/weekends', authenticate, getRaceWeekends);
// Also before '/:id'
router.get('/seasons', authenticate, getSeasons);
router.get('/:id', authenticate, getRace);
router.get('/:id/results', authenticate, getRaceResults);
router.get('/:id/qualifying', authenticate, getQualifyingOrder);
router.get('/:id/predictions', authenticate, getPoulePredictions); // everyone's picks, once the race has started
router.post('/sync', authenticateAdmin, syncRaces); // Admin use — also exposed at /api/admin/cronjobs/sync-calendar

export default router;
