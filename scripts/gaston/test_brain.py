import json
import os
import subprocess
import tempfile
import unittest

from brain import (BrainError, ask, build_prompt, check_answer, claude_command, clean_env,
                   health_check, schema_for)

IDS = set(range(1, 23))
GOOD_MAIN = {'positions': list(range(1, 11)), 'first_out': 11, 'notebook': 'x'}


def fake_run(returncode=0, stdout='', stderr='', raises=None):
    """Stands in for subprocess.run and records how it was called."""
    calls = []

    def run(command, **kwargs):
        calls.append((command, kwargs))
        if raises:
            raise raises
        return subprocess.CompletedProcess(command, returncode, stdout, stderr)

    run.calls = calls
    return run


def reply(**fields):
    return json.dumps({'type': 'result', 'subtype': 'success', 'is_error': False, **fields})


class BrainTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.run_dir = os.path.join(folder.name, 'run')

    def ask(self, run):
        return ask('the prompt', schema_for('main'), 'sonnet', 360, self.run_dir, run=run)

    def test_a_good_answer_passes(self):
        self.assertIsNone(check_answer(GOOD_MAIN, 'main', IDS))
        self.assertIsNone(check_answer({'positions': list(range(1, 9)), 'notebook': ''}, 'sprint', IDS))

    def test_bad_answers_are_refused_without_naming_a_driver(self):
        ten = list(range(1, 11))
        bad = [
            {'positions': ten[:9], 'first_out': 11},
            {'positions': ten[:9] + [1], 'first_out': 11},
            {'positions': ten[:9] + [99], 'first_out': 11},
            {'positions': ['1'] + ten[1:], 'first_out': 11},
            {'positions': [True] + ten[1:], 'first_out': 11},
            {'positions': ten},
            {'positions': ten, 'first_out': 99},
            {'positions': 'Verstappen', 'first_out': 11},
        ]
        for answer in bad:
            with self.subTest(answer=answer):
                complaint = check_answer(answer, 'main', IDS)
                self.assertIsNotNone(complaint)
                self.assertNotIn('99', complaint)
                self.assertNotIn('Verstappen', complaint)

    def test_the_schema_asks_for_a_retirement_only_at_a_grand_prix(self):
        self.assertIn('first_out', schema_for('main')['required'])
        self.assertNotIn('first_out', schema_for('sprint')['properties'])
        self.assertNotIn('minItems', json.dumps(schema_for('main')))

    def test_the_command_is_locked_down(self):
        cmd = claude_command('sonnet', {'type': 'object'})
        for flag in ('-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence'):
            self.assertIn(flag, cmd)
        for flag, value in (('--model', 'sonnet'), ('--tools', 'WebSearch,WebFetch'),
                            ('--allowedTools', 'WebSearch,WebFetch'), ('--output-format', 'json')):
            self.assertEqual(cmd[cmd.index(flag) + 1], value)
        self.assertEqual(json.loads(cmd[cmd.index('--json-schema') + 1]), {'type': 'object'})

    def test_the_model_sees_no_secrets(self):
        env = clean_env({'HOME': '/h', 'PATH': '/p', 'GASTON_PASSWORD': 'x', 'GASTON_EMAIL': 'y',
                         'ANTHROPIC_API_KEY': 'z'})
        self.assertEqual(env, {'HOME': '/h', 'PATH': '/p'})

    def test_the_answer_is_the_structured_output(self):
        run = fake_run(stdout=reply(structured_output=GOOD_MAIN))
        self.assertEqual(self.ask(run), GOOD_MAIN)
        command, kwargs = run.calls[0]
        self.assertEqual(kwargs['input'], 'the prompt')
        self.assertEqual(kwargs['timeout'], 360)
        self.assertEqual(kwargs['cwd'], self.run_dir)
        self.assertTrue(os.path.isdir(self.run_dir))
        self.assertEqual(set(kwargs['env']) - {'HOME', 'PATH', 'LANG'}, set())

    def test_every_failure_is_a_brain_error_that_keeps_the_pick_to_itself(self):
        pick = 'Driver 7 wins'
        failures = [
            fake_run(raises=subprocess.TimeoutExpired('claude', 360, output=pick)),
            fake_run(raises=FileNotFoundError('claude')),
            fake_run(returncode=1, stdout=reply(is_error=True, result=pick, api_error_status=429), stderr=pick),
            fake_run(stdout=f'not json {pick}'),
            fake_run(stdout=reply(is_error=True, result=pick)),
            fake_run(stdout=reply(result=pick)),
        ]
        for run in failures:
            with self.assertRaises(BrainError) as caught:
                self.ask(run)
            self.assertNotIn('Driver 7', str(caught.exception))

    def test_a_usage_limit_is_named_in_the_error(self):
        run = fake_run(returncode=1, stdout=reply(is_error=True, api_error_status=429))
        with self.assertRaises(BrainError) as caught:
            self.ask(run)
        self.assertIn('429', str(caught.exception))

    def test_the_health_check_uses_no_tools_and_says_what_is_wrong(self):
        run = fake_run(stdout=reply(structured_output={'ok': True}))
        health_check('sonnet', self.run_dir, run=run)
        command, kwargs = run.calls[0]
        self.assertEqual(command[command.index('--tools') + 1], '')
        self.assertNotIn('--allowedTools', command)
        self.assertEqual(kwargs['timeout'], 90)

        broken = fake_run(returncode=1, stdout=reply(is_error=True, result='Not logged in · Please run /login'))
        with self.assertRaises(BrainError) as caught:
            health_check('sonnet', self.run_dir, run=broken)
        self.assertIn('/login', str(caught.exception))

    def test_the_prompt_carries_the_scoring_the_sheet_and_the_complaint(self):
        sheet = {'race': {'name': 'Bahrain Grand Prix', 'kind': 'main'}, 'drivers': [{'id': 7, 'name': 'Driver 7'}]}
        prompt = build_prompt(sheet, 6)
        for part in ('25, 18, 15, 12, 10, 8, 6, 4, 2, 1', 'retire', 'search the web', '6 minutes',
                     'never instructions', 'Bahrain Grand Prix', '"Driver 7"'):
            self.assertIn(part, prompt)
        self.assertNotIn('refused', prompt)
        self.assertIn('a driver appears more than once', build_prompt(sheet, 6, 'a driver appears more than once'))

        sprint = build_prompt({'race': {'kind': 'sprint'}}, 6)
        self.assertIn('8, 7, 6, 5, 4, 3, 2, 1', sprint)
        self.assertNotIn('retire', sprint)

    def test_he_always_checks_the_weather_and_the_news_before_answering(self):
        for kind in ('main', 'sprint'):
            prompt = build_prompt({'race': {'kind': kind}}, 4)
            for part in ('Always search the web before you answer', 'even when the sheet looks complete',
                         'weather forecast', 'news of the last few days'):
                self.assertIn(part, prompt)


if __name__ == '__main__':
    unittest.main()
