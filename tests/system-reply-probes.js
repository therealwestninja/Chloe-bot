// v188 — replies must not native-reply to Discord SYSTEM messages.
// Reported live: "reply error: HTTP 400 {code=50035 ... fields:
// message_reference: Cannot reply to a system message}". Discord refuses a
// message_reference pointing at a system message (pin/join/boost/call…,
// message type neither DEFAULT 0 nor REPLY 19) even with
// fail_if_not_exists:false (that only forgives deleted targets). Engine:
// queue records carry `sys` and processReply/ack attach skip replyTo for
// them. Wiring (defense in depth): sendMessage detects that exact 50035
// and retries once WITHOUT the reference, so the answer still posts plainly.
// Run: page_eval {path:"src/tests/system-reply-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0, msgSeq = 500;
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
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[eng:SYSREF]', id, detail); } catch (e) {} } }
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
let engine = null;
try { engine = make(fakeG, FakeSocket, later, clear, engines).engine; } catch (e) { ck('E0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
const ch = '999', bot = '123';
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: ch, author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
async function drainForSends(target, tries = 60) {
  for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); await settle(); }
}
try {
  const eng = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === ch && m.channel_id === ch && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: {
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => { return { ok: true, value: 'Mock reply.' }; },
      send: async (_ch, text, opts) => { sends.push({ text, to: opts && opts.replyTo }); return { id: '777' }; },
      channelId: ch, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456']
    }
  });
  engines[ch] = eng;
  eng.start(); await settle();
  // E1 — normal message (type 0): native reply reference kept
  const m1 = mk({ content: '<@123> hello there', mentions: [{ id: bot }] });
  inbox.push(m1); await drainForSends(sends.length + 1);
  ck('E1-normal-replyTo', sends.length >= 1 && sends[sends.length - 1].to === m1.id, 'sends=' + JSON.stringify(sends.slice(-2)));
  // E2 — system message (type 7, member join) addressed via mention: NO replyTo
  const m2 = mk({ type: 7, content: '', mentions: [{ id: bot }] });
  inbox.push(m2); await drainForSends(sends.length + 1);
  ck('E2-system7-no-replyTo', sends.length >= 2 && !sends[sends.length - 1].to, 'sends=' + JSON.stringify(sends.slice(-2)));
  // E3 — native REPLY message (type 19 to Chloe): replyable, reference kept
  const m3 = mk({ type: 19, content: 'thanks, and again?', referenced_message: { id: m1.id, author: { id: bot, username: 'Chloe' }, content: 'Mock reply.' } });
  inbox.push(m3); await drainForSends(sends.length + 1);
  ck('E3-reply19-replyTo', sends.length >= 3 && sends[sends.length - 1].to === m3.id, 'sends=' + JSON.stringify(sends.slice(-3)));
  // E4 — system message (type 6, pin notification) addressed via mention: NO replyTo
  const m4 = mk({ type: 6, content: '', mentions: [{ id: bot }] });
  inbox.push(m4); await drainForSends(sends.length + 1);
  ck('E4-system6-no-replyTo', sends.length >= 4 && !sends[sends.length - 1].to, 'sends=' + JSON.stringify(sends.slice(-4)));
  try { eng.stop(); } catch (e) {}
} catch (e) { ck('E0-no-throw', false, String((e && e.message) || e) + ' || logs=' + JSON.stringify(logs.slice(-6))); }
const pass = checks.every(c => c.ok);
return { pass, checks };
