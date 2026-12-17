"""Cloud operations pack: what counts as a problem in the health-check history."""
import datetime as dt
import json
import unittest

from cloud_costs_loader import collector

probes = collector().probes


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.app = 'demo'
        self.start = dt.datetime(2026, 12, 13, 16, 33, 54, tzinfo=dt.timezone.utc)
        self.now = self.start + dt.timedelta(hours=10)
        self.rev = dict(name='demo--cli-123-1', health='Healthy', weight=100, created=self.start.isoformat())
        self.current = dict(active=[self.rev], previous=[], state='Running', ready=self.rev['name'])
        self.sections = {'app:demo': {'value': self.current}}

    def event(self, seconds, **fields):
        return dict(dict(app=self.app, at=(self.start+dt.timedelta(seconds=seconds)).isoformat(),
                         rev='demo--cli', peer='private', probe='readiness', code='503',
                         reason='ProbeFailed'), **fields)

    def classify(self, *rows):
        return probes.classify(rows, [self.app], self.sections, self.now)['events']

    def test_rollout_short_names_mixed_probes_and_minimal_output(self):
        events = self.classify(self.event(68), self.event(58, probe='startup', code=''),
                               self.event(53, reason='ContainerStarted'))
        self.assertEqual([e['level'] for e in events], ['info', 'info'])
        self.assertEqual([e['code'] for e in events], ['503', None])
        self.assertEqual(events[0]['revision'], self.rev['name'])
        self.assertNotIn('private', json.dumps(events))
        for label in ['cli', self.rev['name']]:
            self.assertEqual(self.classify(self.event(300, rev=label))[0]['reason'], 'recovered')

    def test_cannot_confirm_recovery(self):
        self.assertEqual(self.classify(self.event(301))[0]['level'], 'watch')
        self.current['previous'] = [dict(self.rev, name='demo--cli-123-2')]
        self.assertIsNone(self.classify(self.event(50))[0]['revision'])
        self.sections['app:demo']['error'] = 'auth'
        self.assertEqual(self.classify(self.event(50, rev=self.rev['name']))[0]['level'], 'watch')

    def test_current_state_matters(self):
        for field, value in [('weight', 0), ('health', 'Unknown'), ('health', 'Unhealthy')]:
            self.current['active'] = [dict(self.rev, **{field:value})]
            level = 'action' if value == 'Unhealthy' else 'watch'
            self.assertEqual(self.classify(self.event(50))[0]['level'], level)

    def test_repeated_failure_overrides_rollout(self):
        events = self.classify(self.event(62), self.event(2), self.event(3, peer='other'), self.event(123))
        self.assertEqual([e['level'] for e in events], ['info','action','info','action'])

    def test_boundary_and_different_replicas(self):
        events = self.classify(self.event(295), self.event(310), self.event(311, peer='other'))
        self.assertEqual([e['level'] for e in events], ['watch', 'action', 'action'])

    def test_restarts_and_scale_out(self):
        starts = [self.event(t, reason='ContainerStarted', peer=p, code='') for t,p in
                  [(1,'first'),(2,'second'),(3,'first'),(4,''),(5,'')]]
        events = self.classify(*starts, self.event(10, reason='ContainerCrashed'))
        self.assertEqual([e['reason'] for e in events], ['restart','restart'])

    def test_window_scope_and_truncation(self):
        rows = [self.event(30, app='other'), self.event(-86400), self.event(36001),
                self.event(50, reason='coverage')]
        result = probes.classify(rows, ['demo'], self.sections, self.now)
        self.assertEqual(result['events'], [])
        self.assertEqual(list(result['covered']), ['demo'])
        records = [self.event(t, peer=str(t)) for t in range(301)]
        result = probes.classify(records, ['demo'], self.sections, self.now)
        self.assertTrue(result['truncated'])
        self.assertEqual(len(result['events']), 300)
        self.assertEqual(set(e['level'] for e in result['events']), {'watch'})

    def previous(self, *events, success=120, **sections):
        self.rev.update(created=self.event(500)['at'], name='demo--new')
        self.current['ready'] = self.rev['name']
        created = self.event(0, reason='RevisionCreation', rev='demo--cli-123')
        rows = [created,*events]
        evidence = {'demo':{'demo--cli-123':self.start+dt.timedelta(seconds=success)}}
        return probes.classify(rows, ['demo'], {**self.sections,**sections}, self.now, evidence)['events']

    def test_superseded_revision_requires_later_success(self):
        failure = self.event(25)
        self.assertEqual(self.previous(failure, success=0)[0]['level'], 'watch')
        item = self.previous(failure)[0]
        self.assertEqual((item['level'],item['reason'],item['revision']),
                         ('info','previousRecovered','demo--cli-123'))
        self.assertEqual(item['successAt'], self.event(120)['at'])
        self.assertEqual(self.previous(self.event(310), success=360)[0]['level'], 'watch')
        self.assertEqual(self.previous(failure, **{'requests:demo':{'error':'auth'}})[0]['level'], 'watch')

    def test_history_does_not_override_incidents(self):
        rows = self.previous(self.event(15), self.event(42), self.event(60,probe='startup'))
        self.assertEqual([e['level'] for e in rows], ['watch','action','action'])
        rows = self.previous(self.event(15), self.event(50, reason='ContainerRestarted'))
        self.assertEqual([e['level'] for e in rows], ['action','watch'])

    def test_other_revision_is_not_evidence(self):
        rows = self.previous(self.event(10,rev='demo--other'),
                             self.event(0,rev='demo--other',reason='RevisionCreation'))
        self.assertEqual(rows[0]['level'], 'watch')
        self.rev['health']='Unhealthy'
        self.assertEqual(self.previous(self.event(30))[0]['level'], 'watch')

    def rollout(self, *extra, skip=(), errors=(), old=False, missing=False, covered=True, outgoing=()):
        name = self.rev['name']
        # Reproduce the timing of two clusters and the intervening isolated checks.
        self.start = self.start.replace(second=58)
        self.rev.update(created=self.start.isoformat())
        if old:
            self.current['previous'] = [self.rev]
            self.current['active'] = [dict(self.rev, name='demo--new', created=self.event(2400)['at'])]
            self.current['ready'] = 'demo--new'
        rows = [self.event(t, rev=name, code='', timedOut='True')
                for t in (43,56,70,105,171,265,357,389)]
        rows += [self.event(t, rev=name, code='', timedOut=True, probe='liveness')
                 for t in (43,105,265)]
        if covered:
            rows.append(self.event(400, reason='coverage'))
        rows.extend(extra)
        def minute(i):
            return self.start.replace(second=0) + dt.timedelta(minutes=i)
        ok = {minute(i) for i in range(1,9) if i not in skip}
        by_revision = {name:ok}
        if outgoing:
            by_revision['demo--retired'] = {minute(i) for i in outgoing}
        latest = {key:max(times) for key,times in by_revision.items()}
        traffic = {'demo':dict(ok=by_revision, errors={minute(i) for i in errors})}
        self.sections['requests:demo'] = {'error':'auth'} if missing else {'value':{}}
        result = probes.classify(rows, ['demo'], self.sections, self.now, {'demo':latest}, traffic)
        self.assertNotIn('_timeout', json.dumps(result))
        return result['events']

    def test_two_rollout_clusters_use_same_revision_every_minute(self):
        for old in (False,True):
            self.setUp()
            events = self.rollout(old=old)
            warnings = [e for e in events if e['reason']=='rolloutTimeout']
            self.assertEqual(len(warnings), 6)
            self.assertTrue(all(e['level']=='watch' and e['probe']=='readiness' for e in warnings))
            self.assertEqual({e['successAt'] for e in warnings}, {self.event(422)['at']})
            self.assertFalse(any(e['level']=='action' for e in events))

    def test_cutover_accepts_only_first_partial_minute_on_outgoing_version(self):
        other = self.event(32, rev='demo--retired', peer='other', probe='liveness', code='', timedOut=True)
        events = self.rollout(other, skip=(1,), outgoing=(1,), old=True)
        self.assertEqual(sum(e['reason']=='rolloutTimeout' for e in events),6)
        self.assertEqual(events[-1]['revision'], 'demo--retired')
        self.assertEqual(events[-1]['level'], 'watch')
        for skip, outgoing in [((1,),()), ((1,2),(1,2)), ((8,),(8,))]:
            self.setUp()
            self.assertEqual(sum(e['level']=='action' for e in self.rollout(skip=skip,outgoing=outgoing)),6)

    def test_rollout_requires_complete_clean_evidence(self):
        for args in [dict(skip=(2,)), dict(skip=(8,)), dict(errors=(0,)), dict(errors=(8,)),
                     dict(covered=False), dict(missing=True)]:
            with self.subTest(args=args):
                self.assertEqual(sum(e['level']=='action' for e in self.rollout(**args)), 6)
        self.rev['health']='Unhealthy'
        self.assertTrue(all(e['level']=='action' for e in self.rollout()))

    def test_rollout_never_hides_other_signals(self):
        for row in [self.event(72, reason='ContainerRestarted'), self.event(88, timedOut=True),
                    self.event(65, code=''), self.event(65, code='', timedOut='False'), self.event(88, probe='liveness', timedOut=True, code=''),
                    self.event(100, rev='other'), self.event(430, rev=self.rev['name'], timedOut=True, code='')]:
            with self.subTest(row=row):
                events=self.rollout(row)
                self.assertFalse(any(e['reason']=='rolloutTimeout' for e in events))
                self.assertGreaterEqual(sum(e['level']=='action' for e in events),6)

    def isolated(self, *rows, traffic=None, error=False):
        self.sections['requests:demo'] = {'error':'failed'} if error else {'value':{}}
        coverage = self.event(35999, reason='coverage')
        return probes.classify([*rows,coverage], ['demo'], self.sections, self.now,
                               traffic={'demo':traffic})['events']

    def timeout(self, seconds, **changes):
        fields = dict(rev=self.rev['name'], probe='liveness', timedOut='True', code='')
        fields.update(changes)
        return self.event(seconds, **fields)

    def test_single_timeouts_include_only_measured_minutes_on_this_revision(self):
        at = (self.start + dt.timedelta(seconds=500)).replace(second=0,microsecond=0)
        times = [at + dt.timedelta(minutes=i) for i in range(-2,3)]
        points = {'2xx':dict(zip(times,[29,30,31,30,29])), '5xx':dict.fromkeys(times,3)}
        traffic = {'minutes':{self.rev['name']:points,'demo--other':{'5xx':dict.fromkeys(times,1)}}}
        row = self.timeout(500)
        event = self.isolated(row,traffic=traffic)[0]
        self.assertEqual((event['level'],event['reason']), ('watch','singleTimeout'))
        self.assertEqual((event['window2xx'],event['window5xx']), (149,15))
        self.assertNotIn('private',json.dumps(event))
        self.assertNotIn('_timeout',event)
        points['5xx'] = dict.fromkeys(times,0)
        self.assertEqual(self.isolated(row,traffic=traffic)[0]['window5xx'],0)
        del points['5xx'][times[-1]]
        self.assertNotIn('window5xx',self.isolated(row,traffic=traffic)[0])
        self.assertNotIn('window2xx',self.isolated(row,traffic=traffic,error=True)[0])

    def test_single_timeout_does_not_override_existing_priorities(self):
        for changes in [dict(code='503'),dict(timedOut='False'),dict(rev='missing'),dict(probe='unknown')]:
            self.assertEqual(self.isolated(self.timeout(500,**changes))[0]['reason'],'single')
        for probe in ('readiness','startup','liveness'):
            self.assertEqual(self.isolated(self.timeout(500,probe=probe,timedOut=True))[0]['reason'],'singleTimeout')
        self.assertEqual(self.isolated(self.timeout(30))[0]['reason'],'recovered')
        self.assertEqual(self.isolated(self.timeout(35950))[0]['reason'],'single')
        self.assertEqual(self.isolated(self.timeout(-50350))[0]['reason'],'single')
        self.assertNotIn('singleTimeout',{e['reason'] for e in self.isolated(*[
            self.timeout(500+i*70) for i in range(301)])})
        self.rev['health']='Unhealthy'
        self.assertEqual(self.isolated(self.timeout(500))[0]['level'],'action')

    def test_single_timeout_requires_separation_on_both_sides(self):
        row = self.timeout(500)
        for offset in (-60,60):
            repeated = self.isolated(row, self.timeout(500+offset))
            self.assertEqual([e['level'] for e in repeated], ['action','action'])
            for fields in (dict(reason='ContainerRestarted'),dict(probe='readiness'),dict(rev='missing')):
                events = self.isolated(row,self.timeout(500+offset,**fields))
                self.assertNotIn('singleTimeout',{e['reason'] for e in events})
        self.assertEqual([e['reason'] for e in self.isolated(row,self.timeout(561))], ['singleTimeout']*2)


if __name__ == '__main__':
    unittest.main()
