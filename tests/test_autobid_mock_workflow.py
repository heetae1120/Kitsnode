import ast
import pathlib
import unittest

# Exercise the exact parser embedded in the workflow without HTTP or credentials.
source = pathlib.Path('.github/workflows/autobid-mock-schedule.yml').read_text()
script = source.split("          python3 - <<'PY'\n", 1)[1].split('\n          PY', 1)[0]
script = '\n'.join(line[10:] if line.startswith('          ') else line for line in script.splitlines())
tree = ast.parse(script)
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'successful_response')
namespace = {}
exec('import json', namespace)
exec(compile(ast.Module(body=[function], type_ignores=[]), '<workflow>', 'exec'), namespace)
accept = namespace['successful_response']

class WorkflowStatusTest(unittest.TestCase):
    def test_only_known_success_outcomes(self):
        for status in (b'recorded', b'skipped', b'idle'):
            self.assertTrue(accept(200, b'{"status":"' + status + b'"}'))
        for status in (b'blocked', b'unconfirmed', b'other'):
            self.assertFalse(accept(200, b'{"status":"' + status + b'"}'))
    def test_invalid_response_fails_closed(self):
        for status, body in [(503,b'{"status":"recorded"}'),(204,b''),(200,b'bad'),(200,b'[]'),(200,b'{"status":"recorded","extra":true}'),(200,b' '*1025)]:
            self.assertFalse(accept(status,body))

if __name__ == '__main__': unittest.main()
