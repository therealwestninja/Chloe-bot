// Run via page_eval. Real bundle; v178 drops (imageMemoryRing 25, trustHardening +
// deferredIntents sunsets) and bg-agency rotate-45s (job bus events, step ledger,
// panel inspector feed, operator cancel). Mocked transports, captured sends/files.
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
const sends = [], filesSent = [], logs = [];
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
function makeEngine(chan, extraCfg, extraTransport) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: extraTransport || { getMessagesAfter: () => [] },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => ({ ok: true, value: 'Mock reply.' }),
      send: async (_ch, text) => { const id = String(++sendSeq); sends.push({ id, text: String(text) }); return { id }; },
      editMessage: async (_ch, mid, text) => ({ id: String(mid) }),
      react: async () => ({}), unreact: async () => ({}),
      sendFile: async (_ch, file) => { filesSent.push({ filename: file.filename, caption: String(file.caption || ''), bytes: file.bytes }); return { id: 'file' + (++sendSeq) }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456'],
      decomposeFn: async () => ({ ok: true, value: ['What is the history of widgets?', 'Who makes widgets today?'] }),
      mapFn: async (jobs) => (jobs || []).map(j => ({ ok: true, value: 'Findings about widget history and makers.' })),
      reduceFn: async () => ({ ok: true, value: { text: 'Synthesized widget report summary with real substance here.', type: 'report' } }),
      search: async () => ({ ok: true, value: 'result https://sources.example/a' }),
      lookupLink: async (url) => ({ ok: true, service: 'web', url: String(url), fields: { title: 'Source', description: 'Widgets history detail.' } }),
      fetch: async () => ({ ok: true, value: 'Page body about widgets.' })
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}

// ---------- A. source asserts: drops landed, sunsets absent ----------
check('source: imageMemoryRing default 25', bundle.includes('imageMemoryRing: 25') && !bundle.includes('imageMemoryRing: 6,'));
check('source: trustHardening system gone (boot dead-key string only)', !bundle.includes('cfg.trustHardening') && !bundle.includes('setTrustHardening') && !bundle.includes('defangLabel') && !bundle.includes('mayActOnCommand') && !bundle.includes('stripSelfLabel'));
check('source: deferredIntents lane gone (boot dead-key string only)', !bundle.includes("cfgGet('deferredIntents'") && !bundle.includes('setDeferredIntents') && !bundle.includes('scheduleSelfIntent') && !bundle.includes('SELFINTENT_KEY'));
check('source: bg job bus events present', bundle.includes("emitAgent('job.step'") && bundle.includes("emitAgent('job.start'"));

// ---------- B. exports ----------
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '993', author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
const eng = makeEngine('993', {}, { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === '993' && m.channel_id === '993' && (!cursor || BigInt(m.id) > BigInt(cursor))) });
check('exports: self-intent lane gone, bgTaskList present', typeof eng.getSelfIntents === 'undefined' && typeof eng.scheduleSelfIntent === 'undefined' && typeof eng.dueSelfIntent === 'undefined' && typeof eng.bgTaskList === 'function');
check('exports: deliberateSeed still resolves after unwrap', await Promise.resolve(eng.deliberateSeed()).then(v => v === null || typeof v === 'object', () => false) === true);

// ---------- C. bg lifecycle journals on the bus (no job text) ----------
eng.start(); await settle();
const q = await eng.queueBgTask('456', 'Test', 'SECRETJOBTEXT research the widget market thoroughly', null);
check('bg: queue accepted', q.ok === true);
for (let i = 0; i < 10; i++) { await eng.processBgTasks(); await settle(); }
const stored = data.get('bgtasks:993') || {};
const task = (stored.list || []).find(t => t.id === q.task.id) || {};
check('bg: lifecycle completes', task.status === 'done');
let ring = eng.agentEvents(0, 500);
check('bus: job.start + planned + research + done journalled', ring.some(e => e.type === 'job.start' && e.task === q.task.id)
  && ring.some(e => e.type === 'job.step' && e.phase === 'planned')
  && ring.some(e => e.type === 'job.step' && e.phase === 'research' && e.findingsChars > 0)
  && ring.some(e => e.type === 'job.done' && e.stepsDone === e.stepsTotal));
check('bus: job events carry NO job text', JSON.stringify(ring).indexOf('SECRETJOBTEXT') < 0);

// ---------- D. step ledger ----------
check('ledger: steps stamped startedAt/doneAt', (task.steps || []).length > 0 && task.steps.every(s => typeof s.startedAt === 'number' && typeof s.doneAt === 'number'));
const lastFile = filesSent[filesSent.length - 1] || {};
const zipText = lastFile.bytes ? new TextDecoder('latin1').decode(lastFile.bytes) : '';
check('ledger: task.txt carries Ledger + per-step chars', zipText.indexOf('Ledger: started') >= 0 && zipText.indexOf('findings ') >= 0 && zipText.indexOf('chars') >= 0);

// ---------- E. panel feed + operator cancel ----------
const bl = await eng.bgTaskList();
const listed = (bl.list || []).find(t => t.id === q.task.id);
check('feed: bgTaskList shape', !!listed && listed.status === 'done' && listed.stepsTotal >= 1 && listed.stepsDone === listed.stepsTotal && typeof listed.ageMs === 'number');
const q2 = await eng.queueBgTask('456', 'Test', 'Second job for the operator-cancel probe', null);
check('bg: second job queued', q2.ok === true);
const refused = await eng.cancelBgTask(q2.task.id, '999999', false);
check('cancel: non-owner non-mod still refused without operator flag', refused.ok === false);
const opOk = await eng.cancelBgTask(q2.task.id, null, true);
ring = eng.agentEvents(0, 500);
check('cancel: operator override cancels + journals', opOk.ok === true && ring.some(e => e.type === 'job.cancelled' && e.task === q2.task.id));

// ---------- F. wiring surface ----------
const blRes = await api.dispatch('bgtask.list', {});
check('wiring: bgtask.list merges with channel tags', blRes && blRes.ok === true && Array.isArray(blRes.value) && blRes.value.some(t => t.channelId === '993' && t.id === q.task.id));
const bsRes = await api.dispatch('bgtask.step', { channelId: '993' });
check('wiring: bgtask.step advances a step', bsRes && bsRes.ok === true);

// ---------- G. bot-directive gate dropped with trustHardening ----------
async function drainForSends(target, tries = 80) {
  for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); await settle(); }
  for (let i = 0; i < 6; i++) { await advance(1000); await settle(); }
}
const s0 = sends.length;
inbox.push(mk({ content: '!chloe task list', author: { id: '999', username: 'OtherBot', bot: true } }));
await drainForSends(s0 + 1);
check('drop: bot author command now executes (no trust gate)', sends.slice(s0).some(s => s.text.indexOf('background tasks') >= 0));
const s1 = sends.length;
inbox.push(mk({ content: '!chloe trust on' }));
await drainForSends(s1 + 1);
check('drop: !chloe trust verb gone (unknown, no trust-hardening ack)', !sends.slice(s1).some(s => s.text.indexOf('trust hardening is') >= 0));

return { version: api.getVersion(), checks };
