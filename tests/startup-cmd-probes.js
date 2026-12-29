// v194 — two command-ack delivery holes (bare-engine harness, cmd-bang pattern):
//  S1: a FRESH command (typed seconds ago) that lands in the first-poll startup
//      backlog (cold start after reset, >8 messages) is silently skipped as
//      "not replaying a backlog command" — the panel logs a line ("generates a
//      reply") but nothing posts in Discord. Live wordle report, 2026-12-25.
//      Fresh (<= cfg.startupCommandWindowMs, default 5min by message timestamp)
//      commands must RUN; stale backlog commands must still be skipped (safety).
//  S2: a command-ack send failure is swallowed by the flush's Promise.all
//      (.then(noop, noop)) — nothing anywhere says the ack died. Must log.
// Run: page_eval {path:"src/tests/startup-cmd-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[startupcmd]', id, detail); } catch (e) {} } }
let now = Date.now(), seq = 0, msgSeq = 9000;
const timers = new Map();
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
const fakeG = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, {});
const BOT = '123';
function mk(chan, content, ageMs, author) {
  const ts = now - (ageMs || 0);
  return {
    id: String((BigInt(ts - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: chan,
    author: author || { id: '456', username: 'Mod' }, content: content, type: 0,
    timestamp: new Date(ts).toISOString(), mentions: [], attachments: []
  };
}
function makeEngine(chan, inbox, sendImpl, storeMap) {
  const sends = [], logs = [];
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => storeMap.get(k), set: async (k, v) => storeMap.set(k, v), del: async k => storeMap.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => ({ ok: true, value: 'Mock conversational reply.' }),
      send: sendImpl || (async (_ch, text, opts) => { sends.push({ text: String(text), to: opts && opts.replyTo }); return { id: '777' }; }),
      channelId: chan, botUserId: BOT, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: false,
      modList: ['456']
    })
  });
  return { e, sends, logs };
}
async function drainFor(predicate, budgetMs = 180000) {
  let spent = 0;
  while (!predicate() && spent < budgetMs) { await advance(5000); spent += 5000; }
  await settle();
}
function backlog(chan, cmdContent, cmdAgeMs) {
  const inbox = [];
  for (let i = 0; i < 9; i++) inbox.push(mk(chan, 'someone said something number ' + i, 60000 + i * 1000, { id: '45' + i, username: 'user' + i }));
  inbox.push(mk(chan, cmdContent, cmdAgeMs));
  // ascending id order like Discord's after= fetch (engine also sorts, but keep it faithful)
  inbox.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  return inbox;
}
try {
  // S1a — FRESH wordle command in a cold-start backlog must run + post its ack
  {
    const inbox = backlog('991', '!chloe wordle', 5000);
    const { e, sends } = makeEngine('991', inbox, null, new Map());
    e.start(); await settle();
    await drainFor(() => sends.some(s => /Wordle \d\d\/\d\d/.test(s.text)));
    ck('S1a-fresh-backlog-wordle-runs', sends.some(s => /Wordle \d\d\/\d\d/.test(s.text)),
      'sends=' + JSON.stringify(sends.map(s => s.text.slice(0, 50))).slice(0, 300));
    e.stop();
  }
  // S1b — STALE backlog command (1h old) must still be skipped (no replay-of-history safety)
  {
    const inbox = backlog('992', '!chloe wordle', 3600000);
    const { e, sends } = makeEngine('992', inbox, null, new Map());
    e.start(); await settle();
    await drainFor(() => false, 60000);
    ck('S1b-stale-backlog-still-skipped', !sends.some(s => /Wordle/.test(s.text)),
      'sends=' + JSON.stringify(sends.map(s => s.text.slice(0, 50))).slice(0, 300));
    e.stop();
  }
  // S2 — ack send failure must be LOGGED by the flush, not swallowed
  {
    const inbox = [mk('993', '!chloe wordle', 1000)];
    const failSend = async () => { throw new Error('HTTP 50035 boomed'); };
    const { e, logs } = makeEngine('993', inbox, failSend, new Map());
    e.start(); await settle();
    // first poll seeds cursor on the startup slice (single message, below backlog threshold => live), command runs, ack send rejects
    await drainFor(() => logs.some(l => /ack send failed|command.*failed/i.test(l)), 90000);
    ck('S2-ack-failure-logged', logs.some(l => /ack send failed|command.*failed/i.test(l)),
      'logs=' + JSON.stringify(logs.filter(l => /T3|cmd|ack/i.test(l)).slice(-6)).slice(0, 400));
    e.stop();
  }
} catch (e) { ck('S9-threw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { version: api.getVersion(), pass, checks };
