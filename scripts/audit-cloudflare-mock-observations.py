#!/usr/bin/env python3
"""Summarize 5-minute mock observation coverage from a read-only JSON export.

This is an offline audit, not a scheduler or monitoring service. Observations
do not carry the caller identity; correlate with Cloudflare/Edge logs before
attributing a bucket to an automatic trigger. End is exclusive and unfinished
buckets are excluded. Input contains only observation fields, never secrets.
"""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

STEP = timedelta(minutes=5)
STATUSES = {'idle', 'recorded', 'skipped', 'blocked', 'unconfirmed'}


def parse_time(value):
    if not isinstance(value, str):
        raise ValueError('timestamp must be an ISO 8601 string')
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('timestamp must include a timezone')
    return dt.astimezone(timezone.utc)


def analyze(rows, start, end, as_of):
    if start.tzinfo is None or end.tzinfo is None or as_of.tzinfo is None:
        raise ValueError('timestamps must include timezone')
    start, end, as_of = (x.astimezone(timezone.utc) for x in (start, end, as_of))
    if end <= start or end-start != timedelta(hours=24):
        raise ValueError('audit requires one exact 24-hour window')
    if start.second or start.microsecond or start.minute % 5:
        raise ValueError('start must align to a 5-minute boundary')
    by_bucket = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError('invalid observation')
        begun = parse_time(row.get('started_at'))
        status = row.get('status')
        if status is not None and status not in STATUSES:
            raise ValueError('invalid observation status')
        if start <= begun < end:
            bucket = start + ((begun - start) // STEP) * STEP
            by_bucket.setdefault(bucket, []).append((status, row.get('origin'), row.get('integration_version')))
    completed = max(0, min(288, (min(end, as_of)-start)//STEP))
    missing, duplicates, incomplete, failures, skipped, origin_unverified = [], [], [], [], [], []
    counts = Counter()
    for index in range(completed):
        bucket = start + index*STEP
        entries = by_bucket.get(bucket, [])
        statuses = [entry[0] for entry in entries]
        counts.update(x if x is not None else 'unfinished' for x in statuses)
        label = bucket.isoformat()
        if not statuses: missing.append(label)
        if len(statuses) > 1: duplicates.append(label)
        if None in statuses: incomplete.append(label)
        if any(x in ('blocked', 'unconfirmed') for x in statuses): failures.append(label)
        if 'skipped' in statuses: skipped.append(label)
        if entries and any(origin != 'cloudflare_mock_alias' or version != 'cloudflare-mock-v1' for _, origin, version in entries):
            origin_unverified.append(label)
    return {'window_start_utc': start.isoformat(), 'window_end_utc': end.isoformat(),
            'completed_buckets': completed, 'total_buckets': 288,
            'full_24h_elapsed': as_of >= end, 'missing_buckets_utc': missing,
            'duplicate_buckets_utc': duplicates, 'unfinished_buckets_utc': incomplete,
            'failure_buckets_utc': failures, 'skipped_buckets_utc': skipped,
            'origin_unverified_buckets_utc': origin_unverified,
            'status_counts': dict(counts),
            'caller_identity_verified': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('json_path', type=Path)
    parser.add_argument('--start', required=True, help='aligned 24h start, ISO timestamp')
    parser.add_argument('--end', required=True, help='exclusive end, exactly 24h later')
    parser.add_argument('--as-of', help='audit cutoff; defaults to current UTC')
    args = parser.parse_args()
    rows = json.loads(args.json_path.read_text(encoding='utf-8'))
    if not isinstance(rows, list):
        raise ValueError('JSON must be an array of observation rows')
    as_of = parse_time(args.as_of) if args.as_of else datetime.now(timezone.utc)
    print(json.dumps(analyze(rows, parse_time(args.start), parse_time(args.end), as_of), ensure_ascii=False))


if __name__ == '__main__':
    main()
