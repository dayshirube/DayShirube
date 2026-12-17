"""Read existing Container Apps system events only. Never return raw logs or replica IDs."""
import datetime as dt
import re

from . import common

# Keep the receipt of *any* event per app separate from the failed checks.
# A normal scale-out or rolling deployment starts a new replica, not a restart.
QUERY = r"""
| where app in (__APPS__)
| extend peer=iff(isempty(replica), '', tostring(hash(strcat(replica, '/', container))))
| extend probe=case(msg contains 'startup', 'startup', msg contains 'readiness', 'readiness',
                    msg contains 'liveness', 'liveness', 'unknown'),
         code=extract(@"(?i)status code[: ]+(\d{3})",1,msg)
| extend rev=iff(reason=='RevisionCreation', extract(@"([a-z0-9-]+--[a-z0-9-]+)",1,msg),rev)
| project at=TimeGenerated, app, rev, peer, reason, probe, code, timedOut=msg contains 'timeout';
let deployments = events | where reason=='RevisionCreation' | summarize at=min(at) by app, rev, reason;
let coverage = events | summarize at=max(at) by app | extend reason="coverage";
let incidents = events
| where reason in ('ProbeFailed','ContainerRestarted','ContainerCrashed','ContainerStarted')
| distinct at, app, rev, peer, reason, probe, code, timedOut
| top 301 by at desc;
union coverage, incidents, deployments
"""


def read(get, env, now):
    table = 'ContainerAppSystemLogs_CL' if env.legacy else 'ContainerAppSystemLogs'
    suffix = '_s' if env.legacy else ''
    columns = ', '.join(f'{alias}={name}{suffix}' for alias, name in
                        [('app','ContainerAppName'), ('rev','RevisionName'), ('reason','Reason'), ('msg','Log')])
    # Optional columns differ across the legacy and resource-specific tables.
    query = (f"let events = {table} | project TimeGenerated, {columns}, "
             f"replica=tostring(column_ifexists('ReplicaName{suffix}','')), "
             f"container=tostring(column_ifexists('ContainerName{suffix}',''))"
             + QUERY.replace('__APPS__', ','.join(repr(name) for name in env.apps)))
    end = now.astimezone(dt.timezone.utc).replace(microsecond=0)
    start = end - dt.timedelta(days=1)
    stamp = lambda t: t.isoformat().replace('+00:00', 'Z')
    return common.analytics(get, env, query, stamp(start), stamp(end), (table,))


timestamp = common.timestamp


def revision_at(app, label, when, current):
    # Some legacy events carry just the first segment of the revision suffix.
    # Only infer it if a single deployment fits both the prefix and the time.
    if not re.fullmatch('[a-z0-9-]{1,120}', label):
        return None
    prefix = label if label.startswith(app + '--') else app + '--' + label
    revisions = current.get('active', []) + current.get('previous', [])
    if any(r['name'] == prefix for r in revisions):
        return prefix
    matches = [r['name'] for r in revisions
               if r.get('created') and r['name'].startswith(prefix + '-')
               and 0 <= (when - timestamp(r['created'])).total_seconds() <= 300]
    return matches[0] if len(matches) == 1 else None


def mark_recoveries(events, current, successes, traffic):
    """Check this collection's serving revision before downgrading any failures."""
    ready = next((v for v in current.get('active', []) if v['name'] == current.get('ready')), None)
    if (not ready or ready.get('health') != 'Healthy' or not ready.get('created')
            or (ready.get('weight') or 0) <= 0 or current.get('state') != 'Running'):
        return
    active = {v['name'] for v in current['active']}
    for rev in [ready, *current.get('previous', [])]:
        name = rev['name']
        if not rev.get('created'):
            continue
        created = timestamp(rev['created'])
        previous = name != ready['name']
        if previous and (name in active or created >= timestamp(ready['created'])):
            continue
        failures = [e for e in events if e['revision'] == name]
        if not failures:
            continue
        success = successes.get(name)
        if previous and success and all(
                e['level'] == 'watch' and timestamp(e['at']) < success
                and 0 <= (timestamp(e['at']) - created).total_seconds() <= 300 for e in failures):
            for e in failures:
                e.update(level='info', reason='previousRecovered', successAt=success.isoformat())
        elif traffic and all(e['revision'] for e in events):
            mark_rollout(failures, created, traffic['ok'], traffic['errors'])


def mark_rollout(failures, created, successes, errors):
    """Keep repeated readiness timeouts visible as warnings only with complete evidence."""
    repeated = [e for e in failures if e['reason'] == 'repeated']
    if not repeated or any(e['probe'] != 'readiness' for e in repeated):
        return
    if any(not e['_timeout'] or e['code'] or e['probe'] not in ('readiness', 'liveness')
           or not 0 <= (timestamp(e['at']) - created).total_seconds() <= 420
           for e in failures):
        return
    # At cutover, the first partial bucket may still show only the outgoing version.
    # The following full buckets must all have successes on this exact revision.
    ok = successes.get(failures[0]['revision'], set())
    minute = dt.timedelta(minutes=1)
    first = timestamp(failures[0]['at']).replace(second=0, microsecond=0)
    after = timestamp(failures[-1]['at']).replace(second=0, microsecond=0) + minute
    if any(created.replace(second=0, microsecond=0) <= t <= after for t in errors):
        return
    if first not in ok and ((timestamp(failures[0]['at']) - created) > minute
                            or not any(first in minutes for minutes in successes.values())):
        return
    if any(first + i * minute not in ok for i in range(1, (after - first) // minute + 1)):
        return
    for e in repeated:
        e.update(level='watch', reason='rolloutTimeout', successAt=after.isoformat())


def mark_single_timeouts(events, now, traffic):
    """Explain isolated warnings without changing their severity or inferring an outage."""
    margin = dt.timedelta(seconds=60)
    start = now - dt.timedelta(days=1)
    timed = [(timestamp(e['at']), e) for e in events]
    for when, event in timed:
        rev = event['revision']
        if (event['level'] != 'watch' or event['reason'] != 'single'
                or not event['_timeout'] or event['code'] or not rev
                or event['probe'] not in ('liveness', 'readiness', 'startup')
                or when - start < margin or now - when < margin):
            continue
        # Even a different check or a restart nearby can be part of the same incident.
        if any(other is not event and other['revision'] in (None, rev)
               and abs(at - when) <= margin for at, other in timed):
            continue
        event['reason'] = 'singleTimeout'
        series = (traffic or {}).get('minutes', {}).get(rev, {})
        center = when.replace(second=0, microsecond=0)
        buckets = [center + dt.timedelta(minutes=i) for i in range(-2, 3)]
        # Absence of a series or an unfinished minute is not a measured zero.
        for category, field in [('2xx', 'window2xx'), ('5xx', 'window5xx')]:
            points = series.get(category, {})
            if all(t in points for t in buckets):
                event[field] = sum(points[t] for t in buckets)


def classify(rows, apps, sections, now, successes=None, traffic=None):
    covered, records = {}, []
    deployed = {a:{} for a in apps}
    for r in rows:
        app = r['app']
        if app not in apps:
            continue
        when = timestamp(r['at'])
        if not now - dt.timedelta(days=1) <= when <= now:
            continue
        if r['reason'] == 'RevisionCreation':
            name = r.get('rev') or ''
            if re.fullmatch(re.escape(app)+r'--[a-z0-9-]{1,80}', name):
                deployed[app][name] = dict(name=name, created=when.isoformat())
        elif r['reason'] == 'coverage':
            covered[app] = when.isoformat()
        else:
            records.append((when, r))
    currents = {}
    for app in apps:
        part = sections.get('app:' + app, {})
        if part.get('error') or not part.get('value'):
            continue
        current = part['value']
        history = deployed[app]
        history.update({v['name']:v for v in current.get('previous', [])})
        for v in current.get('active', []):
            history.pop(v['name'], None)
        currents[app] = dict(current, previous=list(history.values()))
    truncated = len(records) > 300
    starts, last, events = set(), {}, []
    for when, r in sorted(records, key=lambda item: item[0])[-300:]:
        app, reason = r['app'], r['reason']
        current = currents.get(app, {})
        label = r.get('rev') or ''
        rev = revision_at(app, label, when, current)
        # A retired revision can be absent from the revision list and still serve
        # in this window. Match its full name exactly against the request dimension.
        if (not rev and label in (successes or {}).get(app, {})
                and not sections.get('requests:' + app, {}).get('error')
                and re.fullmatch(re.escape(app) + r'--[a-z0-9-]{1,80}', label)):
            rev = label
        peer = r.get('peer') or ''
        # The inferred revision can change at the five-minute boundary.
        # Replica identity is stable across that boundary and unique per deployment.
        key = (app, peer, '' if peer else rev)
        if reason == 'ContainerStarted':
            if not peer or key not in starts:
                starts.add(key)
                continue
            reason = 'ContainerRestarted'
        if reason not in ('ProbeFailed', 'ContainerRestarted', 'ContainerCrashed'):
            continue
        probe = r.get('probe') if reason == 'ProbeFailed' else 'restart'
        if probe not in ('startup','readiness','liveness','restart'):
            probe = 'unknown'
        code = str(r.get('code') or '')
        item = dict(app=app, revision=rev, at=when.isoformat(), probe=probe,
                    code=code if re.fullmatch('[1-5][0-9]{2}', code) else None,
                    level='watch', reason='single', _timeout=str(r.get('timedOut')).lower() == 'true')
        if probe == 'restart':
            item.update(level='action', reason='restart')
        else:
            live = next((v for v in current.get('active', []) if v.get('name') == rev), None)
            if live and live.get('health') == 'Unhealthy':
                item.update(level='action', reason='unhealthy')
            elif (live and live.get('created') and live.get('health') == 'Healthy'
                  and (live.get('weight') or 0) > 0 and current.get('ready') == rev
                  and current.get('state') == 'Running' and not truncated
                  and 0 <= (when - timestamp(live['created'])).total_seconds() <= 300):
                item.update(level='info', reason='recovered')
            signature = (key, probe)
            previous = last.get(signature)
            if (previous and (peer or rev) and probe != 'unknown'
                    and (when - previous[0]).total_seconds() <= 60):
                previous[1].update(level='action', reason='repeated')
                item.update(level='action', reason='repeated')
            last[signature] = (when, item)
        events.append(item)
    if not truncated:
        for app, current in currents.items():
            requests = sections.get('requests:' + app, {})
            history = [e for e in events if e['app'] == app]
            complete = not requests.get('error') and 'value' in requests and app in covered
            evidence = (traffic or {}).get(app) if complete else None
            if successes and not requests.get('error'):
                mark_recoveries(history, current, successes.get(app, {}), evidence)
            if app in covered:
                mark_single_timeouts(history, now, evidence)
    for e in events:
        e.pop('_timeout')
    return dict(covered=covered, events=events[::-1], truncated=truncated)
