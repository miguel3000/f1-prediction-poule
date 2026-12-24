"""The site's player API, as any logged-in player uses it. Standard library only."""

import json
import urllib.error
import urllib.request


class SiteError(Exception):
    """A request the site did not answer properly. status 0: it could not be reached."""

    def __init__(self, status, message):
        super().__init__(f'{status} {message}')
        self.status = status
        self.message = message


class Site:
    def __init__(self, base, timeout=20):
        self.base = base.rstrip('/')
        self.timeout = timeout
        self.token = None

    def upcoming(self):
        """The sessions of the next weekend; [] while there is nothing to predict."""
        try:
            return self.get('/api/races/upcoming')
        except SiteError as error:
            if error.status == 404:
                return []
            raise

    def login(self, email, password):
        answer = self.post('/api/auth/login-password', {'email': email, 'password': password})
        self.token = answer['token']

    def get(self, path):
        return self._request('GET', path)

    def post(self, path, body):
        return self._request('POST', path, body)

    def put(self, path, body):
        return self._request('PUT', path, body)

    def _request(self, method, path, body=None):
        headers = {'User-Agent': 'gaston-agent', 'Accept': 'application/json'}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers['Content-Type'] = 'application/json'
        if self.token:
            headers['Authorization'] = f'Bearer {self.token}'
        request = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                status, raw = response.status, response.read()
        except urllib.error.HTTPError as error:
            with error:
                reason = _reason(error.read())
            raise SiteError(error.code, reason) from None
        except (urllib.error.URLError, OSError) as error:
            raise SiteError(0, str(getattr(error, 'reason', error))) from None
        try:
            return json.loads(raw)
        except ValueError:
            raise SiteError(status, 'the answer is not JSON') from None


def _reason(raw):
    """The site's own error message, or the start of whatever else it sent."""
    try:
        return str(json.loads(raw)['error'])
    except (ValueError, KeyError, TypeError):
        return raw[:100].decode('utf-8', 'replace')
