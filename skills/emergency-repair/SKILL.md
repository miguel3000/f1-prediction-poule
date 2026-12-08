---
name: emergency-repair
description: Use when the live Poule Position site or app is down, broken or behaving wrongly and needs fixing on the Raspberry Pi, also when the owner is away and writing from a phone.
---

# Emergency repair

## Overview
The owner is probably on a phone: every command costs them an approval. Use few, whole commands and short replies. Commands below run on the Pi in `~/f1-prediction-poule`.

## 1. Look (changes nothing)

```bash
bash skills/emergency-repair/check.sh
```

## 2. Act on what it shows

| It shows | Do |
|---|---|
| Broke right after a deploy, also when the container keeps restarting | Roll back (below); a restart will not fix it |
| Containers stopped, or restarting with no recent deploy | `docker compose up -d`, then `docker logs --tail 80 f1-app` |
| App unhealthy or hanging | `docker compose restart app` |
| Database unhealthy | Read its log, then `docker compose restart postgres` |
| 200 on the Pi, not public | `systemctl status cloudflared`. Restarting it can interrupt other sites on the Pi: ask first |
| Disk nearly full | Say what uses it. Delete nothing without a yes |
| Behind GitHub | Pushed but never deployed: ask before deploying |

Restarting this app's two containers needs no extra yes: the owner asked for a repair.

## Ask first, in one line
Deploying new code, rolling back, committing or pushing, anything that changes data, any mail to players, the tunnel or DNS, anything belonging to another project on this Pi.

Back up before touching data:

```bash
mkdir -p ~/db-backups && docker exec f1-postgres pg_dump -U f1user f1_predictions | gzip > ~/db-backups/f1-$(date +%F-%H%M).sql.gz
```

## Roll back
Ask first: one yes covers undoing, rebuilding and pushing. Say what disappears from the site.

The check shows when the app was last deployed and how old the newest commits are. Undo everything that deploy brought in, which can be more than one commit:

```bash
git revert --no-edit <last good commit>..HEAD && docker compose build app && docker compose up -d app && sleep 30 && bash skills/emergency-repair/check.sh
```

When it shows 200, push, so GitHub matches the Pi:

```bash
git push origin main
```

A failed build leaves the old container running. Reverting code does not undo database migrations.

## Fix code
Never test or install packages in the deployed checkout: its `backend/.env` holds the real mail settings, and its `node_modules` end up in the Docker build.

```bash
git worktree add -b fix/repair ~/f1-fix HEAD
```

Edit in `~/f1-fix`, then test:

```bash
docker compose -p f1test -f ~/f1-fix/docker-compose.test.yml up -d --wait && cd ~/f1-fix/backend && npm ci && npm test
```

Keep `-p f1test`: without it the test file joins the live app's Compose project.

Commit in `~/f1-fix`. After the owner's yes:

```bash
cd ~/f1-prediction-poule && git merge --ff-only fix/repair && docker compose build app && docker compose up -d app && sleep 30 && bash skills/emergency-repair/check.sh
```

```bash
git push origin main
```

Clean up:

```bash
docker compose -p f1test -f ~/f1-fix/docker-compose.test.yml down && git worktree remove --force ~/f1-fix && git branch -d fix/repair
```

## Never
`docker compose down -v` (deletes the database), `docker system prune --volumes`, editing or printing any `.env`.

## Report
Cause, what changed, what you checked, what you did not.

## Without Claude (SSH, home network only)

There is no way in from outside home when Claude on the Pi does not answer: the owner chose not to set up Tailscale. Someone at home can restart the Pi; both containers and Claude are set to start again by themselves (a full reboot has not been tried).

At home:

```bash
cd ~/f1-prediction-poule && bash skills/emergency-repair/check.sh
```

```bash
cd ~/f1-prediction-poule && docker compose restart app
```

```bash
cd ~/f1-prediction-poule && git revert --no-edit HEAD && docker compose build app && docker compose up -d app
```

The last one undoes the newest commit. If the Pi is off or frozen, or home power or internet is down, neither these nor Claude work: someone at home has to restart it.
