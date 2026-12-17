"""Read-only operational snapshots. No user-supplied URLs, resource IDs or CLI options."""
import concurrent.futures as futures
import datetime as dt
import io
import json
import math
import re
from statistics import mean
import urllib.error
import urllib.parse
import urllib.request
import zipfile

from . import common
from . import probes

TTL = 300


def probe(url, timeout=9):
    req = urllib.request.Request(url, headers={'User-Agent': 'DayShirube'})
    with urllib.request.build_opener(common.NoRedirect).open(req, timeout=timeout) as res:
        return {'status': res.status, 'revision': res.headers.get('X-Revision', '')[:100]}


def inventory(get):
    obj = get('/resources', '2021-04-01', **{'$expand':'createdTime,changedTime,provisioningState'})
    if obj.get('nextLink') or not obj['value']:
        raise ValueError()
    return sorted([{'name':r['name'], 'kind':r['type'], 'region':r.get('location'),
                    'state':r.get('provisioningState'), 'changed':r.get('changedTime')}
                   for r in obj['value']], key=lambda x:(x['kind'],x['name']))


def health(get):
    obj = get('/providers/Microsoft.ResourceHealth/availabilityStatuses', '2025-05-01', timeout=25)
    if obj.get('nextLink'):
        raise ValueError()
    return {r['id'].lower().split('/providers/',1)[1].split('/providers/')[0]:
            r['properties']['availabilityState'] for r in obj['value']}


ALERT_KINDS = ('microsoft.insights/metricalerts', 'microsoft.insights/scheduledqueryrules',
               'microsoft.insights/activitylogalerts')


def alert_rule(get, item):
    """Keep only the evaluation interval and combined state, never queries or recipients."""
    kind, name = item['kind'].lower(), item['name']
    if kind not in ALERT_KINDS or not name or name in ('.', '..') or '/' in name:
        raise ValueError()
    metric = kind == ALERT_KINDS[0]
    activity = kind == ALERT_KINDS[2]
    path = '/providers/' + item['kind'] + '/' + urllib.parse.quote(name, safe='')
    version = '2020-10-01' if activity else ('2018-03-01' if metric else '2023-12-01')
    props = get(path, version)['properties']
    interval = re.fullmatch(r'PT(?:(\d+)H)?(?:(\d+)M)?', props.get('evaluationFrequency') or '')
    minutes = (int(interval[1] or 0) * 60 + int(interval[2] or 0)) if interval else 0
    if props['enabled'] is False:
        state = 'Disabled'
    elif props['enabled'] is not True:
        raise ValueError()
    elif activity:
        state = 'Enabled'
    elif not metric:
        state = 'Unsupported' if minutes > 15 else 'ResourceHealth'
    else:
        result = get(path + '/status', '2018-03-01')
        if result.get('nextLink'):
            raise ValueError()
        states = {s['properties'].get('status') for s in result['value']}
        if 'Unhealthy' in states:
            state = 'Unhealthy'
        elif states == {'Healthy'}:
            state = 'Healthy'
        else:
            state = 'Unknown'
    return {'state': state, 'minutes': minutes or None}


def revisions(get, app):
    path='/providers/Microsoft.App/containerApps/'+app
    props=get(path,'2025-01-01')['properties']
    ingress=(props.get('configuration') or {}).get('ingress') or {}
    traffic=ingress.get('traffic') or []
    rows=get(path+'/revisions','2025-01-01')
    # An older first page can omit the current revision entirely.
    ready=props.get('latestReadyRevisionName') or ''
    if (rows.get('nextLink') and re.fullmatch(re.escape(app)+r'--[a-z0-9-]{1,80}',ready)
            and not any(r['name']==ready for r in rows['value'])):
        rows['value'].append(get(path+'/revisions/'+ready,'2025-01-01'))
    result=[]
    previous=[]
    for r in rows['value']:
        p=r['properties']
        if not p.get('active'):
            previous.append(dict(name=r['name'], created=p.get('createdTime')))
            continue
        weight=p.get('trafficWeight')
        if weight is None and traffic:
            weight=sum(a.get('weight',0) for a in traffic if a.get('revisionName')==r['name'] or
                       (a.get('latestRevision') and r['name']==props.get('latestReadyRevisionName')))
        image=p['template']['containers'][0]['image']
        digest=re.search(r'@sha256:([a-f0-9]{64})$',image)
        sha=re.search(r':([a-f0-9]{40})$',image)
        result.append(dict(name=r['name'], weight=weight, health=p.get('healthState'),
                           running=p.get('runningState'), created=p.get('createdTime'),
                           digest=digest[1] if digest else None, sha=sha[1] if sha else None))
    return dict(state=props.get('runningStatus'), latest=props.get('latestRevisionName'),
                ready=props.get('latestReadyRevisionName'), active=result, previous=sorted(previous,key=lambda x:x['created'] or '',reverse=True)[:4])


def executions(get, job):
    obj=get('/providers/Microsoft.App/jobs/'+job+'/executions','2025-01-01')
    history=sorted([dict(status=r['properties'].get('status'),start=r['properties'].get('startTime'),
                         end=r['properties'].get('endTime')) for r in obj['value']],
                   key=lambda r:r['start'] or '', reverse=True)
    return dict(name=job, recent=history[:5], success=next((r['end'] for r in history if r['status']=='Succeeded'),None))


def metrics(get, path, names, now, minutes, aggregation, **filters):
    end=now.astimezone(dt.timezone.utc).replace(second=0, microsecond=0)
    span='/'.join(t.strftime('%Y-%m-%dT%H:%M:%SZ') for t in [end-dt.timedelta(minutes=minutes),end])
    return get(path+'/providers/Microsoft.Insights/metrics','2023-10-01',timespan=span,
               interval='PT1M',metricnames=names,aggregation=aggregation,**filters)['value']


def load_series(get,path,names,base,now):
    # Preserve existing metrics if the resource rejects optional metrics.
    try:
        return metrics(get,path,names,now,1440,'Average')
    except urllib.error.HTTPError as exc:
        if exc.code!=400:
            raise
        exc.close()
        return metrics(get,path,base,now,1440,'Average')


def hourly_load(metric,end):
    first=end-dt.timedelta(days=1)
    samples={}
    for series in metric['timeseries']:
        for point in series['data']:
            value=point.get('average')
            if not isinstance(value,(int,float)) or not math.isfinite(value) or value<0:
                continue
            at=probes.timestamp(point['timeStamp']).replace(second=0,microsecond=0)
            if first<=at<end:
                samples.setdefault(at,[]).append(value)
    if not samples:
        return {},None
    # Keep the same minute boundaries as HTTP traffic and weight each minute once.
    values={at:mean(v) for at,v in samples.items()}
    hours=[[] for _ in range(24)]
    for at,value in values.items():
        hours[(at-first)//dt.timedelta(hours=1)].append(value)
    hourly=[
        dict(avg=round(mean(h),2),peak=round(max(h),2),minutes=len(h)) if h else None for h in hours]
    return values,hourly


def load_metrics(get, app, now):
    result={}
    end=now.astimezone(dt.timezone.utc).replace(second=0,microsecond=0)
    recent=end-dt.timedelta(minutes=15)
    base='CpuPercentage,ResponseTime'
    for metric in load_series(get,'/providers/Microsoft.App/containerApps/'+app,base+',MemoryPercentage',base,now):
        name=metric.get('name',{}).get('value')
        if name not in ('ResponseTime','CpuPercentage','MemoryPercentage') or metric.get('errorCode') not in (None,'Success'):
            continue
        values,hourly=hourly_load(metric,end)
        if hourly:
            result.setdefault('hourly',{})[name]=hourly
        current={at:v for at,v in values.items() if at>=recent}
        if current:
            result[name]=round(mean(current.values()),2)
            result['last']=max(result.get('last',''),max(current).strftime('%Y-%m-%dT%H:%M:%SZ'))
            if name=='ResponseTime':
                peak=max(current,key=lambda t:(current[t],t))
                result['responsePeak']=dict(ms=round(current[peak],2),at=peak.strftime('%Y-%m-%dT%H:%M:%SZ'),minutes=len(current))
    return result


def requests(get, app, now, successes=None, traffic=None):
    # Reuse the same metrics call. Only the last 15 minutes feed the live request card.
    data=metrics(get,'/providers/Microsoft.App/containerApps/'+app,'Requests',now,1440,'Total',
                 **{'$filter':"statusCodeCategory eq '*' and revisionName eq '*'",'top':1000})
    end=now.replace(second=0,microsecond=0)
    start=end-dt.timedelta(minutes=15)
    counts={}
    # A missing hour is distinct from an observed hour with no 5xx.
    hours = [None] * 24
    recent = [None] * 15
    first = end - dt.timedelta(days=1)
    series=data[0]['timeseries']
    if len(series)>=1000 or data[0].get('errorCode') not in (None,'Success'):
        raise ValueError('Incomplete metrics')
    for line in series:
        dims={x['name']['value'].lower():x['value'] for x in line.get('metadatavalues',[])}
        cat=dims.get('statuscodecategory')
        rev=dims.get('revisionname','')
        known=bool(re.fullmatch(re.escape(app)+r'--[a-z0-9-]{1,80}',rev))
        minutes=None
        if known and traffic is not None and cat in ('2xx','5xx'):
            minutes=traffic.setdefault('minutes',{}).setdefault(rev,{}).setdefault(cat,{})
        for point in line['data']:
            n=point.get('total')
            if n is None or not cat:
                continue
            at=probes.timestamp(point['timeStamp'])
            if first <= at < end:
                index = (at - first) // dt.timedelta(hours=1)
                if hours[index] is None:
                    hours[index] = {'requests': 0, 'errors': 0}
                hours[index]['requests'] += n
                if cat.startswith('5'):
                    hours[index]['errors'] += n
            if start<=at<end:
                counts[cat]=counts.get(cat,0)+n
                minute = (at - start) // dt.timedelta(minutes=1)
                recent[minute] = (recent[minute] or 0) + n
            if minutes is not None and at<end:
                minutes[at]=minutes.get(at,0)+n
            if n>0 and at<end:
                if known and cat=='2xx':
                    if successes is not None:
                        successes[rev]=max(at,successes.get(rev,at))
                    if traffic is not None:
                        traffic['ok'].setdefault(rev,set()).add(at)
                if traffic is not None and cat=='5xx':
                    traffic['errors'].add(at)
    if traffic is not None:
        traffic['hourly'] = hours
        traffic['perMinute'] = recent
    return counts


def dependency(get, item, now):
    kind=item['kind']
    name=item['name']
    if not re.fullmatch('[a-zA-Z0-9-]+',name):
        raise ValueError()
    path='/providers/'+kind+'/'+name
    if kind.lower()=='microsoft.dbforpostgresql/flexibleservers':
        end=now.astimezone(dt.timezone.utc).replace(second=0,microsecond=0)
        base='cpu_percent,storage_percent'
        names=base+',memory_percent,active_connections'
        result={'hourly':{}}
        for metric in load_series(get,path,names,base,now):
            key=metric.get('name',{}).get('value')
            if key not in names.split(',') or metric.get('errorCode') not in (None,'Success'):
                continue
            samples,hourly=hourly_load(metric,end)
            if not hourly:
                continue
            if key!='storage_percent':
                result['hourly'][key]=hourly
            latest=max(samples)
            if latest>=end-dt.timedelta(hours=1):
                result[key]=dict(at=latest.isoformat(),value=round(samples[latest],3))
        return result
    values=metrics(get,path,'Availability',now,60,'Average')
    result={}
    for metric in values:
        points=[p for t in metric['timeseries'] for p in t['data'] if p.get('average') is not None]
        if points:
            last=max(points,key=lambda x:x['timeStamp'])
            result[metric['name']['value']]={'at':last['timeStamp'],'value':round(last['average'],3)}
    return result


def availability_samples(get, insights, now, minutes):
    data=metrics(get,'/providers/Microsoft.Insights/components/'+urllib.parse.quote(insights,safe=''),
                 'availabilityResults/availabilityPercentage',now,minutes,'Average')
    end=now.astimezone(dt.timezone.utc).replace(second=0,microsecond=0)
    minute=dt.timedelta(minutes=1)
    samples={}
    if data[0].get('errorCode') not in (None, 'Success'):
        raise ValueError('Incomplete availability metrics')
    for series in data[0]['timeseries']:
        for point in series['data']:
            value=point.get('average')
            if not isinstance(value,(float,int)) or not 0<=value<=100:
                continue
            at=probes.timestamp(point['timeStamp']).replace(second=0,microsecond=0)
            if end-minutes*minute<=at<end:
                samples.setdefault(at,[]).append(value)
    return {at:mean(v) for at,v in samples.items()}


def month_start(now):
    return now.astimezone(dt.timezone(dt.timedelta(hours=9))).replace(
        day=1,hour=0,minute=0,second=0,microsecond=0)


def monthly_availability(get, insights, now):
    end=now.replace(second=0,microsecond=0)
    start=month_start(now)
    elapsed=(end-start)//dt.timedelta(minutes=1)
    values=availability_samples(get,insights,end,elapsed) if elapsed else {}
    return dict(minutes=len(values),percent=mean(values.values()) if values else None)


def uptime_history(get, insights, now, previous):
    """Keep completed JST months only. Cache successful reads by subscription."""
    history={}
    end=month_start(now)
    pending=[]
    for _ in range(12):
        start=month_start(end-dt.timedelta(days=1))
        key=start.strftime('%Y-%m')
        prior=previous.get(key,{})
        age=now.timestamp()-prior.get('checked',0)
        if age>=0 and (age<86400 or (prior.get('minutes') and prior.get('final'))):
            history[key]=prior
        else:
            pending.append((key,start,end,prior))
        end=start

    def fetch(entry):
        key,start,end,prior=entry
        result=dict(checked=now.timestamp())
        try:
            minutes=(end-start)//dt.timedelta(minutes=1)
            values=availability_samples(get,insights,end,minutes)
            if values and len(values)>=prior.get('minutes',0):
                result.update(percent=mean(values.values()),minutes=len(values),
                              final=now-end>=dt.timedelta(days=1))
            elif not values and not prior.get('minutes'):
                result.update(minutes=0)
            else:
                result.update({k:v for k,v in prior.items() if k!='checked'})
        except Exception:
            result.update({k:v for k,v in prior.items() if k!='checked'})
            result['failed']=True
        return key,result

    with futures.ThreadPoolExecutor(max_workers=3) as pool:
        history.update(pool.map(fetch,pending))
    return history


def availability(get, insights, now):
    end=now.astimezone(dt.timezone.utc).replace(second=0,microsecond=0)
    minute=dt.timedelta(minutes=1)
    values=availability_samples(get,insights,now,1440)
    if not values:
        return {}
    durations=[]
    start=None
    seen_ok=False
    for at in sorted(values):
        if values[at]<100:
            if start is None:
                start=at
        else:
            if start is not None and seen_ok:
                durations.append((at-start)//minute)
            seen_ok=True
            start=None
    result=dict(day=dict(percent=mean(values.values()),minutes=len(values),
                         recovered=len(durations),pending=start is not None,
                         mttr=sum(durations)/len(durations) if durations else None))
    hours=[[] for _ in range(24)]
    for at,value in values.items():
        hours[24+(at-end)//dt.timedelta(hours=1)].append(value)
    result['hours']=[dict(minutes=len(h),percent=mean(h)) if h else None for h in hours]
    latest=max(values)
    if latest>=end-60*minute:
        result.update(at=latest.isoformat(),percent=round(values[latest],2))
    return result


def gh(path, binary=False):
    p=common.run('gh','api','--hostname','github.com','repos/'+path,timeout=12)
    if p.returncode:
        raise ValueError()
    return p.stdout if binary else json.loads(p.stdout)


def record(repo, run, artifact):
    artifacts=gh(f"{repo}/actions/runs/{run['id']}/artifacts?name={artifact}")['artifacts']
    for a in artifacts:
        if a['expired'] or a['size_in_bytes']>5000000 or a['name']!=artifact:
            continue
        data=gh(f"{repo}/actions/artifacts/{int(a['id'])}/zip",True)
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if z.getinfo('deployment-record.json').file_size>65536:
                continue
            info=json.loads(z.read('deployment-record.json'))
        if info.get('sourceSha')==run['sha'] and info.get('repository')==repo:
            return {k:info.get(k) for k in ('revision','status','imageDigest','releaseTag','finishedAt')}
    return None


def pipeline(app):
    repo=app['repo']
    source=f"{repo}/actions/workflows/{app['workflow']}/runs" if app['workflow'] else f'{repo}/actions/runs'
    data=gh(source+'?per_page=6')
    runs=[dict(id=int(r['id']),sha=r['head_sha'],state=r.get('conclusion') or r['status'],
               at=r['updated_at']) for r in data['workflow_runs']]
    if runs:
        try:
            jobs=gh(f"{repo}/actions/runs/{runs[0]['id']}/jobs")['jobs']
            runs[0]['steps']=[dict(name=s['name'][:90],status=s.get('conclusion') or s['status'])
                              for j in jobs for s in j.get('steps',[]) if not s['name'].startswith(('Post ','Run '))][:24]
        except Exception:
            runs[0]['steps']=None
        if app['record']:
            for r in runs[:1]+[x for x in runs[1:] if x['state']=='success'][:1]:
                try:
                    r['record']=record(repo,r,app['record'])
                except Exception:
                    r['record']=None
    return dict(repo=repo, runs=runs)


error = common.state_of


def collect(env, now, previous=None):
    apps=env.apps
    results={}
    successes={app:{} for app in apps}
    # Minute sets only live for this collection. Never persist raw request series.
    traffic={app:{'ok':{},'errors':set()} for app in apps}
    with futures.ThreadPoolExecutor(max_workers=6) as pool:
        tasks={'release:'+name:pool.submit(pipeline,app) for name,app in apps.items() if app['repo']}
        if env.probe:
            tasks['probe']=pool.submit(probe,env.probe)
        try:
            get=common.resource_group(env)
            tasks.update(inventory=pool.submit(inventory,get),health=pool.submit(health,get))
            if env.job:
                tasks['job']=pool.submit(executions,get,env.job)
            if apps and env.workspace:
                tasks['probes']=pool.submit(probes.read,get,env,now)
            if env.insights:
                tasks['availability']=pool.submit(availability,get,env.insights,now)
                tasks['monthly']=pool.submit(monthly_availability,get,env.insights,now)
                tasks['uptime']=pool.submit(uptime_history,get,env.insights,now,previous or {})
            for app in apps:
                tasks['app:'+app]=pool.submit(revisions,get,app)
                tasks['load:'+app]=pool.submit(load_metrics,get,app,now)
                tasks['requests:'+app]=pool.submit(requests,get,app,now,successes[app],traffic[app])
        except Exception as exc:
            results['azure']={'error':error(exc)}
        if 'inventory' in tasks:
            try:
                for r in tasks['inventory'].result():
                    if r['kind'].lower() in ALERT_KINDS:
                        key = 'alert:' + (r['kind'] + '/' + r['name']).lower()
                        tasks[key] = pool.submit(alert_rule, get, r)
                    elif r['kind'].lower() in ('microsoft.storage/storageaccounts','microsoft.keyvault/vaults',
                                             'microsoft.dbforpostgresql/flexibleservers'):
                        tasks['dep:'+r['name']]=pool.submit(dependency,get,r,now)
            except Exception:
                pass
        retry_health = False
        for key,f in tasks.items():
            if key == 'probes':
                # Classify only after this cycle's revision checks, never from the previous cache.
                continue
            try:
                value = f.result()
                results[key]={'value':value,'at':now.isoformat(timespec='seconds')}
                if key.startswith('requests:'):
                    series = traffic[key.split(':', 1)[1]]
                    for field in ('hourly', 'perMinute'):
                        results[key][field] = series.get(field)
            except Exception as exc:
                results[key]={'error':error(exc)}
                if key == 'health':
                    retry_health = isinstance(exc, TimeoutError) or error(exc) == 'http409'
    if 'probes' in tasks:
        try:
            value = probes.classify(tasks['probes'].result(), apps, results, now, successes, traffic)
            results['probes'] = {'value': value, 'at': now.isoformat(timespec='seconds')}
        except Exception as exc:
            results['probes'] = {'error': error(exc)}
    # Registration can briefly return alternating 409s and valid data.
    # Retry only this read once, after the other requests have finished.
    if retry_health:
        try:
            results['health'] = {'value': health(get), 'at': now.isoformat(timespec='seconds')}
        except Exception as exc:
            results['health'] = {'error': error(exc)}
    return results


def merge(old, fresh, now):
    sections={}
    for key in set(old)|set(fresh):
        if key.startswith(('dep:', 'alert:')) and key not in fresh and 'value' in fresh.get('inventory',{}):
            continue
        part=fresh.get(key,{'error':'unavailable'})
        previous=old.get(key,{})
        if 'error' in part and 'value' in previous:
            part={**previous,**part}
        elif key=='inventory' and previous.get('value'):
            before={(r['kind'],r['name']):r for r in previous['value']}
            after={(r['kind'],r['name']):r for r in part['value']}
            changes=[{'name':k[1],'kind':k[0],'action':'追加' if k not in before else '一覧外' if k not in after else '変更',
                      'at':now.isoformat(timespec='seconds')} for k in sorted(set(before)|set(after)) if before.get(k)!=after.get(k)]
            part['changes']=(changes+previous.get('changes',[]))[:100]
            part['since']=previous.get('since',previous['at'])
        if key!='azure' or key in fresh:
            sections[key]=part
    return sections


def snapshot(workspace, data, scope, now):
    env=common.environment(data,scope)
    folder=workspace/'.bridge/cloud-costs'
    path=folder/f'operations-{scope}.json'
    with common.lease(folder/f'operations-{scope}.lock') as guard:
        if guard is None:
            return {'state':'busy'}
        prior=common.cached(path,env.fingerprint)
        saved=prior.get('time',0)
        # After a failed sign-in, the next check must try again instead of repeating the failure.
        if not 0<=now.timestamp()-saved<TTL or 'azure' in prior.get('sections',{}) or (env.insights and saved<month_start(now).timestamp()):
            old=prior.get('sections',{})
            previous=old.get('uptime',{}).get('value',{})
            sections=merge(old,collect(env,now,previous),now)
            prior=dict(time=now.timestamp(),pin=env.fingerprint,sections=sections)
            common.store_cache(path,prior)
        return dict(state='ready',scope=scope,apps=list(env.apps),sections=prior['sections'],time=prior['time'])
