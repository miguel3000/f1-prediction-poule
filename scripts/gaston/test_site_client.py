import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from site_client import Site, SiteError


class FakeSite(BaseHTTPRequestHandler):
    """Answers like the app: a status and JSON per (method, path); records what it was sent."""

    answers = {}
    seen = []

    def _serve(self):
        length = int(self.headers.get('Content-Length') or 0)
        body = json.loads(self.rfile.read(length)) if length else None
        FakeSite.seen.append({'method': self.command, 'path': self.path, 'body': body,
                              'auth': self.headers.get('Authorization')})
        status, payload = FakeSite.answers.get((self.command, self.path), (404, {'error': 'nope'}))
        data = payload.encode() if isinstance(payload, str) else json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = _serve

    def log_message(self, *args):
        pass


class SiteClientTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), FakeSite)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f'http://127.0.0.1:{cls.server.server_address[1]}'

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        FakeSite.answers = {}
        FakeSite.seen = []
        self.site = Site(self.base)

    def test_upcoming_is_empty_on_404(self):
        FakeSite.answers[('GET', '/api/races/upcoming')] = (404, {'error': 'No upcoming races found'})
        self.assertEqual(self.site.upcoming(), [])

    def test_requests_after_login_carry_the_token(self):
        FakeSite.answers[('POST', '/api/auth/login-password')] = (200, {'token': 't1'})
        FakeSite.answers[('GET', '/api/predictions/user')] = (200, [])
        FakeSite.answers[('POST', '/api/predictions')] = (200, {'message': 'ok'})
        self.site.login('g@example.invalid', 'pw')
        self.assertEqual(self.site.get('/api/predictions/user'), [])
        self.site.post('/api/predictions', {'raceId': 1})
        self.assertEqual(FakeSite.seen[0]['body'], {'email': 'g@example.invalid', 'password': 'pw'})
        self.assertIsNone(FakeSite.seen[0]['auth'])
        self.assertEqual([s['auth'] for s in FakeSite.seen[1:]], ['Bearer t1', 'Bearer t1'])
        self.assertEqual(FakeSite.seen[2]['body'], {'raceId': 1})

    def test_refusal_carries_the_sites_message(self):
        FakeSite.answers[('POST', '/api/predictions')] = (400, {'error': 'Predictions are locked for this race'})
        with self.assertRaises(SiteError) as caught:
            self.site.post('/api/predictions', {})
        self.assertEqual(caught.exception.status, 400)
        self.assertEqual(caught.exception.message, 'Predictions are locked for this race')

    def test_an_answer_that_is_not_json_is_a_site_error(self):
        # The rate limiter answers with plain text, and a restarting site with a proxy page
        FakeSite.answers[('GET', '/api/drivers')] = (429, 'Too many requests from this IP, please try again later.')
        FakeSite.answers[('GET', '/api/races/upcoming')] = (200, '<html>starting</html>')
        with self.assertRaises(SiteError) as limited:
            self.site.get('/api/drivers')
        self.assertEqual(limited.exception.status, 429)
        with self.assertRaises(SiteError):
            self.site.upcoming()

    def test_unreachable_site_is_a_site_error(self):
        with self.assertRaises(SiteError) as caught:
            Site('http://127.0.0.1:9', timeout=2).get('/api/drivers')
        self.assertEqual(caught.exception.status, 0)


if __name__ == '__main__':
    unittest.main()
