import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path
import unittest

PATH = Path(__file__).resolve().parents[1] / 'scripts' / 'audit-cloudflare-mock-observations.py'
SPEC = importlib.util.spec_from_file_location('audit_cloudflare_mock_observations', PATH)
audit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit)
START = datetime(2026, 11, 30, 7, 0, tzinfo=timezone.utc)
END = START + timedelta(hours=24)


class AuditTest(unittest.TestCase):
    def test_24h_complete_and_24h_not_elapsed_are_distinct(self):
        rows = [{'started_at': (START + timedelta(minutes=5*i, seconds=10)).isoformat(), 'status': 'idle'} for i in range(288)]
        complete = audit.analyze(rows, START, END, END)
        self.assertEqual(complete['completed_buckets'], 288)
        self.assertTrue(complete['full_24h_elapsed'])
        self.assertEqual(complete['missing_buckets_utc'], [])
        self.assertFalse(complete['caller_identity_verified'])
        early = audit.analyze(rows, START, END, START + timedelta(minutes=9))
        self.assertEqual(early['completed_buckets'], 1)
        self.assertFalse(early['full_24h_elapsed'])

    def test_reports_missing_duplicate_unfinished_and_failure(self):
        rows = [
            {'started_at': START.isoformat(), 'status': 'recorded'},
            {'started_at': (START + timedelta(minutes=1)).isoformat(), 'status': 'idle'},
            {'started_at': (START + timedelta(minutes=10)).isoformat(), 'status': None},
            {'started_at': (START + timedelta(minutes=15)).isoformat(), 'status': 'blocked'},
            {'started_at': (START + timedelta(minutes=20)).isoformat(), 'status': 'skipped'},
        ]
        result = audit.analyze(rows, START, END, START + timedelta(minutes=25))
        self.assertEqual(result['duplicate_buckets_utc'], [START.isoformat()])
        self.assertEqual(result['missing_buckets_utc'], [(START + timedelta(minutes=5)).isoformat()])
        self.assertEqual(result['unfinished_buckets_utc'], [(START + timedelta(minutes=10)).isoformat()])
        self.assertEqual(result['failure_buckets_utc'], [(START + timedelta(minutes=15)).isoformat()])
        self.assertEqual(result['skipped_buckets_utc'], [(START + timedelta(minutes=20)).isoformat()])

    def test_rejects_malformed_windows_and_timezones(self):
        with self.assertRaises(ValueError): audit.analyze([], START, END, datetime.now())
        with self.assertRaises(ValueError): audit.analyze([], START, END-timedelta(minutes=5), END)
        with self.assertRaises(ValueError): audit.analyze([{'started_at': '2026-11-30T07:00:00', 'status': 'idle'}], START, END, END)

    def test_missing_or_wrong_origin_is_reported_not_claimed_verified(self):
        rows=[{'started_at': START.isoformat(),'status':'idle','origin':'cloudflare_mock_alias','integration_version':'cloudflare-mock-v1'},
              {'started_at': (START + timedelta(minutes=5)).isoformat(),'status':'recorded'},
              {'started_at': (START + timedelta(minutes=10)).isoformat(),'status':'idle','origin':'different','integration_version':'cloudflare-mock-v1'}]
        result=audit.analyze(rows, START, END, START+timedelta(minutes=15))
        self.assertEqual(result['origin_unverified_buckets_utc'],[(START+timedelta(minutes=5)).isoformat(),(START+timedelta(minutes=10)).isoformat()])
        self.assertFalse(result['caller_identity_verified'])


if __name__ == '__main__':
    unittest.main()
