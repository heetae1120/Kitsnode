"""Track the authenticated program's report folder without controlling ads."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import tempfile
import time

KST = dt.timezone(dt.timedelta(hours=9))
GUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
REPORT_FOLDER = 'Kitsnode 광고 운영 자료'


def read_bytes(path, limit=8192):
    info = path.lstat()
    if not path.is_file() or path.is_symlink() or getattr(info, 'st_file_attributes', 0) & 0x400:
        raise ValueError('unsafe_report_source')
    if info.st_size > limit:
        raise ValueError('report_source_too_large')
    with path.open('rb') as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError('report_source_too_large')
    return data


def clean_directory(path):
    try:
        info = path.lstat()
        return path.is_dir() and not path.is_symlink() and not (getattr(info, 'st_file_attributes', 0) & 0x400)
    except OSError:
        return False


def observed_at(root, actor, day, now, since):
    scope = root / actor
    if not (clean_directory(root) and clean_directory(scope)):
        return 0
    companies = [p for p in scope.iterdir() if p.name.startswith('업체-') and GUID.fullmatch(p.name[3:])]
    if len(companies) > 100:
        raise ValueError('report_account_limit')
    latest = 0
    for company in companies:
        if not clean_directory(company):
            continue
        for relative in (Path('실행기록/광고회차/상태.json'), Path('보고서') / (day + '.json')):
            path = company / relative
            dirs = relative.parts[:-1]
            if not all(clean_directory(company.joinpath(*dirs[:i])) for i in range(1, len(dirs) + 1)):
                continue
            try:
                item = json.loads(read_bytes(path, 3145728))
            except (OSError, ValueError):
                continue
            stamp = item.get('observedAtMs') if isinstance(item, dict) else None
            if type(stamp) is not int or not max(since - 2000, now - 90000) <= stamp <= now:
                continue
            if item.get('schemaVersion') != 1 or item.get('actorId') != actor or item.get('connectionId') != company.name[3:]:
                continue
            if relative.parts[0] == '보고서' and item.get('mode') != 'rule_based_supervision':
                continue
            latest = max(latest, stamp)
            break
    return latest


def decision(previous, candidate, session, new_observation, current_observation, now):
    if current_observation:
        return {'state': 'current_ready', 'observedAtMs': current_observation}
    if not new_observation:
        return {'state': 'waiting_for_fresh_source'}
    first = previous.get('firstSeenAtMs')
    if (previous.get('state') == 'candidate_observed' and previous.get('candidate') == str(candidate)
            and previous.get('session') == session and type(first) is int and 0 <= now - first <= 180000
            and type(previous.get('observedAtMs')) is int):
        if new_observation > previous['observedAtMs']:
            return {'state': 'switch', 'observedAtMs': new_observation}
        return previous.copy()
    return {'state': 'candidate_observed', 'candidate': str(candidate), 'session': session,
            'observedAtMs': new_observation, 'firstSeenAtMs': now}


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')


def atomic_write(path, data, before=None):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.report-tracker-', delete=False) as handle:
        temp = Path(handle.name)
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    try:
        if before is None:
            os.replace(temp, path)
        else:
            if read_bytes(path) != before:
                raise ValueError('configuration_changed')
            if os.name == 'nt':
                import win32file
                win32file.ReplaceFile(str(temp), str(path), None, 0)
            else:
                os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def verify_service_access(directory, writable=False):
    import ntsecuritycon as rights
    import win32security as acl
    if not clean_directory(directory):
        raise ValueError('source_acl_unverified')
    needed = rights.FILE_GENERIC_READ | rights.FILE_GENERIC_EXECUTE
    if writable:
        needed |= rights.FILE_GENERIC_WRITE | rights.DELETE
    sid = acl.ConvertStringSidToSid('S-1-5-19')
    descriptor = acl.GetNamedSecurityInfo(str(directory), acl.SE_FILE_OBJECT, acl.DACL_SECURITY_INFORMATION)
    table = descriptor.GetSecurityDescriptorDacl()
    allowed = 0
    for index in range(table.GetAceCount()):
        ace = table.GetAce(index)
        header, mask, principal = ace[0], ace[1], ace[-1]
        kind, flags = header
        if principal != sid or flags & acl.INHERIT_ONLY_ACE:
            continue
        if kind == acl.ACCESS_DENIED_ACE_TYPE and mask & needed:
            raise ValueError('source_acl_unverified')
        if kind == acl.ACCESS_ALLOWED_ACE_TYPE:
            allowed |= mask
    if allowed & needed != needed:
        raise ValueError('source_acl_unverified')


def track(server, user_home, documents, previous, now, check_access=verify_service_access,
          access_write=atomic_write, note_pending=None):
    pause = server / 'data/ai-maintenance.pause'
    if pause.exists():
        return {'state': 'maintenance'}
    report_path = server / 'config/rui-reporting.json'
    routing_path = server / 'config/ad-report-routing.json'
    before_report, before_routing = read_bytes(report_path), read_bytes(routing_path)
    report, routing = json.loads(before_report), json.loads(before_routing)
    actor = report.get('actorId', '')
    if (not GUID.fullmatch(actor) or report.get('enabled') is not True
            or report.get('lifecycleReporting', {}).get('enabled') is not True
            or routing.get('enabled') is not True or report.get('channelId') != routing.get('operation', {}).get('id')):
        raise ValueError('config_contract_unverified')
    host_path = server / 'data/rui-performance/host.json'
    if Path(report.get('programSessionHost', '')) != host_path:
        raise ValueError('config_contract_unverified')
    host, mirror = (json.loads(read_bytes(p)) for p in (host_path, server / 'data/rui-program-session.json'))
    identity = mirror.get('pending') or {}
    sid, stamp, since = host.get('sessionId'), host.get('checkedAt'), mirror.get('sessionObservedAtMs')
    if (not isinstance(sid, str) or not GUID.fullmatch(sid) or type(stamp) is not int or type(since) is not int
            or not 0 <= now - stamp < 30000 or not 0 < since <= now
            or host.get('authenticated') is not True or host.get('actorId') != actor
            or identity.get('kind') != 'active' or identity.get('actorId') != actor or identity.get('sessionId') != sid):
        return {'state': 'waiting_for_current_program_session'}
    approved = {user_home / part / REPORT_FOLDER for part in ('Documents', 'OneDrive/Documents')}
    current, preferred = Path(report.get('programReportRoot', '')), documents / REPORT_FOLDER
    if current not in approved or preferred not in approved:
        return {'state': 'unrecognized_report_location', 'configuredRoot': str(current), 'documents': str(documents)}
    current_archive = current / actor / '광고문서'
    preferred_archive = preferred / actor / '광고문서'
    previous_switch = previous.get('pendingSwitch') or {}
    in_progress = (preferred != current and Path(routing.get('archiveRoot', '')) == preferred_archive
                   and previous_switch == {'from': str(current), 'to': str(preferred),
                                           'session': sid, 'routing': routing, 'report': report})
    if Path(routing.get('archiveRoot', '')) != current_archive and not in_progress:
        raise ValueError('archive_config_drift')
    day = dt.datetime.fromtimestamp(now / 1000, KST).date().isoformat()
    current_proof = observed_at(current, actor, day, now, since)
    if preferred == current:
        return {**decision({}, preferred, sid, 0, current_proof, now), 'root': str(current)}
    alternate = observed_at(preferred, actor, day, now, since)
    if in_progress and (not alternate or current_proof):
        # The original source is still usable or the candidate is no longer safe.
        routing['archiveRoot'] = str(current_archive)
        access_write(routing_path, encoded(routing), before_routing)
        return {'state': 'interrupted_switch_reverted', 'root': str(current)}
    change = ({'state': 'switch', 'observedAtMs': alternate} if in_progress else
              decision(previous, preferred, sid, alternate, current_proof, now))
    if change['state'] != 'switch':
        return {**change, 'root': str(current)}
    archive = preferred_archive
    for directory in (preferred, preferred / actor, archive):
        if not clean_directory(directory):
            raise ValueError('unsafe_report_source')
    check_access(preferred)
    check_access(archive, writable=True)
    latest = json.loads(read_bytes(host_path))
    if (pause.exists() or latest.get('sessionId') != sid or latest.get('actorId') != actor
            or latest.get('authenticated') is not True or not 0 <= int(time.time() * 1000) - latest['checkedAt'] < 30000):
        return {'state': 'program_session_changed'}
    if read_bytes(report_path) != before_report or read_bytes(routing_path) != before_routing:
        raise ValueError('configuration_changed')
    routing['archiveRoot'] = str(archive)
    updated_routing = encoded(routing)
    if not in_progress:
        if note_pending is not None:
            note_pending({'from': str(current), 'to': str(preferred),
                          'session': sid, 'routing': routing, 'report': report})
        access_write(routing_path, updated_routing, before_routing)
    report['programReportRoot'] = str(preferred)
    try:
        access_write(report_path, encoded(report), before_report)
    except Exception:
        routing['archiveRoot'] = str(current_archive)
        access_write(routing_path, encoded(routing), before_routing if in_progress else updated_routing)
        raise
    return {**change, 'state': 'switched', 'previousRoot': str(current), 'root': str(preferred)}


def schedule_can_run(row, closed_at):
    phase = row['phase']
    if phase == 'disarmed':
        return bool(row['pendingOperationId'])
    retryable = {'session_changed', 'profile_unavailable', 'control_unavailable',
                 'group_unavailable', 'campaign_unavailable', 'unavailable'}
    if phase == 'hold' and row['reason'] not in retryable:
        return bool(row['pendingOperationId'])
    if phase not in {'off_confirmed', 'stopped', 'hold', 'bootstrap_stopped'} or row['pendingOperationId']:
        return True
    schedule = row['schedule']
    if schedule['mode'] != 'dated':
        return True
    start = dt.date.fromisoformat(schedule['startDate'])
    end = dt.date.fromisoformat(schedule['endDate'])
    windows = row['windows']
    if start > end or schedule['endAction'] != 'stop_ad' or not 1 <= len(windows) <= 42:
        return True
    for window in windows:
        day, begin, finish = (window[k] for k in ('day', 'startMinute', 'endMinute'))
        if any(type(v) is not int for v in (day, begin, finish)) or not (0 <= day <= 6 and 0 <= begin < finish <= 1440):
            return True
        last = end - dt.timedelta(days=(end.weekday() - day) % 7)
        if last >= start and dt.datetime.combine(last, dt.time.min, KST) + dt.timedelta(minutes=finish) > closed_at:
            return True
    return False


def idle_reports(root, actor, since, closed_at):
    scope = root / actor
    if not (clean_directory(root) and clean_directory(scope)):
        return False
    companies = [p for p in scope.iterdir() if p.name.startswith('업체-')]
    if not 1 <= len(companies) <= 100:
        return False
    for company in companies:
        connection = company.name[3:]
        report_dir, history = company / '보고서', company / '실행기록'
        journal = history / '광고일정'
        if not GUID.fullmatch(connection) or not all(map(clean_directory, (company, report_dir, history, journal))):
            return False
        # A shutdown around midnight can still have its last report on the previous day.
        paths = (report_dir / (day.isoformat() + '.json') for day in
                 (closed_at.date(), closed_at.date() - dt.timedelta(days=1)))
        reports = [json.loads(read_bytes(p, 3145728)) for p in paths if p.exists()]
        report = max(reports, key=lambda value: value['observedAtMs'])
        observed = report['observedAtMs']
        closed_ms = int(closed_at.timestamp() * 1000)
        if (type(observed) is not int or not max(since - 2000, closed_ms - 120000) <= observed <= closed_ms
                or report['schemaVersion'] != 1 or report['mode'] != 'rule_based_supervision'
                or report['actorId'] != actor or report['connectionId'] != connection
                or report['advertisingSchedulesStatus'] != 'snapshot' or not isinstance(report['products'], list)
                or any(p['advertising']['state'] != 'OFF_AIR' or p['execution']['running'] is not False
                       or p['execution']['inFlight'] is not False for p in report['products'])):
            return False
        files = [p for p in journal.iterdir() if p.name != '이력']
        if len(files) > 1000:
            return False
        latest = {}
        for file in files:
            if file.suffix != '.json' or not GUID.fullmatch(file.stem):
                return False
            row = json.loads(read_bytes(file, 32768))
            group = row['scope']['groupId']
            if (row['schemaVersion'] != 1 or row['actorId'] != actor or row['scope']['connectionId'] != connection
                    or row['armId'] != file.stem or not re.fullmatch(r'grp-[A-Za-z0-9-]{1,100}', group)
                    or type(row['armedAtMs']) is not int or type(row['updatedAtMs']) is not int
                    or not 0 <= row['armedAtMs'] <= row['updatedAtMs'] <= closed_ms):
                return False
            if group in latest and latest[group]['armedAtMs'] == row['armedAtMs']:
                return False
            if group not in latest or row['armedAtMs'] > latest[group]['armedAtMs']:
                latest[group] = row
        if any(row['armedAtMs'] > observed or schedule_can_run(row, closed_at) for row in latest.values()):
            return False
    return True


def idle_shutdown(server, user_home, app_data, now):
    queue = server / 'data/rui-performance'
    host = json.loads(read_bytes(queue / 'host.json'))
    if not isinstance(host, dict):
        return None
    heartbeat = host.get('checkedAt')
    if type(heartbeat) is not int or now - heartbeat < 30000 or host.get('authenticated') is not True:
        return None
    config = json.loads(read_bytes(server / 'config/rui-reporting.json'))
    actor, session = host.get('actorId'), host.get('sessionId')
    root = Path(config['programReportRoot'])
    if (Path(config['programSessionHost']) != queue / 'host.json' or config['actorId'] != actor
            or not all(isinstance(v, str) and GUID.fullmatch(v) for v in (actor, session))
            or root not in {user_home / part / REPORT_FOLDER for part in ('Documents', 'OneDrive/Documents')}):
        return None
    mirror = json.loads(read_bytes(server / 'data/rui-program-session.json'))
    identity, since = mirror['pending'], mirror['sessionObservedAtMs']
    if (identity['kind'] != 'active' or identity['actorId'] != actor or identity['sessionId'] != session
            or type(since) is not int or not 0 < since <= heartbeat):
        return None
    state = app_data / 'kitsnode-admin-desktop' / 'auth-state'
    if not all(map(clean_directory, (app_data, state.parent, state))):
        return None
    records = json.loads(read_bytes(state / 'session-diagnostics.json', 65536))
    if not isinstance(records, list) or len(records) < 2:
        return None
    last = records[-1]
    if last['event'] != 'shutdown' or last.get('revocation') != 'confirmed':
        return None
    closed_at = dt.datetime.fromisoformat(last['at'].replace('Z', '+00:00')).astimezone(KST)
    started = next(r for r in reversed(records[:-1]) if r['event'] == 'startup')
    started_at = dt.datetime.fromisoformat(started['at'].replace('Z', '+00:00'))
    closed_ms = int(closed_at.timestamp() * 1000)
    if not (started_at.timestamp() * 1000 <= since <= heartbeat <= closed_ms <= min(heartbeat + 15000, now)):
        return None
    if not idle_reports(root, actor, since, closed_at):
        return None
    return {'programReportRoot': str(root), 'actorId': actor, 'sessionId': session,
            'heartbeatAtMs': heartbeat, 'closedAtMs': closed_ms}


def publish_shutdown_status(server, user_home, app_data, now):
    try:
        proof = idle_shutdown(server, user_home, app_data, now)
    except (AttributeError, KeyError, OSError, TypeError, ValueError, StopIteration, OverflowError):
        proof = None
    marker = server / 'data/rui-performance/idle-shutdown.json'
    if proof or marker.exists():
        atomic_write(marker, encoded({'checkedAtMs': now, 'idleShutdown': proof}))


def main():
    from win32com.shell import shell, shellcon
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', type=Path, required=True)
    args = parser.parse_args()
    try:
        previous = json.loads(read_bytes(args.state))
    except FileNotFoundError:
        previous = {}
    now = int(time.time() * 1000)
    stamp = dt.datetime.fromtimestamp(now / 1000, KST).isoformat()
    try:
        publish_shutdown_status(Path('C:/KitsServer'), Path.home(), Path(os.environ['APPDATA']), now)
    except (KeyError, OSError, ValueError):
        pass  # Missing proof leaves ordinary connection monitoring in effect.
    try:
        documents = Path(shell.SHGetFolderPath(0, shellcon.CSIDL_PERSONAL, 0, 0))
        def remember(pending):
            previous['pendingSwitch'] = pending
            atomic_write(args.state, encoded(previous))
        result = track(Path('C:/KitsServer'), Path.home(), documents, previous, now, note_pending=remember)
    except Exception as error:
        reason = str(error)
        result = {'state': 'attention', 'reason': reason if re.fullmatch('[a-z_]{3,60}', reason) else type(error).__name__}
    if result['state'] == 'switched':
        result['lastSwitch'] = {'at': stamp, 'from': result['previousRoot'], 'to': result['root']}
    elif 'lastSwitch' in previous:
        result['lastSwitch'] = previous['lastSwitch']
    if result['state'] in ('attention', 'maintenance', 'waiting_for_current_program_session', 'program_session_changed') and 'pendingSwitch' in previous:
        result['pendingSwitch'] = previous['pendingSwitch']
    result['checkedAt'] = stamp
    atomic_write(args.state, encoded(result))
    print(json.dumps(result, ensure_ascii=False))
    return int(result['state'] == 'attention')


if __name__ == '__main__':
    raise SystemExit(main())
