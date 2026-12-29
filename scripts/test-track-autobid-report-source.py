import datetime as dt
import importlib.util
import json
from pathlib import Path
import tempfile
import time
import unittest

spec = importlib.util.spec_from_file_location('tracker', Path(__file__).with_name('track-autobid-report-source.py'))
tracker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tracker)


class TrackReportSourceTest(unittest.TestCase):
    actor = '11111111-1111-4111-8111-111111111111'
    session = '22222222-2222-4222-8222-222222222222'
    connection = '33333333-3333-4333-8333-333333333333'

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        base = Path(directory.name)
        self.server, self.home = base / 'server', base / 'user'
        self.documents = self.home / 'Documents'
        self.old = self.home / 'OneDrive/Documents' / tracker.REPORT_FOLDER
        self.new = self.documents / tracker.REPORT_FOLDER
        self.old_archive = self.old / self.actor / '광고문서'
        self.new_archive = self.new / self.actor / '광고문서'
        for path in (self.old_archive, self.new_archive):
            path.mkdir(parents=True)
        self.now = int(time.time() * 1000)
        self.host = self.server / 'data/rui-performance/host.json'
        self.mirror = self.server / 'data/rui-program-session.json'
        self.report = self.server / 'config/rui-reporting.json'
        self.routing = self.server / 'config/ad-report-routing.json'
        self.put(self.host, {'authenticated': True, 'actorId': self.actor, 'sessionId': self.session, 'checkedAt': self.now})
        self.put(self.mirror, {'pending': {'kind': 'active', 'actorId': self.actor, 'sessionId': self.session},
                               'sessionObservedAtMs': self.now - 20000})
        self.put(self.report, {'programReportRoot': str(self.old), 'actorId': self.actor, 'enabled': True,
                               'programSessionHost': str(self.host), 'channelId': 'TEST',
                               'lifecycleReporting': {'enabled': True, 'activatedAtMs': 42}})
        self.put(self.routing, {'archiveRoot': str(self.old_archive), 'enabled': True,
                                'operation': {'id': 'TEST'}, 'diagnostic': {'id': 'OTHER'}})
        self.perms = []

    def put(self, path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(tracker.encoded(value))

    def proof(self, root, when, actor=None):
        path = root / self.actor / ('업체-' + self.connection) / '실행기록/광고회차/상태.json'
        self.put(path, {'schemaVersion': 1, 'actorId': actor or self.actor,
                        'connectionId': self.connection, 'observedAtMs': when})

    def check(self, allowed, writable=False):
        self.perms.append((allowed, writable))

    def run_tick(self, previous=None, elapsed=0, **opts):
        return tracker.track(self.server, self.home, self.documents, previous or {},
                             self.now + elapsed, check_access=self.check, **opts)

    def two_observations(self):
        self.proof(self.new, self.now - 1000)
        before = self.run_tick()
        self.assertEqual(before['state'], 'candidate_observed')
        self.proof(self.new, self.now + 1000)
        return before

    def test_tracks_same_actor_fresh_source_and_preserves_other_config(self):
        self.proof(self.old, self.now - 1000)
        self.proof(self.new, self.now - 1500)
        self.assertEqual(self.run_tick()['state'], 'current_ready')
        self.proof(self.old, self.now - 100000)
        first = self.two_observations()
        switched = self.run_tick(first, elapsed=2000)
        self.assertEqual(switched['state'], 'switched')
        self.assertEqual(self.perms, [(self.new, False), (self.new_archive, True)])
        report, routing = map(lambda p: json.loads(p.read_bytes()), (self.report, self.routing))
        self.assertEqual(Path(report['programReportRoot']), self.new)
        self.assertEqual(Path(routing['archiveRoot']), self.new_archive)
        self.assertEqual(report['lifecycleReporting']['activatedAtMs'], 42)
        self.assertEqual(routing['diagnostic']['id'], 'OTHER')

    def test_never_promotes_stale_or_wrong_actor_source(self):
        for actor, observed in [(None, self.now - 50000), ('other-actor', self.now - 1000)]:
            self.proof(self.new, observed, actor=actor)
            self.assertEqual(self.run_tick()['state'], 'waiting_for_fresh_source')
        self.proof(self.new, self.now - 1000)
        first = self.run_tick()
        self.assertEqual(self.run_tick(first, elapsed=1000)['state'], 'candidate_observed')
        self.assertEqual(self.run_tick(first, elapsed=31000)['state'], 'waiting_for_current_program_session')
        self.assertEqual(self.perms, [])

    def test_refuses_unapproved_documents_location(self):
        result = tracker.track(self.server, self.home, self.home / 'outside', {}, self.now,
                               check_access=self.check)
        self.assertEqual(result['state'], 'unrecognized_report_location')
        self.assertEqual(self.perms, [])

    def test_pending_switch_recovers_and_does_not_repeat_after_apply(self):
        original_report, original_routing = map(lambda p: json.loads(p.read_bytes()), (self.report, self.routing))
        original_routing['archiveRoot'] = str(self.new_archive)
        self.put(self.routing, original_routing)
        self.proof(self.new, self.now - 1000)
        previous = {'pendingSwitch': {'from': str(self.old), 'to': str(self.new), 'session': self.session,
                                      'routing': original_routing, 'report': original_report}}
        self.assertEqual(self.run_tick(previous)['state'], 'switched')
        self.assertEqual(self.run_tick(previous)['state'], 'current_ready')

    def test_second_write_failure_restores_archive_setting(self):
        first = self.two_observations()
        def write(path, data, before):
            if path == self.report:
                raise OSError('write failure')
            tracker.atomic_write(path, data, before)
        with self.assertRaises(OSError):
            self.run_tick(first, elapsed=2000, access_write=write)
        self.assertEqual(json.loads(self.routing.read_bytes())['archiveRoot'], str(self.old_archive))
        self.assertEqual(json.loads(self.report.read_bytes())['programReportRoot'], str(self.old))

    def test_new_session_or_expired_candidate_needs_two_new_samples(self):
        first = tracker.decision({}, self.new, self.session, self.now - 2000, 0, self.now)
        self.assertEqual(tracker.decision(first, self.new, 'changed', self.now + 1000, 0, self.now + 2000)['state'],
                         'candidate_observed')
        self.assertEqual(tracker.decision(first, self.new, self.session, self.now + 179000, 0, self.now + 180001)['state'],
                         'candidate_observed')

    def test_idle_shutdown_requires_off_ads_and_no_remaining_schedule(self):
        app = self.home / 'AppData' / 'Roaming'
        log = app / 'kitsnode-admin-desktop/auth-state/session-diagnostics.json'
        earlier = self.now - 1000
        closed = dt.datetime.fromtimestamp(self.now / 1000, tracker.KST)
        events = [{'event': 'startup', 'at': (closed - dt.timedelta(minutes=1)).isoformat()},
                  {'event': 'shutdown', 'at': closed.isoformat(), 'revocation': 'confirmed'}]
        self.put(log, events)
        host = json.loads(self.host.read_bytes())
        self.put(self.host, {**host, 'checkedAt': earlier})
        company = self.old / self.actor / ('업체-' + self.connection)
        source = company / '보고서' / (closed.date().isoformat() + '.json')
        product = {'advertising': {'state': 'OFF_AIR'}, 'execution': {'running': False, 'inFlight': False}}
        report = {'schemaVersion': 1, 'mode': 'rule_based_supervision', 'actorId': self.actor,
                  'connectionId': self.connection, 'advertisingSchedulesStatus': 'snapshot',
                  'observedAtMs': earlier, 'products': [product]}
        self.put(source, report)
        journal = company / '실행기록/광고일정'
        journal.mkdir(parents=True)
        check = lambda: tracker.idle_shutdown(self.server, self.home, app, self.now + 60000)
        self.assertEqual(check()['heartbeatAtMs'], earlier)
        product['execution']['running'] = True
        self.put(source, report)
        self.assertIsNone(check())
        product['execution']['running'] = False
        self.put(source, report)
        arm = '44444444-4444-4444-8444-444444444444'
        next_day = closed.date() + dt.timedelta(days=1)
        row = {'schemaVersion': 1, 'armId': arm, 'actorId': self.actor,
               'scope': {'connectionId': self.connection, 'groupId': 'grp-test'},
               'armedAtMs': earlier - 2000, 'updatedAtMs': earlier, 'pendingOperationId': None,
               'phase': 'off_confirmed', 'schedule': {'mode': 'dated', 'startDate': next_day.isoformat(),
               'endDate': next_day.isoformat(), 'endAction': 'stop_ad'},
               'windows': [{'day': next_day.weekday(), 'startMinute': 60, 'endMinute': 90}]}
        file = journal / (arm + '.json')
        self.put(file, row)
        self.assertIsNone(check())
        self.put(file, {**row, 'phase': 'disarmed'})
        self.assertIsNotNone(check())
        self.put(log, [*events[:-1], {**events[-1], 'revocation': 'unconfirmed'}])
        self.assertIsNone(check())
        self.put(log, [*events, {'event': 'startup', 'at': (closed + dt.timedelta(seconds=10)).isoformat()}])
        self.assertIsNone(check())


if __name__ == '__main__':
    unittest.main()
