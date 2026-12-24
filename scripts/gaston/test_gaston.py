import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import gaston
from brain import BrainError
from site_client import SiteError

NOW = datetime(2027, 3, 14, 14, 50, tzinfo=timezone.utc)
NAMES = [f'Racer{n:02d}' for n in range(1, 23)]
CFG = {'GASTON_EMAIL': 'g@example.invalid', 'GASTON_PASSWORD': 'pw', 'GASTON_MODEL': 'sonnet'}
MAIN_ANSWER = {'positions': list(range(1, 11)), 'first_out': 11, 'notebook': 'x'}
MAIN_POST = ('/api/predictions', {'raceId': 7, 'positions': list(range(1, 11)), 'dnfPick': 11})
SPRINT_ANSWER = {'positions': list(range(1, 9)), 'notebook': 'x'}


def race(minutes, kind='main', race_id=7):
    start = (NOW + timedelta(minutes=minutes)).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    return {'id': race_id, 'season': 2027, 'round': 1, 'race_name': 'Bahrain Grand Prix',
            'circuit_name': 'Sakhir', 'country': 'Bahrain', 'race_date': start, 'race_type': kind}


def picker(count=22):
    return {'source': 'grid', 'drivers': [{'id': n, 'name': NAMES[n - 1], 'team': 'T', 'image_url': '/x.png'}
                                         for n in range(1, count + 1)]}


def own_pick(race_id=7, ids=range(1, 11), dnf=11, status='upcoming', when=None, points=0, name='Some GP'):
    entry = {'race_id': race_id, 'race_name': name, 'status': status, 'points': points,
             'race_date': when or race(10)['race_date'],
             'positions': [{'id': i, 'name': NAMES[i - 1]} for i in ids]}
    if dnf:
        entry['dnfPick'] = {'name': NAMES[dnf - 1]}
    return entry


def champion_info(open=True, pick=None):
    return {'season': 2027, 'open': open, 'pick': pick, 'drivers': ['Lando NORRIS', 'Kimi ANTONELLI'],
            'teams': [{'key': 'mclaren', 'name': 'McLaren'}, {'key': 'mercedes', 'name': 'Mercedes'}]}


CHAMPIONS = {'driver': 'Kimi ANTONELLI', 'team': 'mercedes'}


class FakeSite:
    def __init__(self, races=(), field=22, main=(), sprint=(), broken=(), refusals=(), champion=None):
        self.champion = champion
        self.puts = []
        self.token = None
        self.races = list(races)
        self.answers = {
            '/api/predictions/user': list(main),
            '/api/sprint-predictions': list(sprint),
            '/api/stats/practice/1/1': [{'driver_name': 'Racer01', 'best_time': '1:30.0'}],
            '/api/stats/practice/1/2': [],
            '/api/stats/qualifying/1': [{'position': 1, 'image_url': '/y.png'}],
            '/api/drivers/standings': [{'name': 'Racer01', 'total_points': 25, 'image_url': '/z.png'}],
        }
        self.field = field
        self.broken = broken
        self.refusals = list(refusals)
        self.logins = 0
        self.posts = []
        self.gets = []

    def upcoming(self):
        return self.races

    def login(self, email, password):
        self.logins += 1
        self.token = 'token'

    def get(self, path):
        self.gets.append(path)
        bare = path.split('?')[0]
        if any(bare.startswith(prefix) for prefix in self.broken):
            raise SiteError(500, 'broken')
        if bare.endswith('/qualifying') and bare.startswith('/api/races/'):
            return picker(self.field)
        if bare == '/api/champion' and self.champion is not None:
            return self.champion
        if bare.startswith('/api/races/'):
            return next(r for r in self.races if r['id'] == int(bare.rsplit('/', 1)[1]))
        if bare in self.answers:
            return self.answers[bare]
        raise SiteError(404, 'not found')

    def post(self, path, body):
        if self.refusals and path != '/api/ai-player/ready':
            raise self.refusals.pop(0)
        self.posts.append((path, body))
        return {}


    def put(self, path, body):
        self.puts.append((path, body))
        return {}


class FakeBrain:
    def __init__(self, *answers, sick=False):
        self.answers = list(answers)
        self.sick = sick
        self.prompts = []
        self.timeouts = []
        self.checks = 0

    def ask(self, prompt, schema, model, timeout, run_dir):
        self.prompts.append(prompt)
        self.timeouts.append(timeout)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def health_check(self, model, run_dir):
        self.checks += 1
        if self.sick:
            raise BrainError('Not logged in')


class GastonTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.state = gaston.State(self.folder)

    def tick(self, site, brain, minutes_later=0):
        return gaston.tick(NOW + timedelta(minutes=minutes_later), site, brain, CFG, self.state)

    # ---- champions ----

    def test_champions_are_picked_the_tick_after_reporting_ready(self):
        site, brain = FakeSite([race(100, 'sprint')], champion=champion_info()), FakeBrain(CHAMPIONS)
        self.assertEqual(self.tick(site, brain), 'race 7: ready')
        self.assertEqual(self.tick(site, brain, 1), 'race 7: champions submitted')
        self.assertEqual(site.puts, [('/api/champion', CHAMPIONS)])
        self.assertIsNone(self.tick(site, brain, 2))
        self.assertEqual(site.gets.count('/api/champion'), 1)

    def test_nothing_to_pick_is_asked_once_while_getting_ready(self):
        for champion in (None, champion_info(open=False),
                         champion_info(pick={'driver': 'Lando NORRIS', 'driverOnGrid': True})):
            with self.subTest(champion=champion):
                self.state = gaston.State(self.folder / str(len(list(self.folder.iterdir()))))
                site, brain = FakeSite([race(100, 'sprint')], champion=champion), FakeBrain()
                for minute in range(4):
                    self.tick(site, brain, minute)
                self.assertEqual((site.gets.count('/api/champion'), site.puts, brain.prompts), (1, [], []))

    def test_a_missing_champion_pick_is_made_before_the_sprint_pick(self):
        site = FakeSite([race(10, 'sprint')], champion=champion_info())
        brain = FakeBrain(CHAMPIONS, SPRINT_ANSWER)
        self.assertIn('submitted', self.tick(site, brain))
        self.assertEqual((len(site.puts), len(site.posts)), (1, 1))

    def test_a_driver_who_left_is_chosen_again(self):
        gone = champion_info(pick={'driver': 'Old DRIVER', 'driverOnGrid': False})
        site, brain = FakeSite([race(10, 'sprint')], champion=gone), FakeBrain(CHAMPIONS, SPRINT_ANSWER)
        self.tick(site, brain)
        self.assertEqual(site.puts, [('/api/champion', CHAMPIONS)])

    def test_later_rounds_never_ask_about_champions(self):
        later = dict(race(10, 'sprint'), round=2)
        site, brain = FakeSite([later], champion=champion_info()), FakeBrain(SPRINT_ANSWER)
        self.tick(site, brain)
        self.assertNotIn('/api/champion', site.gets)

    def test_a_failed_champion_pick_is_tried_again(self):
        site = FakeSite([race(10, 'sprint')], champion=champion_info())
        brain = FakeBrain(BrainError('no'), CHAMPIONS, SPRINT_ANSWER)
        self.assertIn('failed', self.tick(site, brain))
        self.tick(site, brain, 4)
        self.assertEqual(len(site.puts), 1)

    def test_a_driver_outside_the_list_is_never_sent(self):
        bad = {'driver': 'Ayrton SENNA', 'team': 'mclaren'}
        site, brain = FakeSite([race(10, 'sprint')], champion=champion_info()), FakeBrain(bad, bad)
        line = self.tick(site, brain)
        self.assertEqual(site.puts, [])
        self.assertNotIn('SENNA', line)

    def test_the_champion_prompt_asks_for_research_and_names_the_choices(self):
        site, brain = FakeSite([race(10, 'sprint')], champion=champion_info()), FakeBrain(CHAMPIONS, SPRINT_ANSWER)
        self.tick(site, brain)
        for piece in ('search the web', 'Kimi ANTONELLI', 'mercedes', '100', '50'):
            self.assertIn(piece, brain.prompts[0])

    def test_the_champion_pick_gets_a_full_model_run_while_getting_ready(self):
        site, brain = FakeSite([race(100, 'sprint')], champion=champion_info()), FakeBrain(CHAMPIONS)
        self.tick(site, brain)
        self.tick(site, brain, 1)
        self.assertIn('about 4 minutes', brain.prompts[0])
        self.assertAlmostEqual(brain.timeouts[0], 360, delta=2)

    def test_a_champion_pick_before_a_race_pick_leaves_the_race_its_time(self):
        for minutes_to_start, champion, race_pick in ((15, 270, 360), (6, 135, 270)):
            with self.subTest(minutes_to_start=minutes_to_start):
                self.state = gaston.State(self.folder / str(minutes_to_start))
                site = FakeSite([race(minutes_to_start, 'sprint')], champion=champion_info())
                brain = FakeBrain(CHAMPIONS, SPRINT_ANSWER)
                self.tick(site, brain)
                self.assertAlmostEqual(brain.timeouts[0], champion, delta=2)
                self.assertAlmostEqual(brain.timeouts[1], race_pick, delta=2)

    # ---- when ----

    def test_windows(self):
        for minutes, expected in ((121, None), (120, 'ready'), (66, 'ready'), (65, None), (16, None),
                                  (15, 'pick'), (1.1, 'pick'), (1, None)):
            with self.subTest(minutes=minutes):
                action = gaston.next_action(NOW, [race(minutes)])
                self.assertEqual(action and action[0], expected)

    def test_a_started_sprint_is_skipped_for_the_grand_prix_of_the_same_weekend(self):
        weekend = [race(-5, 'sprint', 6), race(10, 'main', 7)]
        action, chosen = gaston.next_action(NOW, weekend)
        self.assertEqual((action, chosen['id']), ('pick', 7))

    def test_no_model_run_starts_too_late(self):
        late = race(100 / 60)
        self.assertLess(gaston.model_timeout(NOW, late), 45)
        self.assertEqual(gaston.model_timeout(NOW, race(15)), 360)
        site, brain = FakeSite([late]), FakeBrain()
        self.assertIn('too late', self.tick(site, brain))
        self.assertEqual((brain.prompts, site.posts), ([], []))

    def test_nothing_near_means_no_login(self):
        site = FakeSite([race(600)])
        self.assertIsNone(self.tick(site, FakeBrain()))
        self.assertEqual(site.logins, 0)

    # ---- the pick ----

    def test_submits_a_grand_prix_pick_and_keeps_the_notebook(self):
        site, brain = FakeSite([race(15)]), FakeBrain(MAIN_ANSWER)
        self.assertIn('submitted', self.tick(site, brain))
        self.assertEqual(site.posts, [MAIN_POST])
        self.assertEqual(self.state.notebook(), 'x')

    def test_the_model_is_told_to_finish_well_before_it_is_stopped(self):
        for minutes_to_start, told, stopped_after in ((15, 4, 360), (6.5, 3, 300), (5.5, 2, 240)):
            with self.subTest(minutes_to_start=minutes_to_start):
                brain = FakeBrain(MAIN_ANSWER)
                self.tick(FakeSite([race(minutes_to_start, race_id=int(minutes_to_start * 10))]), brain)
                self.assertIn(f'about {told} minutes', brain.prompts[0])
                self.assertAlmostEqual(brain.timeouts[0], stopped_after, delta=2)

    def test_a_sprint_pick_has_eight_drivers_and_no_retirement(self):
        site = FakeSite([race(15, 'sprint')])
        self.tick(site, FakeBrain(SPRINT_ANSWER))
        self.assertEqual(site.posts, [('/api/sprint-predictions', {'raceId': 7, 'positions': list(range(1, 9))})])

    def test_leaves_a_usable_pick_alone(self):
        site, brain = FakeSite([race(10)], main=[own_pick()]), FakeBrain()
        self.assertIsNone(self.tick(site, brain))
        self.assertEqual((brain.prompts, site.posts), ([], []))

    def test_picks_again_when_a_chosen_driver_is_ruled_out(self):
        # driver 22 is in the old pick, and no longer in the picker: first in the order, then as retirement
        for old in (own_pick(ids=list(range(1, 10)) + [22]), own_pick(dnf=22)):
            site = FakeSite([race(10)], field=21, main=[old])
            self.tick(site, FakeBrain(MAIN_ANSWER))
            self.assertEqual(site.posts, [MAIN_POST])

    def test_a_refused_answer_gets_one_more_try_with_the_reason(self):
        site = FakeSite([race(10)])
        brain = FakeBrain({**MAIN_ANSWER, 'positions': [1] * 10}, MAIN_ANSWER)
        self.tick(site, brain)
        self.assertIn('appears more than once', brain.prompts[1])
        self.assertEqual(site.posts, [MAIN_POST])

        refused = FakeSite([race(10, race_id=8)], refusals=[SiteError(400, 'A driver is not racing')])
        brain = FakeBrain(MAIN_ANSWER, MAIN_ANSWER)
        self.tick(refused, brain)
        self.assertIn('A driver is not racing', brain.prompts[1])
        self.assertEqual(len(refused.posts), 1)

    def test_after_a_failure_waits_three_minutes(self):
        site = FakeSite([race(10)])
        brain = FakeBrain(BrainError('claude did not answer within 360 s'), MAIN_ANSWER)
        self.assertIn('failed', self.tick(site, brain))
        self.assertIsNone(self.tick(site, brain, minutes_later=1))
        self.assertEqual(len(brain.prompts), 1)
        self.tick(site, brain, minutes_later=3)
        self.assertEqual(site.posts, [MAIN_POST])

    def test_no_log_line_names_a_driver(self):
        doubled = {**MAIN_ANSWER, 'positions': [1] * 10}
        cases = [
            (FakeSite([race(10, race_id=1)]), FakeBrain(MAIN_ANSWER)),
            (FakeSite([race(10, race_id=2)]), FakeBrain(doubled, doubled)),
            (FakeSite([race(10, race_id=3)], refusals=[SiteError(500, 'Failed to submit prediction')]),
             FakeBrain(MAIN_ANSWER)),
            (FakeSite([race(10, race_id=4)]), FakeBrain({'positions': ['Racer07'], 'notebook': 'Racer07'},
                                                        KeyError('Racer07'))),
        ]
        for site, brain in cases:
            line = self.tick(site, brain)
            self.assertTrue(line)
            self.assertNotIn('Racer', line)

    def test_missing_practice_times_do_not_stop_him(self):
        site, brain = FakeSite([race(10)], broken=['/api/stats/']), FakeBrain(MAIN_ANSWER)
        self.tick(site, brain)
        self.assertEqual(site.posts, [MAIN_POST])
        self.assertNotIn('"practice"', brain.prompts[0])
        self.assertNotIn('"qualifying"', brain.prompts[0])

    def test_the_notebook_is_capped(self):
        self.tick(FakeSite([race(10)]), FakeBrain({**MAIN_ANSWER, 'notebook': 'n' * 3000}))
        self.assertEqual(len(self.state.notebook()), 2000)

    # ---- the sheet ----

    def test_the_sheet_holds_what_the_design_lists(self):
        site = FakeSite([race(10)])
        grid = picker()
        grid['drivers'][0].update(q1='1:30.1', q2=None, q3='1:29.9')
        sheet = gaston.build_sheet(site, race(10), grid, [{'race': 'Some GP'}], 'lesson')
        # the picker's own lap times come along: they are stored, the stats sources are not always there
        self.assertEqual(sheet['drivers'][0], {'id': 1, 'name': 'Racer01', 'team': 'T', 'q1': '1:30.1', 'q3': '1:29.9'})
        self.assertEqual(sheet['drivers'][1], {'id': 2, 'name': 'Racer02', 'team': 'T'})
        self.assertEqual(sheet['race']['kind'], 'main')
        self.assertEqual(sheet['grid_source'], 'grid')
        self.assertEqual([d['id'] for d in sheet['drivers']], list(range(1, 23)))
        self.assertEqual(sorted(sheet['practice']), ['1'])  # FP2 is empty, FP3 does not exist
        self.assertEqual(len(sheet['qualifying']), 1)
        self.assertNotIn('sprint_qualifying', sheet)
        self.assertEqual(sheet['standings'][0]['total_points'], 25)
        self.assertEqual((sheet['recent_picks'], sheet['notebook']), ([{'race': 'Some GP'}], 'lesson'))
        self.assertNotIn('image_url', json.dumps(sheet))
        self.assertIn('/api/drivers/standings?season=2027', site.gets)

    def test_recent_picks_are_the_five_newest_scored_ones(self):
        def scored(day, **extra):
            return {**own_pick(status='completed', when=f'2026-05-{day:02d}T13:00:00.000Z', points=day,
                               name=f'GP {day}', **extra),
                    'positionPoints': [{'actualPosition': 2}] + [{'actualPosition': None}] * 9,
                    'firstOutDriverName': 'Racer12'}

        main = [scored(day) for day in (1, 2, 3, 4)] + [own_pick(when='2026-06-01T13:00:00.000Z')]
        sprint = [scored(day, ids=range(1, 9), dnf=None) for day in (5, 6)]
        history = gaston.recent_picks(main, sprint)
        self.assertEqual([h['race'] for h in history], ['GP 6', 'GP 5', 'GP 4', 'GP 3', 'GP 2'])
        self.assertEqual([h['sprint'] for h in history[:3]], [True, True, False])
        self.assertEqual(history[2]['picks'][0], {'driver': 'Racer01', 'predicted': 1, 'finished': 2})
        self.assertEqual(history[2]['first_out'], {'picked': 'Racer11', 'actual': 'Racer12'})
        earlier = gaston.recent_picks(main, sprint, before='2026-05-03T13:00:00.000Z')
        self.assertEqual([h['race'] for h in earlier], ['GP 2', 'GP 1'])

    # ---- ready, rehearsal, config ----

    def test_reports_ready_once(self):
        site, brain = FakeSite([race(90)]), FakeBrain()
        self.assertIn('ready', self.tick(site, brain))
        self.assertIsNone(self.tick(site, brain, minutes_later=1))
        self.assertEqual(site.posts, [('/api/ai-player/ready', {'raceId': 7})])
        self.assertEqual((brain.checks, site.logins), (1, 1))

    def test_a_failed_ready_check_is_not_reported_and_waits(self):
        site, brain = FakeSite([race(90)]), FakeBrain(sick=True)
        self.assertIn('Not logged in', self.tick(site, brain))
        self.assertIsNone(self.tick(site, brain, minutes_later=1))
        self.assertEqual((brain.checks, site.posts), (1, []))

    def test_a_rehearsal_submits_nothing_and_hides_the_result(self):
        finished = {**race(-60 * 24 * 100), 'race_name': 'Old Grand Prix', 'status': 'completed'}
        before = own_pick(status='completed', when='2026-01-01T13:00:00.000Z', name='GP before')
        itself = own_pick(status='completed', when=finished['race_date'], name='Old Grand Prix')
        site, brain = FakeSite([finished], main=[before, itself]), FakeBrain(MAIN_ANSWER)
        text = gaston.rehearse(7, site, brain, CFG, self.state)
        self.assertEqual(site.posts, [])
        self.assertNotIn('"standings"', brain.prompts[0])
        self.assertIn('GP before', brain.prompts[0])
        self.assertNotIn('"race":"Old Grand Prix"', brain.prompts[0])
        self.assertEqual(self.state.notebook(), '')
        self.assertIn('1. Racer01', text)
        self.assertIn('First retirement: Racer11', text)
        self.assertIn('On the sheet: order from grid; practice 1; qualifying yes; sprint qualifying none', text)

    def test_a_rehearsal_refuses_a_race_that_has_not_finished(self):
        site, brain = FakeSite([{**race(600), 'status': 'upcoming'}]), FakeBrain(MAIN_ANSWER)
        text = gaston.rehearse(7, site, brain, CFG, self.state)
        self.assertIn('not finished', text)
        self.assertNotIn('Racer', text)
        self.assertEqual((brain.prompts, site.posts), ([], []))

    def test_config_reads_keys_and_has_defaults(self):
        path = self.folder / 'env'
        path.write_text("# Gaston\nGASTON_EMAIL = g@example.invalid\n\nGASTON_PASSWORD='p=w #1'\n")
        cfg = gaston.load_config(path)
        self.assertEqual(cfg['GASTON_EMAIL'], 'g@example.invalid')
        self.assertEqual(cfg['GASTON_PASSWORD'], 'p=w #1')
        self.assertEqual((cfg['GASTON_SITE'], cfg['GASTON_MODEL']), ('http://localhost:5000', 'sonnet'))


if __name__ == '__main__':
    unittest.main()
