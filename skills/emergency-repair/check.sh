#!/usr/bin/env bash
# One look at the live app, run on the Pi: bash skills/emergency-repair/check.sh
# Changes nothing (git fetch only updates what git knows about GitHub). One command on
# purpose: from a phone, every command costs an approval.
cd "${1:-$HOME/f1-prediction-poule}" || { echo "no checkout found"; exit 2; }

mask() { sed -E 's/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/<address>/g'; }
status() { curl -s -m "$2" -A "Mozilla/5.0 Chrome/120" -o /dev/null -w '%{http_code}' "$1"; }

echo "== Site (200 is good)"
echo "on the Pi: $(status http://localhost:5000/health 10)"
echo "public:    $(status https://pouleposition.nl/ 20)"
echo "== Containers"
docker ps -a --filter name=f1- --format '{{.Names}}: {{.Status}}'
docker inspect f1-app f1-postgres --format '{{.Name}} restarts {{.RestartCount}}' 2>&1
echo "app last deployed: $(docker inspect -f '{{.Created}}' f1-app 2>/dev/null | cut -c1-16) UTC, now $(date -u +%Y-%m-%dT%H:%M) UTC"
echo "== Tunnel: $(systemctl is-active cloudflared)"
echo "== Pi"
uptime
df -h / | awk 'NR==2 {print "disk used " $5 ", free " $4}'
free -h | awk 'NR==2 {print "memory available " $7}'
echo "== Backup"
if [ -f "$HOME/.local/bin/f1-backup-db.sh" ]; then bash "$HOME/.local/bin/f1-backup-db.sh" status; else echo "no backup job installed"; fi
echo "== Code"
git log -5 --format='%h %cr: %s'
git status --short | head -8
if git fetch -q origin 2>/dev/null; then
  echo "behind GitHub $(git rev-list --count HEAD..origin/main), ahead $(git rev-list --count origin/main..HEAD)"
else
  echo "GitHub not reachable"
fi
for container in f1-app f1-postgres; do
  echo "== Problems in the $container log, last 2 hours (newest last)"
  docker logs "$container" --since 2h 2>&1 |
    grep -iE 'error|fatal|panic|exception|failed|ECONN|ENOTFOUND|ETIMEDOUT' | mask | tail -12 | cut -c1-220
done
