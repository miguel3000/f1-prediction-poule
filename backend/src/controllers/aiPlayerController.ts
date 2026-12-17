import { Request, Response } from 'express';
import { query } from '../config/database';
import { aiPlayerId } from '../services/aiPlayer';

// The AI player's agent says, about two hours before a start, that it can log in and think. The app
// warns the owner when it has not (services/aiPlayerAlerts.ts).
export const reportReady = async (req: Request, res: Response) => {
  try {
    if ((req as any).userId !== (await aiPlayerId())) {
      return res.status(403).json({ error: 'Only the AI player reports ready' });
    }

    const raceId = Number(req.body?.raceId);
    if (!Number.isInteger(raceId) || raceId <= 0) {
      return res.status(400).json({ error: 'Race ID is required' });
    }

    const updated = await query('UPDATE races SET ai_ready_at = NOW() WHERE id = $1 RETURNING id', [raceId]);
    if (updated.rows.length === 0) {
      return res.status(404).json({ error: 'Race not found' });
    }

    res.json({ ok: true });
  } catch (error) {
    console.error('AI player ready error:', error);
    res.status(500).json({ error: 'Failed to record the report' });
  }
};
