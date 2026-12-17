"""Bounded read-only HTTP error breakdown. Never return raw logs to the pack."""
import concurrent.futures as futures
import datetime as dt
import re

from . import common

TTL = 300


def iso(t):
    return t.astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def counts(get, app, start, end):
    data = get('/providers/Microsoft.App/containerApps/'+app+'/providers/Microsoft.Insights/metrics',
               '2023-10-01', timespan=iso(start)+'/'+iso(end), interval='PT1M',
               metricnames='Requests', aggregation='Total', timeout=25,
               **{'$filter':"statusCode eq '*' and revisionName eq '*'", 'top':1000})
    series = data['value'][0]['timeseries']
    if data.get('nextLink') or len(series) >= 1000 or data['value'][0].get('errorCode') not in (None,'Success'):
        raise ValueError()
    total = errors = unavailable = 0
    events = []
    seen = False
    hours = [0]*24
    for line in series:
        dims = {x['name']['value'].lower(): x['value'] for x in line['metadatavalues']}
        code = dims['statuscode']
        revision = dims.get('revisionname','')
        if not re.fullmatch(re.escape(app)+r'--[a-z0-9-]{1,80}',revision):
            revision = ''
        for point in line['data']:
            n = point.get('total')
            if n is None:
                continue
            if n < 0 or int(n) != n:
                raise ValueError()
            t = common.timestamp(point['timeStamp'])
            if not start <= t < end:
                continue
            seen = True
            total += int(n)
            if n and re.fullmatch(r'5[0-9]{2}',code):
                errors += int(n)
                if code == "503":
                    unavailable += int(n)
                hours[int((t-start).total_seconds()//3600)] += int(n)
                events.append(dict(at=iso(t),code=code,count=int(n),revision=revision))
    events.sort(key=lambda row: row['at'],reverse=True)
    return dict(total=total if seen else None,errors=errors if seen else None,hours=hours if seen else [],
                http503=unavailable if seen else None,events=events[:100],truncated=len(events)>100)


# Apps can write one line per sampled failure: "event=http_request_sample status=504 reason=timeout ...".
QUERY = r"""__TABLE__
| where ContainerAppName__S__ in (__APPS__)
| where Log__S__ contains 'event=http_request_sample status=5'
| project at=TimeGenerated, app=ContainerAppName__S__, status=extract(@'\bstatus=(5\d\d)\b',1,Log__S__),
    duration=extract(@'\bduration_ms=(\d+)',1,Log__S__), operation=extract(@'\boperation=(\w+)',1,Log__S__),
    handler=extract(@'\bhandler=(\S+)',1,Log__S__), reason=extract(@'\breason=(\w+)',1,Log__S__),
    site=extract(@'\bsite=(\S+)',1,Log__S__)
| top 50 by at desc"""


def clean_sample(row):
    def label(key, pattern):
        raw = row.get(key) or ''
        return raw if re.fullmatch(pattern,raw) else 'unknown'
    at = common.timestamp(row['at'])
    method = r'[A-Za-z][A-Za-z0-9_$]{0,90}\.[A-Za-z_$][A-Za-z0-9_$]{0,90}'
    duration = str(row.get('duration',''))
    return dict(at=iso(at),app=row.get('app'),status=label('status',r'5\d\d'),
                duration=int(duration) if re.fullmatch(r'\d{1,9}',duration) else None,
                operation=label('operation',r'[a-z_]{1,64}'),handler=label('handler',method),
                reason=label('reason',r'timeout|database|io|api_problem|unexpected|response_status'),
                site=label('site',method+r':\d{1,7}'))


# Pair by replica inside Azure. Never return its identity or log message.
START_QUERY = """__TABLE__
| extend replica=tostring(column_ifexists('ReplicaName__S__',''))
| where ContainerAppName__S__ in (__APPS__)
| where isnotempty(replica) and Reason__S__ in ('AssigningReplica','ContainerStarted')
| summarize assigned=minif(TimeGenerated,Reason__S__=='AssigningReplica'),
            at=minif(TimeGenerated,Reason__S__=='ContainerStarted') by app=ContainerAppName__S__,replica
| where at >= assigned
| project at, app, startupMs=datetime_diff('millisecond',at,assigned)
| top 50 by at desc"""


def ask(get, env, template, table, start, end):
    """Table and app names come from checked settings; the rest of the query is fixed."""
    suffix = '_s' if env.legacy else ''
    table += '_CL' if env.legacy else ''
    text = template.replace('__TABLE__',table).replace('__S__',suffix).replace('__APPS__',','.join(repr(a) for a in env.apps))
    return common.analytics(get, env, text, iso(start), iso(end), (table,))


def samples(get, env, start, end):
    rows = ask(get, env, QUERY, 'ContainerAppConsoleLogs', start, end)
    return [clean_sample(r) for r in rows if r.get('app') in env.apps and re.fullmatch(r'5[0-9]{2}',str(r.get('status','')))]


def starts(get, env, start, end):
    out = []
    for row in ask(get, env, START_QUERY, 'ContainerAppSystemLogs', start, end):
        if row.get('app') in env.apps and re.fullmatch(r'[0-9]{1,8}',str(row.get('startupMs',''))):
            at = common.timestamp(row['at'])
            out.append(dict(at=iso(at),app=row['app'],ms=int(row['startupMs'])))
    return sorted(out,key=lambda item:item['at'],reverse=True)


# Compute a fixed set of labels inside Azure. No paths, addresses or IDs cross this boundary.
INGRESS_QUERY = """let events = ContainerAppHTTPLogs
| where ContainerAppName in (__APPS__)
| project TimeGenerated, app=ContainerAppName, StatusCode, RevisionName, RequestDuration, ResponseFlags, ResponseCodeDetails;
let coverage = events | summarize n=count(), firstAt=min(TimeGenerated), at=max(TimeGenerated),
    failures=countif(StatusCode between (500 .. 599)) | extend reasonGroup="coverage";
let errors = events | where StatusCode between (500 .. 599)
| extend reasonGroup=case(ResponseCodeDetails == 'via_upstream', 'upstream',
    ResponseFlags has 'UH' or ResponseCodeDetails == 'no_healthy_upstream', 'unhealthy',
    ResponseFlags has 'UT' or ResponseCodeDetails contains 'timeout', 'timeout',
    ResponseFlags has 'UF', 'connection', ResponseFlags has 'UO', 'overflow',
    ResponseFlags has 'UR' or ResponseFlags has 'UC', 'reset', 'unknown')
| summarize n=count(), maxMs=max(RequestDuration) by at=bin(TimeGenerated,1m),
    code=StatusCode, revision=RevisionName, app, reasonGroup
| top 50 by at desc;
union coverage, errors"""


def ingress(get, env, start, end):
    query = INGRESS_QUERY.replace('__APPS__',','.join(repr(a) for a in env.apps))
    rows = common.analytics(get, env, query, iso(start), iso(end), ('ContainerAppHTTPLogs',))
    summary, = [row for row in rows if row['reasonGroup']=='coverage']
    n, failures = int(summary['n']), int(summary['failures'])
    if not 0 <= failures <= n:
        raise ValueError()
    if not n:
        return {'state':'empty'}
    def timestamp(value):
        return iso(common.timestamp(value))
    events = []
    for row in rows:
        kind = row['reasonGroup']
        if kind=='coverage':
            continue
        code, revision = str(row['code']), row.get('revision') or ''
        if not re.fullmatch(r'5[0-9]{2}',code) or int(row['n']) <= 0:
            raise ValueError()
        if kind not in ('upstream','unhealthy','timeout','connection','overflow','reset'):
            kind = 'unknown'
        app = row.get('app')
        if app not in env.apps:
            continue
        if not re.fullmatch(re.escape(app)+r'--[a-z0-9-]{1,80}',revision):
            revision = ''
        ms = str(row.get('maxMs',''))
        events.append(dict(at=timestamp(row['at']),app=app,code=code,count=int(row['n']),kind=kind,
                           revision=revision,maxMs=int(ms) if re.fullmatch(r'[0-9]{1,10}',ms) else None))
    events.sort(key=lambda row: row['at'],reverse=True)
    return dict(state='ready',first=timestamp(summary['firstAt']),last=timestamp(summary['at']),
                total=n,failures=failures,events=events[:50])


def snapshot(workspace, data, scope, now):
    env = common.environment(data,scope)
    folder = workspace/'.bridge/cloud-costs'
    path = folder/f'errors-{scope}.json'
    with common.lease(folder/f'errors-{scope}.lock') as guard:
        if guard is None:
            return {'state':'busy'}
        prior = common.cached(path,env.fingerprint)
        if 0 <= now.timestamp()-prior.get('time',0) < TTL:
            return prior['result']
        end = now.replace(second=0,microsecond=0)
        start = end-dt.timedelta(days=1)
        result = dict(state='ready',scope=scope,start=iso(start),end=iso(end),apps={})
        try:
            get = common.resource_group(env)
        except Exception as exc:
            return dict(state=common.state_of(exc))
        with futures.ThreadPoolExecutor(max_workers=5) as pool:
            jobs = {app:pool.submit(counts,get,app,start,end) for app in env.apps}
            logs = {}
            if env.workspace and env.apps:
                logs['starts'] = pool.submit(starts,get,env,start,end)
                if env.samples:
                    logs['samples'] = pool.submit(samples,get,env,start,end)
                if env.http_logs:
                    logs['ingress'] = pool.submit(ingress,get,env,start,end)
            for app, job in jobs.items():
                try:
                    result['apps'][app] = job.result()
                except Exception as exc:
                    result['apps'][app] = {'error':common.state_of(exc)}
            for key, job in logs.items():
                try:
                    result[key] = job.result()
                except Exception as exc:
                    # Startup times are extra: without the log table the card is simply not shown.
                    if key == 'samples':
                        result['logError'] = common.state_of(exc)
                    elif key == 'ingress':
                        result[key] = {'state':'error','error':common.state_of(exc)}
        common.store_cache(path,dict(time=now.timestamp(),pin=env.fingerprint,result=result))
        return result
