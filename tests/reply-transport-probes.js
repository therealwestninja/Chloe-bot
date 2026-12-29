// Run via page_eval. Real bundle; bare-engine harness (link-lookup pattern).
// v192 (reported live 9:10:24 PM: "[chloe.T1] no reply to therealwestninja: page timeout"
// while the panel had already written the reply): the wiring adaptive timeout could fire
// far below the panel's 90s generation budget, the late callres was dropped with its
// deleted nonce, and the engine discarded the queued reply with no retry. Fixes probed:
// (1) brain-meter timeout floor 45s + respond wired at an explicit 120s;
// (2) transport-failed replies REQUEUE with bounded attempts + backoff instead of vanishing.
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
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || logs=' + JSON.stringify(logs.slice(-10))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

// ---------- A. brain meter timeout floor (layer 1) ----------
check('meter seam exposed', typeof engine.createBrainMeter === 'function');
const meter = engine.createBrainMeter({});
for (let i = 0; i < 6; i++) meter.record('respond', 2700, true);
const gate = meter.gate('respond');
check('meter: fast samples do not shrink the timeout floor below 45s', gate.timeoutMs >= 45000);
const meter2 = engine.createBrainMeter({});
meter2.record('respond', 2700, true);
check('meter: first fast sample still floored at 45s (panel budget is 90s)', meter2.gate('respond').timeoutMs >= 45000);
check('wiring: respond rides an explicit 120s timeout (panel stops at 90s + transit grace)', bundle.indexOf("brainCall('respond', ctx, 120000)") >= 0);

// ---------- B. engine harness (mocked respond/send) ----------
const bot = '123';
let inbox = [];
let respondImpl = null, respondCalls = 0;
const mockRespond = async (ctx) => {
  respondCalls++;
  if (respondImpl) return respondImpl(ctx, respondCalls);
  return { ok: true, value: 'Mock reply.' };
};
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '991', author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
const mention = (content, chan) => mk({ channel_id: chan, content, mentions: [{ id: bot }] });
function makeEngine(chan) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: {
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: mockRespond, send: async (_ch, text, opts) => { sends.push({ text, to: opts && opts.replyTo }); return { id: '777' }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456']
    }
  });
  engines[chan] = e;
  return e;
}
async function drainForSends(target, budgetMs = 600000) {
  // advance in slices until sends reach target or the fake-time budget is spent
  let spent = 0;
  while (sends.length < target && spent < budgetMs) { await advance(5000); spent += 5000; }
}

// T1: one transport failure, then success -> the reply must still be POSTED (requeue).
{
  const eng = makeEngine('991');
  respondImpl = (ctx, n) => n === 1 ? { ok: false, reason: 'page timeout' } : { ok: true, value: 'Recovered reply after a timeout.' };
  respondCalls = 0;
  eng.start(); await settle();
  inbox.push(mention('<@' + bot + '> come back from a timeout please', '991'));
  await drainForSends(1);
  check('T1: page-timeout reply is retried and eventually posted', sends.length >= 1 && sends[sends.length - 1].text.indexOf('Recovered reply') >= 0 && respondCalls >= 2);
  eng.stop();
}
// T2: permanent transport failure -> bounded attempts, then an honest drop (no infinite loop).
{
  const eng = makeEngine('992');
  respondImpl = () => ({ ok: false, reason: 'page timeout' });
  respondCalls = 0;
  const sendsBefore = sends.length;
  eng.start(); await settle();
  inbox.push(mention('<@' + bot + '> are you there', '992'));
  await advance(600000); await settle();
  const callsAfterFirstWindow = respondCalls;
  await advance(600000); await settle();
  check('T2: permanent page timeout retries are bounded then stop', respondCalls >= 2 && respondCalls <= 8 && respondCalls === callsAfterFirstWindow && sends.length === sendsBefore);
  eng.stop();
}
// T3: a plain decline is NOT a transport failure -> no retry (existing drop preserved).
{
  const eng = makeEngine('993');
  respondImpl = () => ({ ok: false, reason: 'ai declined this turn' });
  respondCalls = 0;
  const sendsBefore = sends.length;
  eng.start(); await settle();
  inbox.push(mention('<@' + bot + '> say nothing this time', '993'));
  await advance(300000); await settle();
  check('T3: non-transport decline is not retried', respondCalls === 1 && sends.length === sendsBefore);
  eng.stop();
}
// T4: circuit-open instant failures while the breaker is half-open -> still eventually posts.
{
  const eng = makeEngine('994');
  respondImpl = (ctx, n) => n <= 2 ? { ok: false, reason: 'brain circuit open for "respond" (3 consecutive failures; probing every 30s)' } : { ok: true, value: 'Posted once the circuit probed shut.' };
  respondCalls = 0;
  const sendsBefore = sends.length;
  eng.start(); await settle();
  inbox.push(mention('<@' + bot + '> breaker open, then shut', '994'));
  await drainForSends(sendsBefore + 1);
  check('T4: circuit-open failures requeue until the probe succeeds', sends.length > sendsBefore && sends[sends.length - 1].text.indexOf('circuit probed') >= 0);
  eng.stop();
}
respondImpl = null;
return { version: api.getVersion(), checks };
