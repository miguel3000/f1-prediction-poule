#!/usr/bin/env python3
"""Gaston, the AI player of Poule Position, driving himself.

A systemd user timer starts this every minute. About two hours before a start it checks that it can log
in and that Claude answers, and reports that to the app. In the last fifteen minutes it collects a data
sheet through the player API, asks a locked-down Claude for a pick (brain.py) and submits it as Gaston.

    gaston.py                    one tick
    gaston.py --check            can he log in, and does Claude answer?
    gaston.py --rehearse ID      a full pick for a finished race, submitting nothing

Nothing it prints names a driver in a pick that is not locked yet: the owner plays against him.
"""

import json
import os
import sys
import time
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path

import brain as brainlib
from brain import BrainError, NOTEBOOK_MAX, SIZES
from site_client import Site, SiteError

READY_FROM, READY_UNTIL = timedelta(minutes=120), timedelta(minutes=66)
PICK_FROM, LOCK = timedelta(minutes=15), timedelta(minutes=1)
MODEL_SECONDS, RETRY_AFTER = 360, timedelta(minutes=3)
MIN_MODEL_SECONDS = 45
SPARE_SECONDS = 90  # between the time the model is told it has and the moment it is stopped
CHAMPION_SECONDS = 270  # at most, for the champion picks when a race pick is waiting behind them

OWN_PICKS = {'main': '/api/predictions/user', 'sprint': '/api/sprint-predictions'}
SUBMIT = {'main': '/api/predictions', 'sprint': '/api/sprint-predictions'}


def _when(value):
    moment = datetime.fromisoformat(value.replace('Z', '+00:00'))
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def next_action(now, races):
    """('ready' or 'pick', race) for the earliest race that is not locked yet, or None."""
    unlocked = [r for r in races if _when(r['race_date']) - LOCK > now]
    if not unlocked:
        return None
    race = min(unlocked, key=lambda r: _when(r['race_date']))
    left = _when(race['race_date']) - now
    if left <= PICK_FROM:
        return 'pick', race
    if READY_UNTIL <= left <= READY_FROM:
        return 'ready', race
    return None


def seconds_to_submit(now, race):
    """Seconds left for model runs: what leaves half a minute to submit before the lock."""
    return (_when(race['race_date']) - now).total_seconds() - 90


def model_timeout(now, race):
    """Seconds one model run may take."""
    return min(MODEL_SECONDS, seconds_to_submit(now, race))


def champion_timeout(now, race, race_pick_waiting):
    """Seconds one champion run may take. While getting ready there is time for a full run; before a race
    pick it never takes more than half of what is left, so the race pick keeps its share."""
    if not race_pick_waiting:
        return model_timeout(now, race)
    return min(CHAMPION_SECONDS, model_timeout(now, race), seconds_to_submit(now, race) / 2)


def minutes_to_ask_for(timeout):
    """What the model is told it has: well short of its stop, so a run that overshoots still counts."""
    return max(1, int((timeout - SPARE_SECONDS) // 60))


def has_usable_pick(mine, race_id, names_by_id, kind):
    """A complete pick for this race with only drivers who are still in the picker."""
    for entry in mine:
        if entry.get('race_id') != race_id:
            continue
        positions = entry.get('positions') or []
        if len(positions) != SIZES[kind] or any(d.get('id') not in names_by_id for d in positions):
            return False
        if kind == 'main':
            retirement = entry.get('dnfPick')
            return bool(retirement) and retirement.get('name') in names_by_id.values()
        return True
    return False


def recent_picks(main, sprint, before=None):
    """His five newest scored picks, with what each driver actually did."""
    scored = [(entry, is_sprint)
              for entries, is_sprint in ((main, False), (sprint, True))
              for entry in entries
              if entry.get('status') in ('completed', 'provisional')
              and (before is None or _when(entry['race_date']) < _when(before))]
    scored.sort(key=lambda pair: _when(pair[0]['race_date']), reverse=True)

    history = []
    for entry, is_sprint in scored[:5]:
        marks = entry.get('positionPoints') or []
        record = {
            'race': entry['race_name'],
            'sprint': is_sprint,
            'points': entry.get('points'),
            'picks': [{'driver': driver['name'], 'predicted': i + 1,
                       'finished': marks[i].get('actualPosition') if i < len(marks) else None}
                      for i, driver in enumerate(entry.get('positions') or [])],
        }
        if not is_sprint and entry.get('dnfPick'):
            record['first_out'] = {'picked': entry['dnfPick']['name'], 'actual': entry.get('firstOutDriverName')}
        history.append(record)
    return history


def build_sheet(site, race, picker, history, notebook):
    """Everything the model is given. A source that fails or is empty is left out."""

    def fetch(path):
        try:
            return _without_images(site.get(f"{path}?season={race['season']}"))
        except SiteError:
            return None

    round_number = race['round']
    sheet = {
        'race': {'name': race['race_name'], 'circuit': race.get('circuit_name'), 'country': race.get('country'),
                 'kind': race['race_type'], 'season': race['season'], 'round': round_number,
                 'start_utc': race['race_date']},
        'grid_source': picker.get('source'),
        # the lap times are the ones the site stored; the stats sources below are fetched live and can fail
        'drivers': [{'id': d['id'], 'name': d['name'], 'team': d.get('team'),
                     **{q: d[q] for q in ('q1', 'q2', 'q3') if d.get(q)}} for d in picker['drivers']],
    }
    practice = {str(n): rows for n in (1, 2, 3)
                if (rows := fetch(f'/api/stats/practice/{round_number}/{n}'))}
    for key, value in (('practice', practice),
                       ('qualifying', fetch(f'/api/stats/qualifying/{round_number}')),
                       ('sprint_qualifying', fetch(f'/api/stats/sprint-qualifying/{round_number}')),
                       ('standings', fetch('/api/drivers/standings'))):
        if value:
            sheet[key] = value
    sheet['recent_picks'] = history
    sheet['notebook'] = notebook
    return sheet


def _without_images(value):
    if isinstance(value, dict):
        return {k: _without_images(v) for k, v in value.items() if k != 'image_url'}
    if isinstance(value, list):
        return [_without_images(v) for v in value]
    return value


class State:
    """What carries over between ticks, in one folder: what was reported, what failed, the notebook."""

    def __init__(self, folder):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        self.run_dir = str(self.folder / 'run')
        self._state = self.folder / 'state.json'
        self._notebook = self.folder / 'notebook.txt'

    def is_ready(self, race_id):
        return race_id in self._read().get('ready', [])

    def mark_ready(self, race_id):
        data = self._read()
        data['ready'] = data.get('ready', []) + [race_id]
        self._write(data)

    def champions_done(self, season):
        return season in self._read().get('champions', [])

    def mark_champions_done(self, season):
        data = self._read()
        data['champions'] = data.get('champions', []) + [season]
        self._write(data)

    def champions_checked(self, race_id):
        return race_id in self._read().get('champions_checked', [])

    def mark_champions_checked(self, race_id):
        data = self._read()
        data['champions_checked'] = data.get('champions_checked', []) + [race_id]
        self._write(data)

    def failed_recently(self, race_id, now):
        failed = self._read().get('failed', {}).get(str(race_id))
        return bool(failed) and now - _when(failed) < RETRY_AFTER

    def mark_failed(self, race_id, now):
        data = self._read()
        data.setdefault('failed', {})[str(race_id)] = now.isoformat()
        self._write(data)

    def notebook(self):
        try:
            return self._notebook.read_text(encoding='utf-8')
        except OSError:
            return ''

    def save_notebook(self, text):
        self._notebook.write_text(text[:NOTEBOOK_MAX], encoding='utf-8')

    def _read(self):
        try:
            return json.loads(self._state.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return {}

    def _write(self, data):
        draft = self._state.with_suffix('.tmp')
        draft.write_text(json.dumps(data), encoding='utf-8')
        os.replace(draft, self._state)


def tick(now, site, brain, cfg, state):
    """One run of the timer. Returns the line for the journal, or None when there was nothing to do."""
    action = next_action(now, site.upcoming())
    if action is None:
        return None
    what, race = action
    race_id = race['id']
    if state.failed_recently(race_id, now):
        return None
    try:
        if what == 'ready':
            line = _report_ready(site, brain, cfg, state, race_id)
            return line or _champion(now, site, brain, cfg, state, race, check_once=True)
        return _pick(now, site, brain, cfg, state, race)
    except (SiteError, BrainError) as error:
        reason = str(error)
    except Exception as error:  # its message could quote the pick, so only the kind and the place
        where = traceback.extract_tb(error.__traceback__)[-1]
        reason = f'{type(error).__name__} at {Path(where.filename).name}:{where.lineno}'
    state.mark_failed(race_id, now)
    return f'race {race_id} {what}: failed: {reason}'


def _report_ready(site, brain, cfg, state, race_id):
    if state.is_ready(race_id):
        return None
    brain.health_check(cfg['GASTON_MODEL'], state.run_dir)
    site.login(cfg['GASTON_EMAIL'], cfg['GASTON_PASSWORD'])
    site.post('/api/ai-player/ready', {'raceId': race_id})
    state.mark_ready(race_id)
    return f'race {race_id}: ready'


def _champion(now, site, brain, cfg, state, race, check_once=False):
    """The champion picks. The site takes no race prediction of the opening weekend without them, so he
    makes them as soon as he is ready, and before a race pick if they are still missing then. Returns the
    journal line, or None when there is nothing to do. `check_once`: while getting ready, find out once
    per race that there is nothing to do, rather than on every tick."""
    season, race_id = race['season'], race['id']
    if race.get('round') != 1 or state.champions_done(season) or (check_once and state.champions_checked(race_id)):
        return None
    if site.token is None:
        site.login(cfg['GASTON_EMAIL'], cfg['GASTON_PASSWORD'])
    try:
        info = site.get('/api/champion')
    except SiteError as error:
        if error.status != 404:  # 404: the site has no champion pick
            raise
        info = None
    open_now = bool(info) and info['season'] == season and info['open']
    pick = info.get('pick') if open_now else None
    if not open_now or (pick and pick.get('driverOnGrid')):
        if open_now:
            state.mark_champions_done(season)
        else:
            state.mark_champions_checked(race_id)
        return None

    keys = [team['key'] for team in info['teams']]
    started = time.monotonic()
    complaint = None
    for _ in range(2):
        at = now + timedelta(seconds=time.monotonic() - started)
        left = champion_timeout(at, race, race_pick_waiting=not check_once)
        if left < MIN_MODEL_SECONDS:
            break
        prompt = brainlib.champion_prompt(info, minutes_to_ask_for(left), complaint)
        answer = brain.ask(prompt, brainlib.CHAMPION_SCHEMA, cfg['GASTON_MODEL'], left, state.run_dir)
        complaint = brainlib.check_champion(answer, info['drivers'], keys)
        if complaint:
            continue
        try:
            site.put('/api/champion', {'driver': answer['driver'], 'team': answer['team']})
        except SiteError as error:
            if error.status != 400:
                raise
            complaint = error.message
            continue
        state.mark_champions_done(season)
        return f'race {race_id}: champions submitted'
    if complaint is None:
        return f'race {race_id}: too late to ask for champions'
    raise BrainError(f'no usable champion pick: {complaint}')


def _pick(now, site, brain, cfg, state, race):
    started = time.monotonic()
    race_id, kind = race['id'], race['race_type']
    site.login(cfg['GASTON_EMAIL'], cfg['GASTON_PASSWORD'])
    _champion(now, site, brain, cfg, state, race)  # the opening weekend refuses a race pick without it
    picker = site.get(f'/api/races/{race_id}/qualifying')
    names = {d['id']: d['name'] for d in picker['drivers']}
    mine = site.get(OWN_PICKS[kind])
    if has_usable_pick(mine, race_id, names, kind):
        return None
    if model_timeout(now, race) < MIN_MODEL_SECONDS:
        return f'race {race_id}: too late to ask for a pick'

    other = site.get(OWN_PICKS['sprint' if kind == 'main' else 'main'])
    main, sprint = (mine, other) if kind == 'main' else (other, mine)
    sheet = build_sheet(site, race, picker, recent_picks(main, sprint), state.notebook())

    complaint = None
    for _ in range(2):
        left = model_timeout(now + timedelta(seconds=time.monotonic() - started), race)
        if left < MIN_MODEL_SECONDS:
            break
        prompt = brainlib.build_prompt(sheet, minutes_to_ask_for(left), complaint)
        answer = brain.ask(prompt, brainlib.schema_for(kind), cfg['GASTON_MODEL'], left, state.run_dir)
        complaint = brainlib.check_answer(answer, kind, set(names))
        if complaint:
            continue
        body = {'raceId': race_id, 'positions': answer['positions']}
        if kind == 'main':
            body['dnfPick'] = answer['first_out']
        try:
            site.post(SUBMIT[kind], body)
        except SiteError as error:
            if error.status != 400:
                raise
            complaint = error.message
            continue
        if isinstance(answer.get('notebook'), str):
            state.save_notebook(answer['notebook'])
        return f'race {race_id}: submitted'
    raise BrainError(f'no usable answer: {complaint}')


def rehearse(race_id, site, brain, cfg, state):
    """A full pick for a finished race, with that race and everything after it kept off the sheet."""
    site.login(cfg['GASTON_EMAIL'], cfg['GASTON_PASSWORD'])
    race = site.get(f'/api/races/{race_id}')
    if race.get('status') not in ('completed', 'provisional'):
        return 'rehearsal refused: that race has not finished'  # its pick must not be shown
    picker = site.get(f'/api/races/{race_id}/qualifying')
    history = recent_picks(site.get(OWN_PICKS['main']), site.get(OWN_PICKS['sprint']), before=race['race_date'])
    sheet = build_sheet(site, race, picker, history, state.notebook())
    sheet.pop('standings', None)  # they already count this race

    kind = race['race_type']
    names = {d['id']: d['name'] for d in picker['drivers']}
    started = time.monotonic()
    answer = brain.ask(brainlib.build_prompt(sheet, minutes_to_ask_for(MODEL_SECONDS)), brainlib.schema_for(kind),
                       cfg['GASTON_MODEL'], MODEL_SECONDS, state.run_dir)
    seconds = round(time.monotonic() - started)
    complaint = brainlib.check_answer(answer, kind, set(names))
    if complaint:
        return f'rehearsal: the answer would be refused: {complaint} ({seconds} s)'
    lines = [f"rehearsal for {race['race_name']} ({kind}), {seconds} s, nothing submitted:"]
    lines += [f'{i}. {names[driver]}' for i, driver in enumerate(answer['positions'], 1)]
    if kind == 'main':
        lines.append(f"First retirement: {names[answer['first_out']]}")
    lines.append(f"On the sheet: order from {sheet['grid_source']}; "
                 f"practice {', '.join(sheet.get('practice', {})) or 'none'}; "
                 f"qualifying {'yes' if 'qualifying' in sheet else 'none'}; "
                 f"sprint qualifying {'yes' if 'sprint_qualifying' in sheet else 'none'}")
    return '\n'.join(lines)


def load_config(path):
    """KEY=VALUE lines; '#' starts a comment line; quotes around a value are dropped."""
    cfg = {'GASTON_SITE': 'http://localhost:5000', 'GASTON_MODEL': 'sonnet'}
    for line in Path(path).read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = (part.strip() for part in line.split('=', 1))
        if len(value) > 1 and value[0] == value[-1] and value[0] in '\'"':
            value = value[1:-1]
        cfg[key] = value
    return cfg


def main(argv):
    rehearsal = len(argv) == 2 and argv[0] == '--rehearse' and argv[1].isdigit()
    if argv and argv != ['--check'] and not rehearsal:
        print('usage: gaston.py [--check | --rehearse RACE_ID]')
        return 2
    config_path = Path.home() / '.config' / 'gaston' / 'env'
    try:
        cfg = load_config(config_path)
    except OSError as error:
        print(f'cannot read {config_path}: {error.strerror}')
        return 2
    missing = [key for key in ('GASTON_EMAIL', 'GASTON_PASSWORD') if not cfg.get(key)]
    if missing:
        print(f"{config_path} is missing {' and '.join(missing)}")
        return 2

    state = State(Path.home() / '.local' / 'share' / 'gaston')
    site = Site(cfg['GASTON_SITE'])
    try:
        if argv == ['--check']:
            site.login(cfg['GASTON_EMAIL'], cfg['GASTON_PASSWORD'])
            brainlib.health_check(cfg['GASTON_MODEL'], state.run_dir)
            print('ready: site login and Claude both work')
        elif rehearsal:
            print(rehearse(int(argv[1]), site, brainlib, cfg, state))
        else:
            line = tick(datetime.now(timezone.utc), site, brainlib, cfg, state)
            if line:
                print(line)
    except (SiteError, BrainError) as error:
        print(f'failed: {error}')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
