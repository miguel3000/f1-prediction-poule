# Gaston drives himself: the AI player as a full competitor

Design, 17 December 2026. Not built yet.

## Intent

Gaston Mazzacane -ai- is already an account in the poule, but he only plays when the owner types
PREDICTION in a chat and copies the answer into his form. He should be a rival who turns up every
weekend by himself, with the same information a friend has, and from 2027 he can win everything they
can.

## Goals

- A pick for every Grand Prix and sprint, submitted without the owner doing anything.
- A fair fight: nothing a friend could not see, and nobody (the owner included) is shown his picks
  before the lock.
- He can win awards as well as the title.
- No new bill: it runs on the owner's Claude plan.

## Non-goals

- No new account, and no change to scoring, the lock or how friends play.
- No chat, trash talk or explanation of his picks on the site.
- No season-long predictions.

## Anti-goals

The feature has failed if he can read other players' picks, if he has database or admin access, if the
owner has weekly work to do, or if a failure goes unnoticed until after the lock.

## What exists today

- The account is in the main poule. It is recognised by its nickname (`/^gaston mazzacane/i`,
  `services/seasonRecapService.ts`).
- He is ranked like anyone, so the title and podium are already open to him. Awards are not: the
  season wrap-up filters him out. He also gets no recap mail.
- Both prediction endpoints send a confirmation mail to the player's address on every save.
- Other players' picks are only served once a race is locked (`GET /api/races/:id/predictions`,
  `GET /api/players/:id/predictions`), so a client that logs in as an ordinary player cannot see them.
- The Pi that hosts the site has Claude Code installed and its Remote Control service running, plus
  Python 3 and Node.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A (picked)** | A small script on the Pi, started by a user timer, runs Claude Code headless with web access only and submits through the public API as Gaston | No separate bill, and the model is walled off from the database. Depends on the Claude login on the Pi staying valid and on plan limits |
| B | A job inside the app calls the Claude API | No login to keep alive, but an API key with its own bill, and the model call lives in the process that holds the database |
| C | A scheduled cloud agent | Nothing on the Pi, but Gaston's password would live in the cloud, and timing each run to a race start is clumsy |

Staying manual was not an option: it is the thing being replaced.

## Design

### When he picks

- Grand Prix: from 4 hours before lights out. Sprint: from 2 hours before (sprint qualifying is done
  by then).
- A timer runs every 15 minutes. It asks the public `GET /api/races/upcoming` whether a race is inside
  its window and does nothing else when none is. It logs in only when one is.
- If Gaston already has a pick for that race (for instance entered by hand), he leaves it alone.
- One pick, no second thoughts. The one exception: a driver he chose is ruled out before the lock, and
  then he picks again, as any player would.
- A failed attempt is simply retried at the next tick until the lock.

### What he sees

The script, not the model, collects a data sheet through the API, logged in as Gaston:

- the race, its circuit and whether it is a sprint;
- the same drivers and order the picker shows (starting grid or qualifying), without drivers who are
  not racing;
- practice, qualifying or sprint qualifying times for the weekend;
- championship standings;
- his own recent picks with the points they scored and the actual results;
- his notebook.

The model may also search and read the public web for news. It gets nothing else.

### How the model is run

Claude Code headless, started by the script in an empty directory, with:

- only the web search and web fetch tools (no shell, no file access, no connectors);
- the owner's own Claude setup switched off (no project notes, skills, plugins or hooks);
- no saved session;
- a clean environment that does not contain Gaston's password or token;
- a fixed answer format (JSON).

On the version installed today that is `--safe-mode`, `--tools`, `--no-session-persistence`,
`--json-schema` and `--output-format json`. That the existing login works with these has to be proven
in the rehearsal, before anything else is built on it.

The model is a setting, default `sonnet`.

### What comes back, and submitting it

The answer is: the finishing order (10 drivers, or 8 for a sprint), the first retirement (Grand Prix
only) and the updated notebook. The script checks the count, that there are no doubles and that every
driver is on the sheet, then submits through the normal prediction endpoint, so the lock and the
not-racing rule apply to him as to anyone. An invalid answer, or a refusal from the site, gets one more
try with the reason included.

### Secrecy

- The app sends **no confirmation mail** for the AI player: it would show his picks to whoever reads
  that inbox.
- The script never logs or stores his picks before the lock. It logs that it submitted, not what.
- This is not protection against the owner looking in the database. It means nothing sends or shows
  the picks to them.

### Memory

Every run is a fresh Claude. What carries over is the sheet (his past picks and results) and a
notebook of at most 2,000 characters that he rewrites each time: lessons, not this weekend's picks. It
is a file on the Pi, outside the repo.

### When it fails

The app's existing reminder job, which runs about an hour before each start, also mails the owner when
the AI player has no pick. (It runs on Saturdays and Sundays, 01:00 to 20:59 UTC. All 34 starts of 2027
fall inside that; a later season with a start outside it would need the job's hours widened.) That works whatever broke on the script's side: an expired login, a plan
limit, a bug. The PREDICTION shortcut stays as the manual fallback. If nobody acts, the normal copy
rule applies to him as to anyone. If the whole Pi is down, so is the site.

### Prizes

The season wrap-up stops filtering the AI player out of the awards; ties are shared as usual. He still
gets no recap mail. This applies from the next freeze (the 2027 season). The frozen 2026 season does
not change.

### What the owner does once

Puts Gaston's email and password in a file on the Pi that only their user can read. The builder never
types or sees the password, and it never enters the repo (which is public).

## Testing

- Script: the race window, the data sheet, the answer checks and the "already has a pick" rule, with
  the site and the model faked.
- App: awards include the AI player; no confirmation mail for him, still one for everyone else; the
  owner is mailed when he has no pick.
- Rehearsal on the Pi, submitting nothing: a finished 2026 race, with that race's result kept off the
  sheet. It proves the login and the locked-down options work. (The model could find that result on the
  web; the rehearsal tests the plumbing, not the pick.)
- First real run: the Bahrain sprint, 13 March 2027. Predictions open 11 March.

`decisions.md` gets the new Gaston rule, the changed awards rule and a log row when this is built.

## Constraints

- Runs on the Pi as the owner's user, installed the way the nightly backup is (a user timer and an
  installed copy of the script).
- Standard library only, nothing to install on the Pi.
- No secrets, addresses or personal details in the repo.

## Left to the builder

Script language and layout, the exact prompt, how the sheet is formatted, file locations, and timeouts.
