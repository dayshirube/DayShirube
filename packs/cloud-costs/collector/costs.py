"""Azure Cost Management actuals: daily totals per environment and monthly amounts per resource."""
import collections
import datetime as dt
from decimal import Decimal, ROUND_HALF_UP
import time
from urllib.parse import urlsplit

from . import common
from .common import SyncError

JST = dt.timezone(dt.timedelta(hours=9))
API = '2023-11-01'
# The same service can come back under its older or newer billing name.
SERVICES = {'Azure Container Apps': 'Container Apps', 'Azure Monitor': 'Monitor',
            'Microsoft Entra': 'Entra ID', 'Microsoft Entra ID': 'Entra ID'}


# Cost Management allows only a few queries a minute, so the daily read waits instead of giving up.
THROTTLE_WAIT, THROTTLE_TRIES = 30, 4
COOLDOWN = {'auth': 60, 'cli': 60, 'throttle': 600}


def query(subscription, start, end, *, groups=(), by=('ResourceGroupName', 'ServiceName'), tries=1):
    path = f'/subscriptions/{subscription}/providers/Microsoft.CostManagement/query'
    url = common.ARM + path + '?api-version=' + API
    dataset = {'granularity': 'Daily', 'aggregation': {'totalCost': {'name': 'PreTaxCost', 'function': 'Sum'}},
               'grouping': [{'type': 'Dimension', 'name': k} for k in by]}
    if groups:
        dataset['filter'] = {'dimensions': {'name': 'ResourceGroupName', 'operator': 'In', 'values': list(groups)}}
    body = {'type': 'ActualCost', 'timeframe': 'Custom', 'dataset': dataset,
            'timePeriod': {'from': start.isoformat() + 'T00:00:00Z', 'to': end.isoformat() + 'T23:59:59Z'}}
    key, rows = common.token(subscription), []
    for _ in range(20):
        parsed = urlsplit(url)
        if parsed.scheme != 'https' or parsed.netloc != 'management.azure.com' or parsed.path.lower() != path.lower():
            raise SyncError('page')
        for attempt in range(1, tries + 1):
            try:
                page = common.send(url, key, body, timeout=60)['properties']
                break
            except Exception as exc:
                state = common.state_of(exc)
                if state != 'throttle' or attempt == tries:
                    raise SyncError(state) from None
            time.sleep(THROTTLE_WAIT)
        names = [col['name'] for col in page['columns']]
        for row in page['rows']:
            if len(row) != len(names):
                raise SyncError('format')
            rows.append(dict(zip(names, row)))
        url = page.get('nextLink')
        if not url:
            return rows
    raise SyncError('page')


def amount(row):
    if row.get('Currency') != 'JPY':
        raise SyncError('currency')
    value = Decimal(str(row['PreTaxCost']))
    if not value.is_finite():
        raise SyncError('format')
    return dt.datetime.strptime(str(row['UsageDate']), '%Y%m%d').date(), value


def yen(value):
    return float(value.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))


def month_end(day):
    return (day.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - dt.timedelta(days=1)


def aggregate(batches, end, envs, *, keep_other=True):
    """batches: {subscription: rows}. Other resource groups go to "shared", or are left out if the person chose so."""
    order = [e.id for e in envs.values() if not e.shared]
    common_groups = {(e.subscription, g) for e in envs.values() if e.shared for g in e.groups}
    owner = {(e.subscription, e.group): e.id for e in envs.values() if e.ready}
    costs, days, seen = collections.defaultdict(Decimal), collections.defaultdict(Decimal), set()
    for subscription, rows in batches.items():
        for row in rows:
            date, value = amount(row)
            if not end.replace(day=1) <= date <= end:
                raise SyncError('dates')
            name = row['ServiceName']
            if not isinstance(name, str) or not name.strip():
                raise SyncError('format')
            seen.add((subscription, date.day))
            place = (subscription, (row['ResourceGroupName'] or '').strip().lower())
            env = owner.get(place, 'shared')
            if env == 'shared' and not keep_other and place not in common_groups:
                continue
            costs[env, SERVICES.get(name, name)] += value
            days[date.day, env] += value
    # A lagging or empty response must not advance the cutoff.
    if any((subscription, end.day) not in seen for subscription in batches):
        raise SyncError('pending')
    order.append('shared')
    items = sorted(costs.items(), key=lambda i: (order.index(i[0][0]), -i[1], i[0][1]))
    services = [{'env': e, 'service': s, 'yen': yen(v)} for (e, s), v in items if yen(v) != 0]
    daily = [{'date': end.replace(day=n).isoformat(), **{e: yen(days[n, e]) for e in order}} for n in range(1, end.day + 1)]
    return {'through': end.isoformat(), 'services': services, 'daily': daily}


def due(now, months):
    # Before 10:00 JST, catch up to the most recent scheduled run.
    end = now.date() - dt.timedelta(days=1 if now.hour >= 10 else 2)
    record = months.get(end.isoformat()[:7], {})
    if 'through' not in record or dt.date.fromisoformat(record['through']) < end:
        return end
    # On the next check, close a previously started month after an offline rollover.
    previous = end.replace(day=1) - dt.timedelta(days=1)
    prior = months.get(previous.isoformat()[:7], {})
    if prior.get('through') and dt.date.fromisoformat(prior['through']) < previous:
        return previous
    return None


def check(workspace, data, now):
    envs = common.environments(data)
    if not any(e.ready for e in envs.values()):
        return {'state': 'setup'}
    months = data.get('months') if isinstance(data.get('months'), dict) else {}
    end = due(now, months)
    if end is None:
        return {'state': 'current'}
    with common.lease(workspace / '.bridge/cloud-costs/sync.lock') as guard:
        if guard is None:
            return {'state': 'busy'}
        guard.seek(0)
        last = guard.read().split()
        mark = common.hashlib.sha256(''.join(e.fingerprint for e in envs.values()).encode()).hexdigest()[:16]
        if len(last) == 4 and last[:2] == [end.isoformat(), mark] and 0 <= time.time() - float(last[2]) < COOLDOWN.get(last[3], 3600):
            return {'state': last[3]}
        state = 'retry'
        try:
            subscriptions = dict.fromkeys(e.subscription for e in envs.values() if e.subscription and (e.ready or e.groups))
            batches = {s: query(s, end.replace(day=1), end, tries=THROTTLE_TRIES) for s in subscriptions}
            other = (data.get('azure') or {}).get('other_groups') != 'ignore'
            patch = aggregate(batches, end, envs, keep_other=other)
            month = end.isoformat()[:7]
            # A prior valid date may disappear if billing is still being consolidated.
            reported = {str(r['UsageDate']) for rows in batches.values() for r in rows}
            if any(day['date'].replace('-', '') not in reported and any(v for k, v in day.items() if k != 'date')
                   for day in months.get(month, {}).get('daily', [])):
                raise SyncError('dates')
            return {'state': 'ready', 'month': month, 'patch': patch, 'today': now.date().isoformat()}
        except SyncError as exc:
            state = str(exc)
            return {'state': state}
        finally:
            guard.seek(0)
            guard.truncate()
            guard.write(f'{end.isoformat()} {mark} {time.time()} {state}')
            guard.flush()


def resource_amounts(rows, env, end):
    totals, daily, unknown, latest = {}, {}, Decimal(0), None
    for row in rows:
        day, value = amount(row)
        if not end.replace(day=1) <= day <= end:
            raise SyncError('dates')
        latest = max(day, latest or day)
        parts = (row.get('ResourceId', row.get('ResourceID')) or '').lower().strip('/').split('/')
        if len(parts) < 4 or parts[0] != 'subscriptions' or parts[2] != 'resourcegroups':
            unknown += value
            continue
        if parts[1] != env.subscription or parts[3] not in env.groups:
            raise SyncError('account')
        if len(parts) < 8 or parts[4] != 'providers' or len(parts) % 2 or 'providers' in parts[6:]:
            unknown += value
            continue
        # Convert nested ARM ids into the same type/name tuple as the inventory.
        key = '/'.join([parts[3], parts[5], *parts[6::2], *parts[7::2]])
        totals[key] = totals.get(key, Decimal(0)) + value
        amounts = daily.setdefault(key, {})
        amounts[day.day] = amounts.get(day.day, Decimal(0)) + value
    if not latest:
        raise SyncError('empty')
    series = {key: [float(days[d]) if d in days else None for d in range(1, latest.day + 1)] for key, days in daily.items()}
    return dict(through=latest.isoformat(), amounts={k: float(v) for k, v in totals.items()}, daily=series, unknown=float(unknown))


def resource_year(rows, env, start, end):
    buckets = {}
    for row in rows:
        day, _ = amount(row)
        if not start <= day <= end:
            raise SyncError('dates')
        buckets.setdefault(day.isoformat()[:7], []).append(row)
    months = {m: resource_amounts(items, env, min(end, month_end(dt.date.fromisoformat(m + '-01'))))['amounts']
              for m, items in buckets.items()}
    return dict(months=months, through=end.isoformat())


def resources(workspace, data, scope, month, now, annual=False):
    env = common.environments(data).get(scope) if isinstance(scope, str) else None
    if not env or not env.groups or not env.subscription:
        return {'state': 'setup'}
    try:
        start = dt.date.fromisoformat(str(month) + '-01')
    except ValueError:
        return {'state': 'invalid'}
    if start.strftime('%Y-%m') != month:
        return {'state': 'invalid'}
    end = min(month_end(start), now.date() - dt.timedelta(days=1 if now.hour >= 10 else 2))
    if annual:
        if start > now.date():
            return {'state': 'pending'}
        start = (start.replace(year=start.year - 1, day=28) + dt.timedelta(days=4)).replace(day=1)
    if end < start:
        return {'state': 'pending'}
    folder = workspace / '.bridge/cloud-costs'
    with common.lease(folder / 'resources.lock') as guard:
        if guard is None:
            return {'state': 'busy'}
        path = folder / f"{'year' if annual else 'month'}-{scope}-{month}.json"
        prior = common.cached(path, env.fingerprint)
        if prior.get('end') == end.isoformat() and 0 <= now.timestamp() - prior.get('time', 0) < 3600:
            return prior['result']
        rows = query(env.subscription, start, end, groups=env.groups, by=('ResourceId',))
        found = resource_year(rows, env, start, end) if annual else resource_amounts(rows, env, end)
        result = dict(state='ready', scope=scope, month=month, **found)
        common.store_cache(path, dict(pin=env.fingerprint, end=end.isoformat(), time=now.timestamp(), result=result))
        return result
