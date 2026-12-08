import express from 'express';
import { getLatestSeason, getOwnRecap, getSeasonShowcase } from '../controllers/seasonRecapController';
import { authenticate } from '../middleware/auth';

const router = express.Router();

router.get('/latest', getLatestSeason); // public: the year only
router.get('/', authenticate, getSeasonShowcase);
router.get('/:season/me', authenticate, getOwnRecap); // always the caller's own

export default router;
