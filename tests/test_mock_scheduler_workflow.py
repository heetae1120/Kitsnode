import contextlib
import io
import os
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

WORKFLOW = Path(__file__).resolve().parents[1] / '.github/workflows/autobid-mock-schedule.yml'

def embedded_code():
    text = WORKFLOW.read_text()
    block = text.split("          python3 - <<'PY'\n", 1)[1].rsplit('          PY\n', 1)[0]
    return '\n'.join(line[10:] for line in block.splitlines())

class Response:
    status = 200
    def read(self, limit): return b'{"status":"idle"}'
    def __enter__(self): return self
    def __exit__(self, *args): pass

class Opener:
    def __init__(self, fail=False): self.fail = fail; self.request = None
    def open(self, request, timeout):
        self.request = request
        if self.fail: raise HTTPError(request.full_url, 403, 'SENSITIVE_RESPONSE', {}, None)
        return Response()

class WorkflowTest(unittest.TestCase):
    def execute(self, secret, opener):
        output = io.StringIO()
        with patch.dict(os.environ, {'CRON_SECRET': secret}), patch('urllib.request.build_opener', return_value=opener), contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            try: exec(compile(embedded_code(), '<workflow>', 'exec'), {})
            except SystemExit as e: code = e.code
            else: code = 0
        return code, output.getvalue()

    def test_fixed_mock_request_and_no_response_or_secret_logging(self):
        secret = 's' * 40
        opener = Opener()
        code, output = self.execute(secret, opener)
        self.assertEqual(code, 0)
        self.assertNotIn(secret, output)
        self.assertTrue(opener.request.full_url.endswith('/kitsnode-autobid-formal-mock-cron-candidate'))
        self.assertEqual(opener.request.data, b'{}')
        self.assertEqual(opener.request.get_method(), 'POST')
        self.assertEqual(opener.request.get_header('Authorization'), 'Bearer ' + secret)

    def test_invalid_secret_prevents_request(self):
        opener = Opener()
        code, _ = self.execute('', opener)
        self.assertEqual(code, 1)
        self.assertIsNone(opener.request)

    def test_http_failure_does_not_log_response(self):
        secret = 's' * 40
        code, output = self.execute(secret, Opener(fail=True))
        self.assertEqual(code, 1)
        self.assertNotIn(secret, output)
        self.assertNotIn('SENSITIVE_RESPONSE', output)

    def test_schedule_scope_and_permissions(self):
        text = WORKFLOW.read_text()
        for expected in ("1-59/5 * * * *", 'workflow_dispatch:', 'permissions: {}', 'cancel-in-progress: false', 'class NoRedirect'):
            self.assertIn(expected, text)

if __name__ == '__main__': unittest.main()
