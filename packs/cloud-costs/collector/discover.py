"""List what an environment could watch, so the AI can propose settings. Names only; nothing is saved."""
from . import common

KINDS = {'microsoft.app/containerapps': 'apps', 'microsoft.app/jobs': 'jobs', 'microsoft.insights/components': 'insights',
         'microsoft.operationalinsights/workspaces': 'workspaces'}


def subscriptions():
    rows = common.az('account', 'list', '--query', "[?state=='Enabled'].{id:id,name:name,default:isDefault}")
    return {'subscriptions': rows}


def groups(subscription):
    """Resource groups with the parts the screens know. One call per subscription."""
    sub = str(common.uuid.UUID(subscription))
    url = f'{common.ARM}/subscriptions/{sub}/resources?api-version=2021-04-01'
    key, found = common.token(sub), {}
    for _ in range(20):
        page = common.send(url, key, timeout=30)
        for item in page['value']:
            group = item['id'].split('/')[4].lower()
            entry = found.setdefault(group, {'apps': [], 'jobs': [], 'insights': [], 'workspaces': [], 'resources': []})
            kind = KINDS.get(item['type'].lower())
            if kind:
                entry[kind].append(item['name'])
            entry['resources'].append(f"{group}/{item['type']}/{item['name']}")
        url = page.get('nextLink')
        if not url:
            return {'subscription': sub, 'groups': found}
        if not url.startswith(common.ARM + '/'):
            break
    raise common.SyncError('page')
