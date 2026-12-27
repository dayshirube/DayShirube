const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const source = name => readFileSync(join(__dirname, '../app/js/features', name + '.js'), 'utf8');
const chat = source('chat');
function section(start, end) {
  const from = chat.indexOf('async function ' + start + '(');
  const to = chat.indexOf('async function ' + end + '(', from);
  assert.ok(from >= 0 && to > from);
  return chat.slice(from, to);
}

function fixture(overrides = {}) {
  const pane = { cur: 'thread', msgs: [], mode: 'safe', next: { sid: 'thread', agent: 'codex' } };
  const CH = { panes: [pane], ap: 0, cur: 'thread', list: [{ id: 'thread', agent: 'claude' }], runs: {}, restored: true, drafts: {} };
  const context = vm.createContext({
    CH, CHAT_IMGS: {}, CHAT_FILES: {}, VOICE: { on: false }, SERVED: true,
    location: { hostname: 'localhost' }, window: {}, setTimeout, clearTimeout,
    document: { addEventListener() {} }, route: () => 'chat', chatVisible: () => true, chatTa: () => null,
    chatNavBadge() {}, render() {}, chatScroll() {}, chatSavePanes() {}, lastSet() {},
    paneOfMsgs: msgs => CH.panes.findIndex(p => p.msgs === msgs),
    chatSess: id => CH.list.find(x => x.id === id),
    // No mounted chat view, pending history fetch or active dictation.
    $: () => ({ dataset: {} }), chatSideDeferPaint: () => false,
    chatHistoryLoading: () => false, dictationFinish() {}, whisperOn: () => false,
    chatRedactKeys: text => text, secretScan: () => [], secretMaybe: () => [],
    aiAutoSwitch: { guard: () => null, reset() {}, start() {} },
    claudePaygSend: send => send(), claudeBilling: {},
    ...overrides,
  });
  vm.runInContext(source('chat-handoff'), context);
  return { CH, pane, context, run: code => vm.runInContext(code, context) };
}

test('a response to an older list request does not undo the Codex handoff', async () => {
  let resolve;
  const { CH, pane, context, run } = fixture({ apiGet: () => new Promise(r => { resolve = r; }) });
  vm.runInContext(section('loadChat', 'chatOpen'), context);
  const refresh = run('loadChat(true)');
  run('chatSetActive({ sid: "thread", msgs: CH.panes[0].msgs }, { agent: "codex", native: "codex-id" })');
  resolve({ sessions: [{ id: 'thread', agent: 'claude', active_session: 'claude-id' }] });
  await refresh;
  assert.deepEqual(CH.list[0], { id: 'thread', agent: 'codex', active_session: 'codex-id' });
  assert.equal(pane.next, null);
  assert.equal(run('chatNextAgent()'), null);
});

test('overlapping list refreshes attach one stream to a newly discovered child', async () => {
  const histories = [], streams = [];
  const running = [{ session: 'child', job: 'child-job', agent: 'codex', continuation_history: 1 }];
  const { context, run } = fixture({
    apiGet: url => url === '/api/chat' ? Promise.resolve({ sessions: [], running })
      : new Promise(resolve => histories.push(resolve)),
    URLSearchParams, chatPoll: job => streams.push(job.job),
  });
  vm.runInContext(section('loadChat', 'chatOpen'), context);
  const first = run('loadChat(true)');
  await new Promise(resolve => setImmediate(resolve));
  const second = run('loadChat(true)');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(histories.length, 2);
  histories.forEach(resolve => resolve({ history: [] }));
  await Promise.all([first, second]);
  assert.deepEqual(streams, ['child-job']);
});

test('a rejected send returns the text, image and file to the original draft', async () => {
  let sent;
  const { CH, pane, context, run } = fixture({
    chatTa: () => ({ value: '続き' }), chatLocked: () => false, curRun: () => null,
    attachBusy: () => false, attachNote: () => '\n添付ファイルへの参照', chatTypeOn: () => false,
    chatAgentId: () => 'codex', chatAgent: () => ({ models: [] }), clIsClaude: () => false, chatStash() {}, loadChat() {},
    CHAT_EFFORT_LABEL: {},
    chatModelOptions: agent => agent.models, chatMode: (_agent, selected) => selected,
    api: async (_path, body) => {
      sent = body;
      pane.draft = '送信中に書いたメモ';
      throw new Error('rejected');
    },
  });
  const image = { url: 'preview', media_type: 'image/png', data: 'fixture' };
  const file = { name: 'sample.pdf' };
  pane.imgs = [image];
  pane.files = [file];
  vm.runInContext(readFileSync(join(__dirname, '../app/js/core/chat-options.js'), 'utf8'), context);
  vm.runInContext(section('chatSend', 'chatPoll'), context);
  await run('chatSend()');
  assert.equal(sent.handoff_from, CH.cur);
  assert.equal(pane.draft, '続き\n\n送信中に書いたメモ');
  assert.equal(pane.imgs[0], image);
  assert.equal(pane.files[0], file);
  assert.deepEqual(pane.msgs.map(x => x.role), ['error']);
});
