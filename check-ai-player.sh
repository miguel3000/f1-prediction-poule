#!/bin/sh
# Cron job script: warns the owner when the AI player is not ready, or has no pick, for a start

cd /app
node dist/scripts/sendAiPlayerAlerts.js >> /var/log/cron.log 2>&1
