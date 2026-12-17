"""Cloud operations pack: settings, amounts, caches and what may leave the collector. No cloud is contacted."""
import datetime as dt
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import urllib.error
import zipfile

from cloud_costs_loader import PACK, collector

sys.path.insert(0, str(PACK.parents[1] / 'tools'))
import packs

tool = collector()
common, costs, ops, errors = tool.common, tool.costs, tool.operations, tool.errors
SUB, OTHER = '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'
END = dt.date(2026, 12, 12)
NOW = dt.datetime(2026, 12, 13, 10, tzinfo=costs.JST)
DATA = {'v': 1, 'azure': {'subscription': SUB}, 'months': {}, 'envs': [
    {'id': 'prod', 'label': 'Production', 'rg': 'Shop-Prod', 'apps': [{'name': 'shop-api', 'repo': 'example/shop', 'workflow': 'deploy.yml'}],
     'job': 'shop-backup', 'workspace': 'shop-logs', 'insights': 'shop-insights', 'http_logs': True, 'sample_logs': True},
    {'id': 'dev', 'label': 'Dev', 'rg': 'shop-dev', 'apps': [{'name': 'shop-api-dev'}]},
    {'id': 'shared', 'kind': 'shared', 'label': 'Shared', 'rgs': ['shop-common']}]}
ROW = {'UsageDate': 20261212, 'ResourceGroupName': 'Shop-Prod', 'ServiceName': 'Azure Monitor', 'Currency': 'JPY', 'PreTaxCost': 5.25}


def http(code):
    return urllib.error.HTTPError('https://example.invalid', code, 'x', {}, io.BytesIO())


class Base(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)
        # Nothing in these tests may start a command or open a connection.
        for name in ('run', 'send'):
            guard = patch.object(common, name, side_effect=AssertionError('outside call'))
            guard.start()
            self.addCleanup(guard.stop)


class Settings(Base):
    def test_unusable_values_are_dropped(self):
        env = common.Env({'id': 'prod', 'rg': "x' or 1", 'apps': [{'name': "a');drop"}, {'name': 'ok', 'repo': '../x', 'workflow': 'a/b.yml'}, 'text'],
                          'workspace': '../other', 'insights': 'a/b', 'probe_url': 'http://example.com'}, SUB)
        self.assertEqual((env.group, list(env.apps), env.workspace, env.insights, env.probe), ('', ['ok'], '', '', ''))
        self.assertEqual(env.apps['ok'], {'repo': '', 'workflow': '', 'record': ''})
        self.assertFalse(env.ready)

    def test_health_url_must_be_public_https(self):
        self.assertEqual(common.public_url('https://shop.example.com/healthz'), 'https://shop.example.com/healthz')
        for bad in ('https://127.0.0.1/', 'https://169.254.169.254/x', 'https://[::1]/', 'https://localhost/', 'https://nas.local/',
                    'https://user:pw@example.com/', 'https://example.com:8443/', 'file:///etc/passwd', None, 5):
            self.assertEqual(common.public_url(bad), '', bad)

    def test_environments_and_unknown_scope(self):
        envs = common.environments(DATA)
        self.assertEqual([(e.id, e.ready, e.groups) for e in envs.values()],
                         [('prod', True, ('shop-prod',)), ('dev', True, ('shop-dev',)), ('shared', False, ('shop-common',))])
        for scope in ('../prod', 'shared', 'none', None):
            with self.assertRaisesRegex(common.SyncError, 'setup'):
                common.environment(DATA, scope)
        self.assertEqual(common.environments({'envs': 'x'}), {})
        self.assertEqual(costs.check(self.ws, {}, NOW), {'state': 'setup'})
        self.assertFalse((self.ws / '.bridge').exists())

    def test_states_never_carry_details(self):
        for exc, state in [(http(429), 'throttle'), (http(403), 'auth'), (http(409), 'http409'), (ValueError('PRIVATE'), 'failed')]:
            self.assertEqual(common.state_of(exc), state)

    def test_fraction_digits(self):
        want = dt.datetime(2026, 12, 13, 1, 2, 3, 120000, tzinfo=dt.timezone.utc)
        for text in ('2026-12-13T01:02:03.12Z', '2026-12-13T01:02:03.1200000Z', '2026-12-13T10:02:03.120000+09:00'):
            self.assertEqual(common.timestamp(text), want)


class Costs(Base):
    def test_schedule(self):
        self.assertEqual(costs.due(NOW, {}), END)
        self.assertEqual(costs.due(NOW.replace(hour=9), {}), END - dt.timedelta(days=1))
        self.assertIsNone(costs.due(NOW, {'2026-12': {'through': '2026-12-12'}}))
        self.assertEqual(costs.due(NOW, {'2026-12': {'through': '2026-12-12'}, '2026-11': {'through': '2026-11-28'}}), dt.date(2026, 11, 30))

    def test_totals_by_environment(self):
        envs = common.environments(DATA)
        rows = [ROW, ROW, {**ROW, 'ResourceGroupName': 'unrelated', 'PreTaxCost': 1}, {**ROW, 'ResourceGroupName': 'shop-common', 'PreTaxCost': 2}]
        data = costs.aggregate({SUB: rows}, END, envs)
        self.assertEqual(data['daily'][-1], {'date': '2026-12-12', 'prod': 10.5, 'dev': 0, 'shared': 3})
        self.assertEqual(data['services'][0], {'env': 'prod', 'service': 'Monitor', 'yen': 10.5})
        self.assertEqual(costs.aggregate({SUB: rows}, END, envs, keep_other=False)['daily'][-1]['shared'], 2)

    def test_same_group_name_in_two_subscriptions(self):
        data = {**DATA, 'envs': [{'id': 'a', 'rg': 'web'}, {'id': 'b', 'rg': 'web', 'subscription': OTHER}]}
        row = {**ROW, 'ResourceGroupName': 'web'}
        got = costs.aggregate({SUB: [row], OTHER: [{**row, 'PreTaxCost': 1}]}, END, common.environments(data))
        self.assertEqual(got['daily'][-1], {'date': '2026-12-12', 'a': 5.25, 'b': 1, 'shared': 0})

    def test_unsafe_data(self):
        envs = common.environments(DATA)
        for bad in ([], [{**ROW, 'Currency': 'USD'}], [{**ROW, 'UsageDate': 20261213}], [{**ROW, 'UsageDate': 20261211}], [{**ROW, 'PreTaxCost': 'NaN'}]):
            with self.assertRaises(common.SyncError):
                costs.aggregate({SUB: bad}, END, envs)
        data = {**DATA, 'months': {'2026-12': {'daily': [{'date': '2026-12-11', 'prod': 1}]}}}
        with patch.object(costs, 'query', return_value=[ROW]):
            self.assertEqual(costs.check(self.ws, data, NOW)['state'], 'dates')

    def test_cooldown_is_short_after_a_sign_in_problem(self):
        clock = patch.object(costs.time, 'time', return_value=1000.0)
        with clock as now, patch.object(costs, 'query', side_effect=common.SyncError('auth')) as query:
            self.assertEqual([costs.check(self.ws, DATA, NOW)['state'] for _ in range(2)], ['auth', 'auth'])
            self.assertEqual(query.call_count, 1)
            now.return_value += 61
            query.side_effect = common.SyncError('throttle')
            self.assertEqual(costs.check(self.ws, DATA, NOW)['state'], 'throttle')
            now.return_value += 61
            self.assertEqual(costs.check(self.ws, DATA, NOW)['state'], 'throttle')
            self.assertEqual(query.call_count, 2)
            now.return_value += 600
            query.side_effect = common.SyncError('currency')
            self.assertEqual(costs.check(self.ws, DATA, NOW)['state'], 'currency')
            now.return_value += 3000
            self.assertEqual(costs.check(self.ws, DATA, NOW)['state'], 'currency')
            self.assertEqual(query.call_count, 3)

    def test_daily_read_waits_out_a_rate_limit(self):
        page = {'properties': {'columns': [{'name': 'Currency'}], 'rows': [['JPY']]}}
        with patch.object(common, 'token', return_value='t'), patch.object(costs.time, 'sleep') as sleep, \
                patch.object(common, 'send', side_effect=[http(429), page, http(429), http(403)]) as send:
            self.assertEqual(costs.query(SUB, END, END, tries=2), [{'Currency': 'JPY'}])
            sleep.assert_called_once_with(costs.THROTTLE_WAIT)
            with self.assertRaisesRegex(common.SyncError, 'throttle'):
                costs.query(SUB, END, END)
            with self.assertRaisesRegex(common.SyncError, 'auth'):
                costs.query(SUB, END, END, tries=2)
            self.assertEqual((send.call_count, sleep.call_count), (4, 1))

    def test_busy_while_another_window_reads(self):
        with common.lease(self.ws / '.bridge/cloud-costs/sync.lock') as held:
            self.assertIsNotNone(held)
            self.assertEqual(costs.check(self.ws, DATA, NOW), {'state': 'busy'})

    def test_next_page_must_stay_on_azure(self):
        page = {'properties': {'columns': [], 'rows': [], 'nextLink': 'https://example.invalid/'}}
        with patch.object(common, 'token', return_value='t'), patch.object(common, 'send', return_value=page) as send:
            with self.assertRaisesRegex(common.SyncError, 'page'):
                costs.query(SUB, END, END)
            self.assertEqual(send.call_count, 1)

    def resource(self, amount, rid='Microsoft.App/containerApps/Example', group='SHOP-prod', sub=SUB, day=20261212):
        return dict(Currency='JPY', UsageDate=day, PreTaxCost=amount, ResourceId=f'/subscriptions/{sub}/resourceGroups/{group}/providers/{rid}')

    def test_resource_rollup(self):
        env = common.environments(DATA)['prod']
        data = costs.resource_amounts([self.resource(1.4), self.resource(-.4), self.resource(7, 'Store/accounts/a/buckets/b'),
                                       self.resource(2, day=20261210), dict(self.resource(2), ResourceId='')], env, END)
        key = 'shop-prod/microsoft.app/containerapps/example'
        self.assertEqual(data['amounts'], {key: 3, 'shop-prod/store/accounts/buckets/a/b': 7})
        self.assertEqual(data['daily'][key], [None] * 9 + [2, None, 1])
        self.assertEqual(data['unknown'], 2)
        for row in (self.resource(1, group='shop-dev'), self.resource(1, sub=OTHER)):
            with self.assertRaisesRegex(common.SyncError, 'account'):
                costs.resource_amounts([row], env, END)

    def test_resource_cache(self):
        with patch.object(costs, 'query', return_value=[self.resource(5)]) as query:
            for scope, month, state in [('../x', '2026-12', 'setup'), ('prod', '2026-1', 'invalid'), ('prod', '2027-01', 'pending'),
                                        ('prod', '2026-12', 'ready'), ('prod', '2026-12', 'ready')]:
                self.assertEqual(costs.resources(self.ws, DATA, scope, month, NOW)['state'], state)
            self.assertEqual(query.call_count, 1)
            self.assertEqual(list(costs.resources(self.ws, DATA, 'prod', '2026-12', NOW, annual=True)['months']), ['2026-12'])
            self.assertEqual(query.call_args.args[1], dt.date(2026, 1, 1))


class Operations(Base):
    env = common.environments(DATA)['prod']

    def metric(self, name, *points):
        return {'name': {'value': name}, 'timeseries': [{'data': [
            {'timeStamp': (NOW - dt.timedelta(minutes=age)).isoformat(), 'average': value} for age, value in points]}]}

    def test_cache_keeps_the_last_value_and_belongs_to_the_settings(self):
        with patch.object(ops, 'collect', return_value={'job': {'value': {'recent': []}, 'at': 'then'}}) as collect:
            for _ in range(2):
                self.assertEqual(ops.snapshot(self.ws, DATA, 'prod', NOW)['apps'], ['shop-api'])
            self.assertEqual(collect.call_count, 1)
            collect.return_value = {'job': {'error': 'auth'}}
            later = ops.snapshot(self.ws, DATA, 'prod', NOW + dt.timedelta(seconds=301))
            self.assertEqual(later['sections']['job'], {'error': 'auth', 'at': 'then', 'value': {'recent': []}})
            moved = json.loads(json.dumps(DATA))
            moved['envs'][0]['rg'] = 'other-group'
            fresh = ops.snapshot(self.ws, moved, 'prod', NOW + dt.timedelta(seconds=302))
            self.assertNotIn('value', fresh['sections']['job'])

    def test_retries_right_after_signing_in(self):
        with patch.object(ops, 'collect', return_value={'azure': {'error': 'auth'}}) as collect:
            self.assertEqual(ops.snapshot(self.ws, DATA, 'dev', NOW)['sections']['azure']['error'], 'auth')
            collect.return_value = {'inventory': {'value': [], 'at': 'now'}}
            self.assertNotIn('azure', ops.snapshot(self.ws, DATA, 'dev', NOW + dt.timedelta(seconds=5))['sections'])

    def test_signed_out_collection(self):
        with patch.object(common, 'token', side_effect=common.SyncError('auth')), patch.object(ops, 'pipeline', return_value={'runs': []}):
            result = ops.collect(self.env, NOW)
        self.assertEqual(result['azure'], {'error': 'auth'})
        self.assertEqual(result['release:shop-api']['value'], {'runs': []})

    def test_only_this_resource_group_is_read(self):
        seen = []
        def send(url, key=None, body=None, **_):
            seen.append(url)
            raise http(404)
        with patch.object(common, 'token', return_value='t'), patch.object(common, 'send', side_effect=send), \
                patch.object(ops, 'pipeline', return_value={}):
            result = ops.collect(self.env, NOW)
        root = f'{common.ARM}/subscriptions/{SUB}/resourceGroups/shop-prod/'
        self.assertTrue(seen and all(u.startswith(root) for u in seen))
        self.assertEqual(result['inventory'], {'error': 'http404'})

    def test_health_is_retried_once(self):
        for replies, want in [([http(409), {'a': 'Available'}], {'a': 'Available'}), ([http(409), http(409)], None)]:
            with patch.object(common, 'resource_group'), patch.object(ops, 'inventory', return_value=[]), \
                    patch.object(ops, 'health', side_effect=replies) as health:
                got = ops.collect(common.environments({**DATA, 'envs': [{'id': 'x', 'rg': 'x'}]})['x'], NOW)['health']
                self.assertEqual(got.get('value'), want)
                self.assertEqual(health.call_count, 2)

    def test_inventory_changes(self):
        old = {'inventory': {'at': 'old', 'value': [{'kind': 'DB', 'name': 'a'}, {'kind': 'API', 'name': 'b'}]}}
        new = {'inventory': {'at': 'new', 'value': [{'kind': 'API', 'name': 'b', 'changed': 'x'}, {'kind': 'job', 'name': 'c'}]}}
        got = ops.merge(old, new, NOW)['inventory']
        self.assertEqual({c['action'] for c in got['changes']}, {'一覧外', '変更', '追加'})
        self.assertEqual(got['since'], 'old')

    def test_revision_keeps_only_approved_fields(self):
        def get(path, *_, **__):
            if path.endswith('revisions'):
                return {'value': [{'name': 'r', 'properties': {'active': True, 'healthState': 'Healthy', 'template': {
                    'containers': [{'image': 'reg/x@sha256:' + 'a' * 64, 'env': ['PRIVATE']}]}}}]}
            return {'properties': {'latestReadyRevisionName': 'r', 'configuration': {
                'ingress': {'traffic': [{'latestRevision': True, 'weight': 100}]}, 'secrets': ['PRIVATE']}}}
        got = ops.revisions(get, 'app')
        self.assertNotIn('PRIVATE', str(got))
        self.assertEqual((got['active'][0]['weight'], got['active'][0]['digest']), (100, 'a' * 64))

    def test_load_keeps_gaps(self):
        with patch.object(ops, 'metrics', return_value=[self.metric('ResponseTime', (1440, 6000), (60, 50), (1, 30), (0, 999)),
                                                        self.metric('CpuPercentage', (120, 0), (119, None), (119, 4))]):
            got = ops.load_metrics(None, 'app', NOW)
        self.assertEqual(got['hourly']['ResponseTime'][0]['avg'], 6000)
        self.assertIsNone(got['hourly']['ResponseTime'][1])
        self.assertEqual(got['hourly']['CpuPercentage'][22], {'avg': 2, 'peak': 4, 'minutes': 2})
        self.assertEqual(got['ResponseTime'], 30)
        self.assertNotIn('CpuPercentage', got)

    def test_requests_split_live_and_daily_counts(self):
        def series(code, *points):
            return {'metadatavalues': [{'name': {'value': 'statusCodeCategory'}, 'value': code}], 'data': [
                {'timeStamp': (NOW - dt.timedelta(minutes=m)).isoformat(), 'total': n} for m, n in points]}
        traffic = {'ok': {}, 'errors': set()}
        with patch.object(ops, 'metrics', return_value=[{'timeseries': [series('5xx', (1441, 80), (1440, 2), (60, 3), (0, 50)), series('2xx', (1440, 10), (1, 1))]}]):
            self.assertEqual(ops.requests(None, 'app', NOW, traffic=traffic), {'2xx': 1})
        self.assertEqual(traffic['hourly'][0], {'requests': 12, 'errors': 2})
        self.assertIsNone(traffic['hourly'][1])
        self.assertEqual(traffic['hourly'][-1], {'requests': 4, 'errors': 3})

    def test_availability(self):
        points = self.metric('a', (0, 100), (1, 0), (10, 100), (12, 0), (15, 0), (20, 100), (25, 0), (30, 100), (40, 0), (1441, 0))
        with patch.object(ops, 'metrics', return_value=[points]):
            got = ops.availability(None, 'insights', NOW)
        self.assertEqual(got['day'], {'percent': 37.5, 'minutes': 8, 'recovered': 2, 'pending': True, 'mttr': 5})
        with patch.object(ops, 'metrics', return_value=[{'timeseries': []}]):
            self.assertEqual(ops.availability(None, 'insights', NOW), {})

    def test_uptime_keeps_finished_months(self):
        with patch.object(ops, 'availability_samples', return_value={1: 100, 2: 99.8}) as samples:
            first = ops.uptime_history(None, 'insights', NOW, {})
            self.assertEqual((len(first), sorted(first)[0], first['2026-01']['percent']), (12, '2025-12', 99.9))
            self.assertEqual(ops.uptime_history(None, 'insights', NOW, first), first)
            self.assertEqual(samples.call_count, 12)

    def test_deployment_record_must_match_the_run(self):
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, 'w') as z:
            z.writestr('deployment-record.json', json.dumps({'sourceSha': 'a', 'repository': 'r', 'revision': 'rev', 'secret': 'PRIVATE'}))
        meta = {'artifacts': [{'expired': False, 'id': 42, 'size_in_bytes': 200, 'name': 'record'}]}
        with patch.object(ops, 'gh', side_effect=[meta, raw.getvalue()] * 2):
            self.assertIsNone(ops.record('r', {'id': 1, 'sha': 'b'}, 'record'))
            got = ops.record('r', {'id': 1, 'sha': 'a'}, 'record')
        self.assertEqual(got['revision'], 'rev')
        self.assertNotIn('PRIVATE', str(got))

    def test_alert_states(self):
        rule = {'kind': 'Microsoft.Insights/metricAlerts', 'name': 'errors'}
        for states, want in [(['Healthy'], 'Healthy'), (['Healthy', 'Unhealthy'], 'Unhealthy'), ([], 'Unknown')]:
            get = Mock(side_effect=[{'properties': {'enabled': True, 'evaluationFrequency': 'PT1M', 'actions': ['PRIVATE']}},
                                    {'value': [{'properties': {'status': s}} for s in states]}])
            self.assertEqual(ops.alert_rule(get, rule), {'state': want, 'minutes': 1})
        with self.assertRaises(ValueError):
            ops.alert_rule(Mock(), {**rule, 'name': '../x'})


class Errors(Base):
    env = common.environments(DATA)['prod']
    start = NOW - dt.timedelta(days=1)
    at = '2026-12-13T00:30:00.1234567Z'

    def test_counts_tell_zero_from_missing(self):
        def line(code, n):
            return {'metadatavalues': [{'name': {'value': 'statuscode'}, 'value': code}, {'name': {'value': 'revisionname'}, 'value': 'shop-api--r1'}],
                    'data': [{'timeStamp': self.at, 'total': n}]}
        for series, want in [([line('200', 90), line('503', 2), line('500', 1)], (93, 3)), ([line('200', 1)], (1, 0)), ([], (None, None))]:
            got = errors.counts(Mock(return_value={'value': [{'timeseries': series}]}), 'shop-api', self.start, NOW)
            self.assertEqual((got['total'], got['errors']), want)

    def test_log_rows_are_reduced_to_fixed_labels(self):
        row = {'at': self.at, 'app': 'shop-api', 'status': '503', 'duration': '73', 'operation': 'order', 'handler': 'Orders.create',
               'reason': 'PRIVATE', 'site': '/PRIVATE', 'Log': 'PRIVATE'}
        with patch.object(common, 'analytics', return_value=[row, {**row, 'app': 'PRIVATE'}]) as query:
            got = errors.samples(None, self.env, self.start, NOW)
        self.assertEqual([(s['handler'], s['reason']) for s in got], [('Orders.create', 'unknown')])
        self.assertNotIn('PRIVATE', json.dumps(got))
        self.assertIn("in ('shop-api')", query.call_args.args[2])

    def test_front_door_log(self):
        row = {'at': self.at, 'n': 2, 'reasonGroup': 'unhealthy', 'code': 503, 'app': 'shop-api', 'revision': 'PRIVATE', 'maxMs': 364, 'Path': 'PRIVATE'}
        cover = {'reasonGroup': 'coverage', 'n': 60, 'failures': 2, 'firstAt': self.at, 'at': self.at}
        with patch.object(common, 'analytics', return_value=[cover, row]):
            got = errors.ingress(None, self.env, self.start, NOW)
        self.assertEqual((got['failures'], got['events'][0]['kind'], got['events'][0]['maxMs']), (2, 'unhealthy', 364))
        self.assertNotIn('PRIVATE', json.dumps(got))

    def test_one_failing_source_does_not_hide_the_others(self):
        empty = Mock(return_value={'value': [{'timeseries': []}]})
        with patch.object(common, 'resource_group', return_value=empty) as group, patch.object(common, 'analytics', side_effect=ValueError('PRIVATE')):
            got = errors.snapshot(self.ws, DATA, 'prod', NOW)
            self.assertEqual(got, errors.snapshot(self.ws, DATA, 'prod', NOW))
            self.assertEqual(group.call_count, 1)
        self.assertIsNone(got['apps']['shop-api']['errors'])
        self.assertEqual((got['ingress'], got['logError']), ({'state': 'error', 'error': 'failed'}, 'failed'))
        self.assertNotIn('PRIVATE', json.dumps(got))
        with patch.object(common, 'resource_group', side_effect=common.SyncError('auth')):
            self.assertEqual(errors.snapshot(self.ws, DATA, 'dev', NOW), {'state': 'auth'})

    def test_logs_are_read_only_where_queries_are_included(self):
        for plan, days in [('Basic', 30), ('Auxiliary', 30), ('Analytics', 1), (None, 30)]:
            get = Mock(return_value={'properties': {'plan': plan, 'retentionInDays': days}})
            with self.assertRaisesRegex(common.SyncError, 'excluded'):
                tool.probes.read(get, self.env, NOW)


class Pack(Base):
    def test_listed_and_the_workspace_copy_wins(self):
        (self.ws / 'data').mkdir()
        pack = packs.packs_by_id(self.ws)['cloud-costs']
        self.assertTrue(pack['official'])
        self.assertIsNone(pack['error'])
        own = self.ws / 'packs/cloud-costs'
        own.mkdir(parents=True)
        (own / 'pack.yaml').write_text('id: cloud-costs\nname: Mine\nversion: 9.0.0\n', encoding='utf-8')
        self.assertEqual(packs.packs_by_id(self.ws)['cloud-costs']['name'], 'Mine')


if __name__ == '__main__':
    unittest.main()
