// Run via page_eval. Real bundle; v177 agent protocol + event bus + intent registry.
// Pure catalogue/bus checks on a non-started engine, then live reply-lane integration
// (model toolCalls -> bus events) with mocked respond/search transports.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0, msgSeq = 100;
const timers = new Map(), data = new Map(), checks = [];
const later = (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; };
const clear = id => timers.delete(id);
const settle = async () => { for (let i = 0; i < 2500; i++) await Promise.resolve(); };
const advance = async ms => {
  const end = now + ms;
  for (;;) {
    const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next || next[1].at > end) break;
    now = next[1].at; timers.delete(next[0]); next[1].fn(); await settle();
  }
  now = end;
};
const sends = [], logs = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || logs=' + JSON.stringify(logs.slice(-8))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":(String(key).indexOf("cfg:channelId")>=0?"993":d), GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

const bot = '123';
let sendSeq = 900;
let respondMode = 'plain';
const respondFn = async (ctx) => {
  if (ctx && ctx.reactRound) return { ok: true, value: 'Grounded reply.' };
  if (respondMode === 'search') return { ok: true, value: 'searching', toolCalls: [{ verb: 'search', args: { query: 'SECRETQUERYTOKEN' } }] };
  if (respondMode === 'refuse') return { ok: true, value: 'trying something', toolCalls: [{ verb: 'block', args: { target: '456' } }] };
  if (respondMode === 'todo') return { ok: true, value: 'adding that', toolCalls: [{ verb: 'todo_add', args: { text: 'buy milk for probes' } }] };
  return { ok: true, value: 'Mock reply.' };
};
function makeEngine(chan, extraCfg, extraTransport) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: extraTransport || { getMessagesAfter: () => [] },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: respondFn,
      send: async (_ch, text) => { const id = String(++sendSeq); sends.push({ id, text: String(text) }); return { id }; },
      editMessage: async (_ch, mid, text) => ({ id: String(mid) }),
      react: async () => ({}), unreact: async () => ({}),
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456'], toolsEnabled: true,
      search: async () => ({ ok: true, value: 'result one https://sources.example/a' })
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}

const eng = makeEngine('991');
check('exports: agent lane exposed', typeof eng.agentProtocol === 'function' && typeof eng.agentEvents === 'function'
  && typeof eng.onAgentEvent === 'function' && typeof eng.emitAgent === 'function' && typeof eng.formatAgentProtocol === 'function'
  && Array.isArray(eng.agentIntents));

// ---------- A. protocol catalogue ----------
const proto = eng.agentProtocol();
const described = eng.describeJobs().map(s => s.split(' ')[0].replace(/\{.*$/, ''));
check('protocol: verb count == jobVerbs count', proto.verbs.length === described.length && proto.verbs.length >= 25);
check('protocol: every described verb present', described.every(d => proto.verbs.some(v => v.verb === d)));
const byVerb = {}; proto.verbs.forEach(v => { byVerb[v.verb] = v; });
check('protocol: doc_recall is query + owner-scoped', byVerb.doc_recall && byVerb.doc_recall.cls === 'query' && byVerb.doc_recall.scope === 'owner' && byVerb.doc_recall.mutates === false);
check('protocol: doc_save is action + owner-scoped', byVerb.doc_save && byVerb.doc_save.cls === 'action' && byVerb.doc_save.scope === 'owner' && byVerb.doc_save.mutates === true);
check('protocol: bgtask is action + owner-scoped', byVerb.bgtask && byVerb.bgtask.cls === 'action' && byVerb.bgtask.scope === 'owner');
check('protocol: search query/classified model-callable', byVerb.search && byVerb.search.cls === 'query' && byVerb.search.modelCallable === true && byVerb.search.required.indexOf('query') >= 0);
check('protocol: limits populated', proto.limits.toolRoundsPerReply === 1 && proto.limits.aiPassesPerPoll === 1 && proto.limits.docMaxPerUser === 200 && proto.limits.agentEventRingMax === 200);
check('protocol: rules include no-code + refused', proto.rules.some(r => r.indexOf('never evaluated code') >= 0) && proto.rules.some(r => r.indexOf('refused') >= 0));
check('protocol: intents cover the lanes', ['converse', 'observe', 'remember', 'wander', 'follow', 'serve'].every(n => proto.intents.some(i => i.name === n)));
check('protocol: intent passes name real AI passes', proto.intents.every(i => i.passes.every(p => ['facts', 'summary', 'goaljudge', 'reflect', 'episodes', 'consolidate', 'deliberate'].indexOf(p) >= 0)));
check('protocol: summary line', eng.formatAgentProtocol().indexOf('agent protocol v1') === 0 && eng.formatAgentProtocol().indexOf('verbs') > 0);

// drift invariants: the catalogue must not disagree with the live verb sets
const sets = eng.agentVerbSets();
check('invariant: every safe verb is a real jobVerb', sets.safe.every(v => byVerb[v]));
check('invariant: every query verb is model-safe', sets.query.every(v => sets.safe.indexOf(v) >= 0));
check('invariant: protocol classes match the sets', proto.verbs.every(v => v.cls === (sets.query.indexOf(v.verb) >= 0 ? 'query' : (sets.safe.indexOf(v.verb) >= 0 ? 'action' : 'internal'))));

// ---------- B. bus unit semantics ----------
const seen = [];
const off1 = eng.onAgentEvent('tool.query', e => seen.push(e));
eng.emitAgent('tool.query', { verb: 'search', ok: null });
check('bus: listener receives entry with seq', seen.length === 1 && seen[0].verb === 'search' && seen[0].seq >= 1);
off1();
eng.emitAgent('tool.query', { verb: 'search', ok: true });
check('bus: unsubscribe stops delivery', seen.length === 1);
let threw = false;
eng.onAgentEvent('tool.query', () => { threw = true; throw Error('listener boom'); });
let afterThrow = 0;
eng.onAgentEvent('tool.query', () => { afterThrow++; });
eng.emitAgent('tool.query', { verb: 'fetch', ok: true });
check('bus: throwing listener isolated, later listeners still run', threw === true && afterThrow === 1);
// snapshot semantics: a listener registered DURING dispatch first runs on the next emit
let lateCalls = 0;
eng.onAgentEvent('snap.test', () => { eng.onAgentEvent('snap.test', () => { lateCalls++; }); });
eng.emitAgent('snap.test', {});
check('bus: snapshot dispatch (late listener not called this emit)', lateCalls === 0);
eng.emitAgent('snap.test', {});
check('bus: late listener runs on next emit', lateCalls === 1);
// ring cap + monotonic seq on a second engine with a tiny ring
const engTiny = makeEngine('992', { agentEventRingMax: 5 });
for (let i = 0; i < 9; i++) engTiny.emitAgent('tool.query', { verb: 'time', ok: true });
const tiny = engTiny.agentEvents(0, 50);
check('bus: ring capped at cfg max', tiny.length === 5);
check('bus: seq monotonic within ring', tiny.every((e, i) => i === 0 || e.seq === tiny[i - 1].seq + 1) && tiny[4].seq === 9);
check('bus: sinceSeq filter', engTiny.agentEvents(7, 50).length === 2);

// ---------- C. live integration: model tool calls journalled, no query text on the bus ----------
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '993', author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
const mention = (content, authorId) => mk({ content, mentions: [{ id: bot }], author: { id: authorId || '456', username: 'Test' } });
const engLive = makeEngine('993', {}, { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === '993' && m.channel_id === '993' && (!cursor || BigInt(m.id) > BigInt(cursor))) });
async function drainForSends(target, tries = 90) {
  for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); await settle(); }
  for (let i = 0; i < 10; i++) { await advance(1000); await settle(); }
}
engLive.start(); await settle();

respondMode = 'search';
const s0 = sends.length;
inbox.push(mention('<@' + bot + '> what is widget history?'));
await drainForSends(s0 + 1);
let ring = engLive.agentEvents(0, 500);
check('live: search query journalled (start + result)', ring.some(e => e.type === 'tool.query' && e.verb === 'search') && ring.some(e => e.type === 'tool.result' && e.verb === 'search' && e.ok === true));
check('live: bus carries NO query text', JSON.stringify(ring).indexOf('SECRETQUERYTOKEN') < 0);
check('live: grounded second reply sent', sends.some(s => s.text.indexOf('Grounded reply') >= 0));

respondMode = 'refuse';
const s1 = sends.length;
inbox.push(mention('<@' + bot + '> block that person for me'));
await drainForSends(s1 + 1);
ring = engLive.agentEvents(0, 500);
check('live: non-safe verb refused + journalled', ring.some(e => e.type === 'tool.refused' && e.verb === 'block'));
check('live: refused verb produced no execution ack', !sends.some(s => s.text.indexOf('blocked') >= 0));

respondMode = 'todo';
const s2 = sends.length;
inbox.push(mention('<@' + bot + '> note something for me'));
await drainForSends(s2 + 1);
ring = engLive.agentEvents(0, 500);
check('live: action tool journalled + result ok', ring.some(e => e.type === 'tool.action' && e.verb === 'todo_add') && ring.some(e => e.type === 'tool.result' && e.verb === 'todo_add' && e.ok === true));

// ---------- D. chat commands ----------
respondMode = 'plain';
const s3 = sends.length;
inbox.push(mk({ content: '!chloe protocol' }));
await drainForSends(s3 + 1);
check('command: !chloe protocol answers with catalogue summary', sends.some(s => s.text.indexOf('agent protocol v1') >= 0));
const s4 = sends.length;
inbox.push(mk({ content: '!chloe agentlog 5' }));
await drainForSends(s4 + 1);
check('command: !chloe agentlog lists journalled events', sends.some(s => /#\d+ tool\./.test(s.text)));
// non-mod agentlog refused (modOnly)
const s5 = sends.length;
inbox.push(mk({ content: '!chloe agentlog 5', author: { id: '457', username: 'Other' } }));
await drainForSends(s5 + 1);
check('command: agentlog is mod-only', !sends.slice(s5).some(s => /#\d+ tool\./.test(s.text)));

// ---------- E. wiring dispatch (panel surface) ----------
const apRes = await api.dispatch('agent.protocol', {});
check('wiring: agent.protocol returns live catalogue', apRes && apRes.ok === true && apRes.value && apRes.value.verbs.length === proto.verbs.length && apRes.value.channels >= 1);
const aeRes = await api.dispatch('agent.events', { limit: 10 });
check('wiring: agent.events merges rings with channel tags', aeRes && aeRes.ok === true && Array.isArray(aeRes.value) && aeRes.value.length > 0 && aeRes.value.every(e => typeof e.channel === 'string'));
check('wiring: merged events carry no query text', JSON.stringify(aeRes.value).indexOf('SECRETQUERYTOKEN') < 0 && JSON.stringify(aeRes.value).indexOf('buy milk') < 0);

return { version: api.getVersion(), checks };
