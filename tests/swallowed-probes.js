// v197 — errors that are deliberately swallowed (fail-open lanes) must leave a
// debug-tier trace: engine/wiring noteSwallowed -> errRing (diag.errors) +
// a 'dbg' pushEvent the panel paints ONLY when "show debug lines" is on.
// On 196: react/typing/resume failures vanish silently; paced-send failures
// reject to the caller but the chain-keeping catch records nothing.
// Run: page_eval {path:"src/tests/swallowed-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[swallowed]', id, detail); } catch (e) {} } }
let now = Date.now(), seq = 0, msgSeq = 13000;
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
function bootWith(mockXhr, gmMap, linkwin) {
  const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'mockXhr', 'gmStore', 'linkwin',
    'var GM_getValue=(key,d)=>gmStore.has(key)?gmStore.get(key):(key.includes("token")?"mock-token":d), GM_setValue=(key,v)=>{gmStore.set(key,v);}, GM_deleteValue=(key)=>{gmStore.delete(key);}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=mockXhr, GM_registerMenuCommand=()=>{};' +
    'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:linkwin, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
  return make(fakeG, FakeSocket, later, clear, {}, mockXhr, gmMap, linkwin);
}
const noopXhr = () => { throw Error('unexpected external request'); };
// ---------- Part A: bare engine — react/typing/resume swallows ----------
const logsA = [], sendsA = [];
const storeData = new Map();
let inboxA = [];
function mkA(content) {
  return {
    id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '991',
    author: { id: '456', username: 'Mod' }, content: content, type: 0,
    timestamp: new Date(now).toISOString(), mentions: [], attachments: []
  };
}
{
  const gmA = new Map();
  const { engine } = bootWith(noopXhr, gmA, { addEventListener: () => {} });
  const eng = engine.createEngine({
    log: (...a) => logsA.push(a.join(' ')),
    clock: { now: () => now },
    store: {
      get: async k => { if (String(k).includes('pending-reply')) throw new Error('IDB pending boom'); return storeData.get(k); },
      set: async (k, v) => storeData.set(k, v), del: async k => storeData.delete(k), listIndex: async () => [], setIndex: async () => {}
    },
    transport: { getMessagesAfter: (channel, cursor) => inboxA.filter(m => (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: {
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => ({ ok: true, value: 'Mock reply.' }),
      send: async (_ch, text) => { sendsA.push(String(text)); return { id: '777' }; },
      react: async () => { throw new Error('HTTP 403 Missing Permissions'); },
      unreact: async () => { throw new Error('HTTP 403 Missing Permissions'); },
      typing: async () => { throw new Error('typing endpoint down'); },
      channelId: '991', botUserId: '123', addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: true, backgroundText: false,
      ackReactions: true, modList: ['456']
    }
  });
  eng.start(); await settle();
  await advance(20000); await settle();   // resume attempt at start (pending-reply get throws)
  inboxA.push(mkA('<@123> hello chloe'));
  let spent = 0;
  while (!sendsA.length && spent < 120000) { await advance(5000); spent += 5000; }
  await settle();
  const sw = logsA.filter(l => /\[swallowed\]/.test(l));
  ck('A1-react-typing-resume-surfacing', sw.some(l => /react/.test(l)) && sw.some(l => /typing/.test(l)) && sw.some(l => /resume|pending/.test(l)),
    'swallowed=' + JSON.stringify(sw).slice(0, 500) + ' sends=' + JSON.stringify(sendsA).slice(0, 120));
  eng.stop();
}
// ---------- Part B: wiring paced-send swallow -> dbg event + err ring ----------
const BOT = '123000000000000000', CH = '555666777888999000';
const events = [];
const linkwin = { handlers: [], addEventListener: function (ev, fn) { this.handlers.push(fn); }, postMessage: (m) => { events.push(m); } };
function xhrB(opts) {
  const url = String(opts.url || '');
  const reply = (status, body) => { try { opts.onload({ status, responseText: JSON.stringify(body), responseHeaders: '' }); } catch (e) {} };
  if (/\/channels\/\d+\/messages$/.test(url) && opts.method === 'POST') return reply(403, { message: 'Missing Permissions', code: 50013 });
  if (/\/channels\/\d+\/messages/.test(url) && opts.method === 'GET') return reply(200, []);
  if (/\/users\/@me$/.test(url)) return reply(200, { id: BOT, username: 'chloe-bot', bot: true });
  if (/\/applications\/@me$/.test(url)) return reply(200, { id: '111222333444555666' });
  return reply(404, { code: 10003, message: 'Unknown Channel' });
}
const gmB = new Map([
  ['chloe:cfg:token', 'mock-token'], ['chloe:cfg:botUserId', BOT], ['chloe:cfg:channelId', CH],
  ['chloe:cfg:channels', [CH]], ['chloe:cfg:dmChannels', []], ['chloe:cfg:sendBudgetMs', 0]
]);
let apiB = null;
try { apiB = bootWith(xhrB, gmB, linkwin).api; } catch (e) { ck('B0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
try {
  if (apiB && fakeG.__chloeSend && typeof fakeG.__chloeSend.sendMessage === 'function') {
    // handshake: pin pageSource via the exposed onPanelEvent (production shell does this
    // from its window listener; ORIGIN_OK gates the origin)
    try { apiB.onPanelEvent({ source: linkwin, origin: 'https://perchance.org', data: { __chloe: 1, kind: 'req', nonce: 'hs1', cmd: 'bridge.status', args: null } }); } catch (e) {}
    await settle(); await advance(2000); await settle();
    let r1 = null, r2 = null;
    Promise.resolve(fakeG.__chloeSend.sendMessage(CH, 'hello one')).then(v => { r1 = { ok: true, v }; }, e => { r1 = { ok: false, err: String((e && e.message) || e) }; });
    let spent = 0;
    while (!r1 && spent < 60000) { await advance(2000); spent += 2000; }
    await settle();
    // second identical failure inside the dedupe window: caller still rejects, feed shows it once
    Promise.resolve(fakeG.__chloeSend.sendMessage(CH, 'hello two')).then(v => { r2 = { ok: true, v }; }, e => { r2 = { ok: false, err: String((e && e.message) || e) }; });
    spent = 0;
    while (!r2 && spent < 60000) { await advance(2000); spent += 2000; }
    await settle();
    const dbgEvts = events.filter(m => m && m.kind === 'event' && m.name === 'dbg' && /paced-send/.test(String(m.value || '')));
    let errs = '';
    try { const er = await apiB.dispatch('diag.errors', {}); errs = typeof (er && er.value) === 'string' ? er.value : JSON.stringify((er && er.value) || er); } catch (e) { errs = 'ERR ' + ((e && e.message) || e); }
    ck('B1-paced-send-dbg-event', !!r1 && r1.ok === false && dbgEvts.length === 1, 'r1=' + JSON.stringify(r1).slice(0, 160) + ' dbgEvents=' + dbgEvts.length);
    ck('B2-paced-send-errring', /\[swallowed\] paced-send/.test(errs), 'errs tail=' + errs.slice(-400));
  } else {
    ck('B1-paced-send-dbg-event', false, 'no __chloeSend seam');
    ck('B2-paced-send-errring', false, 'no __chloeSend seam');
  }
} catch (e) { ck('B9-threw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
