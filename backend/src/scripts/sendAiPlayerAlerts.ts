import { checkAiPlayerAlerts } from '../services/aiPlayerAlerts';

// Runs every minute on race weekends (crontab). Silent unless a warning goes out.
checkAiPlayerAlerts()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('[CRON] AI player check failed:', error);
    process.exit(1);
  });
