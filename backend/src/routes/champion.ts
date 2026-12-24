import express from 'express';
import { authenticate } from '../middleware/auth';
import {
  getChampion,
  getChampionPoule,
  getChampionStatus,
  saveChampion,
} from '../controllers/championController';

const router = express.Router();

router.get('/status', getChampionStatus); // public: the season only
router.get('/', authenticate, getChampion); // always the caller's own
router.put('/', authenticate, saveChampion);
router.get('/poule', authenticate, getChampionPoule);

export default router;
