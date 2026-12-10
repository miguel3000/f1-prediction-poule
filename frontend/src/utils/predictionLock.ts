// Predictions lock this long before the start (the server's PREDICTION_LOCK_MINUTES, default 1; see
// backend/src/utils/predictionLock.ts). The screens only use it to say when, the server decides.
export const LOCK_LEAD_MS = 60_000;

export const lockTimeOf = (raceDate: string | Date): Date => new Date(new Date(raceDate).getTime() - LOCK_LEAD_MS);

export interface TimeLeft {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

// Whole days, hours, minutes and seconds left until a moment; all zero once it has passed.
export const timeLeftUntil = (target: Date, now: number = Date.now()): TimeLeft => {
  const ms = Math.max(0, target.getTime() - now);
  return {
    days: Math.floor(ms / 86_400_000),
    hours: Math.floor((ms % 86_400_000) / 3_600_000),
    minutes: Math.floor((ms % 3_600_000) / 60_000),
    seconds: Math.floor((ms % 60_000) / 1000),
  };
};
