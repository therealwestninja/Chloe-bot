// v186 — DM-open failures speak plainly. Reported live:
// "open DM failed: openDM failed: HTTP 400 {code=50033 Invalid Recipient(s)}"
// transport.openDM now preflights GET /users/{id} (not-found / bot / self
// verdicts, plain reasons), maps remaining Discord codes via the pure
// dmOpenErrReason, and a greeting refused after a successful open returns
// sent:false + sendError instead of failing the open.
// Run: page_eval {path:"src/tests/dm-open-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:DMOPEN]', id, detail); } catch (e) {} } }
let now = Date.now(), seq = 0;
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
// ---- fake Discord transport (GM_xmlhttpRequest) -------------------------------
const BOT = '111111111111111111', HUMAN = '222222222222222222', SELF = '444444444444444444', GONE = '555555555555555555', SHUT = '777777777777777777', UNKNOWN = '999999999999999999';
let posts = 0;
const dmOf = {};   // recipient -> dm channel id (created on POST)
function xhr(opts) {
  const url = String(opts.url || '');
  const reply = (status, body) => { try { opts.onload({ status, responseText: JSON.stringify(body), responseHeaders: '' }); } catch (e) {} };
  let m;
  if ((m = /\/users\/(\d+)$/.exec(url)) && opts.method === 'GET') {
    const id = m[1];
    if (id === BOT) return reply(200, { id, username: 'somebot', bot: true });
    if (id === SELF) return reply(200, { id, username: 'chloe', bot: true });
    if (id === HUMAN || id === GONE || id === SHUT) return reply(200, { id, username: 'human' + id.slice(-1), bot: false });
    return reply(404, { code: 10013, message: 'Unknown User' });
  }
  if (/\/users\/@me\/channels$/.test(url) && opts.method === 'POST') {
    posts++;
    let rec = ''; try { rec = (JSON.parse(opts.data || '{}').recipient_id) || ''; } catch (e) {}
    if (rec === GONE) return reply(400, { code: 50033, message: 'Invalid Recipient(s)' });
    const dmId = 'DMCH' + rec.slice(-1);
    dmOf[rec] = dmId;
    return reply(200, { id: dmId, type: 1 });
  }
  if ((m = /\/channels\/([\w-]+)\/messages$/.exec(url)) && opts.method === 'POST') {
    const dmId = m[1];
    const owner = Object.keys(dmOf).find(k => dmOf[k] === dmId);
    if (owner === SHUT) return reply(403, { code: 50007, message: 'Cannot send messages to this user' });
    return reply(200, { id: 'msg1', channel_id: dmId });
  }
  return reply(404, { code: 10003, message: 'Unknown Channel' });
}
const fakeG = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'mockXhr',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":(key.includes("botUserId")?"' + SELF + '":d), GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=mockXhr, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
let api = null;
try { api = make(fakeG, FakeSocket, later, clear, {}, xhr).api; } catch (e) { ck('M0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
async function dopens(args) {
  if (!api || typeof api.dispatch !== 'function') return { ok: false, reason: 'no dispatch' };
  let settled = false, out = null;
  Promise.resolve(api.dispatch('dm.open', args)).then(r => { settled = true; out = r; }, e => { settled = true; out = { ok: false, reason: 'threw ' + ((e && e.message) || e) }; });
  for (let i = 0; i < 30 && !settled; i++) { await advance(1500); await settle(); }
  if (!settled) await settle();
  return out || { ok: false, reason: 'never settled' };
}
try {
  const seam = fakeG.__chloeDm;
  ck('M0-seam', !!(seam && typeof seam.dmOpenErrReason === 'function'), 'seam=' + (seam ? Object.keys(seam).join(',') : 'none'));
  if (seam) {
    const f = seam.dmOpenErrReason;
    const m1 = f('HTTP 400 {code=50033 msg="Invalid Recipient(s)"}', HUMAN);
    ck('M1-50033', /Invalid Recipient/.test(m1) && /Copy User ID/.test(m1) && /no server/.test(m1) && m1.indexOf('code=50033') < 0, m1.slice(0, 120));
    const m2a = f('HTTP 403 {code=50007 msg="Cannot send messages to this user"}');
    const m2b = f('HTTP 400 {code=50013 msg="Cannot send messages to this user"}');
    ck('M2-dms-closed', /closed to server members/.test(m2a) && /closed to server members/.test(m2b), (m2a + ' || ' + m2b).slice(0, 160));
    const m3 = f('HTTP 403 {code=50001 msg="Missing Access"}');
    ck('M3-403', /forbade it \(403\)/.test(m3), m3.slice(0, 100));
    const bot = 'that ID is a bot account (@somebot) — Discord will not let Chloe open a DM with another bot';
    ck('M4-passthrough', f(bot) === bot && f('no Discord user with ID 9 — x') === 'no Discord user with ID 9 — x' && f('that ID is Chloe herself (@c) — y') === 'that ID is Chloe herself (@c) — y', 'verdicts changed');
    ck('M5-unknown-kept', /401/.test(f(new Error('HTTP 401 {code=0 msg="401: Unauthorized"}'))), f(new Error('HTTP 401 x')).slice(0, 80));
  }
  // P1 — bot recipient: preflight verdict, and NO POST is ever made
  posts = 0;
  const p1 = await dopens({ userId: BOT, name: 'somebot' });
  ck('P1-bot-preflight', !!(p1 && !p1.ok && /bot account/.test(String(p1.reason || '')) && posts === 0), 'reason=' + (p1 && p1.reason) + ' posts=' + posts);
  // P2 — unknown user: GET 404 (10013) verdict
  const p2 = await dopens({ userId: UNKNOWN });
  ck('P2-not-found', !!(p2 && !p2.ok && /no Discord user with ID/.test(String(p2.reason || ''))), 'reason=' + (p2 && p2.reason));
  // P3 — Chloe herself
  const p3 = await dopens({ userId: SELF });
  ck('P3-self', !!(p3 && !p3.ok && /Chloe herself/.test(String(p3.reason || ''))), 'reason=' + (p3 && p3.reason));
  // P4 — human: preflight passes, POST creates, session recorded
  posts = 0;
  const p4 = await dopens({ userId: HUMAN, name: 'human2' });
  ck('P4-human-ok', !!(p4 && p4.ok && p4.value && p4.value.dmChannelId === 'DMCH2' && posts === 1), JSON.stringify(p4 && (p4.value || p4.reason)).slice(0, 160));
  // P5 — POST-level 50033 (user exists, Discord still refuses) maps plainly
  const p5 = await dopens({ userId: GONE });
  ck('P5-50033-mapped', !!(p5 && !p5.ok && /Invalid Recipient/.test(String(p5.reason || '')) && /Copy User ID/.test(String(p5.reason || ''))), 'reason=' + (p5 && String(p5.reason || '').slice(0, 160)));
  // P6 — greeting refused after open (50007): open still ok, sent:false + reason
  const p6 = await dopens({ userId: SHUT, message: 'hello there' });
  ck('P6-greeting-refused', !!(p6 && p6.ok && p6.value && p6.value.dmChannelId === 'DMCH7' && p6.value.sent === false && /closed to server members/.test(String(p6.value.sendError || ''))), JSON.stringify(p6 && (p6.value || p6.reason)).slice(0, 200));
} catch (e) { ck('M0-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
