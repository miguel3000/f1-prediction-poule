import express from 'express';
import { reportReady } from '../controllers/aiPlayerController';
import { authenticate } from '../middleware/auth';

const router = express.Router();

router.post('/ready', authenticate, reportReady);

export default router;
