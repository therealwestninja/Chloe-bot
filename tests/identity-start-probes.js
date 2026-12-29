// v194 — deaf-after-reset: factoryReset wipes botUserId/botName (keeps only the
// token) and the 'start' dispatch never re-validates, so engines start with
// botUserId='' and @mentions / @bot !ping never address the bot (live-proven
// 2026-12-25: status botUserId="" while running; token.validate restored it).
// RED-first on 193: F1 factory-reset must preserve identity; F2 start must
// re-validate identity when it is missing.
// Run: page_eval {path:"src/tests/identity-start-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[idstart]', id, detail); } catch (e) {} } }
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
const BOT = '1513848178825232394', CH = '555666777888999000';
function xhr(opts) {
  const url = String(opts.url || '');
  const reply = (status, body) => { try { opts.onload({ status, responseText: JSON.stringify(body), responseHeaders: '' }); } catch (e) {} };
  if (/\/users\/@me$/.test(url) && opts.method === 'GET') return reply(200, { id: BOT, username: 'chloe-bot', bot: true });
  if (/\/channels\/\d+\/messages/.test(url) && opts.method === 'GET') return reply(200, []);
  if (/\/channels\/\d+\/messages$/.test(url) && opts.method === 'POST') return reply(200, { id: 'm1' });
  if (/\/channels\/\d+\/typing$/.test(url)) return reply(200, {});
  if (/\/reactions\//.test(url)) return reply(200, {});
  if (/\/channels\/\d+$/.test(url) && opts.method === 'GET') return reply(200, { id: CH, type: 0, guild_id: '999000000000000000' });
  if (/\/guilds\/\d+/.test(url)) return reply(200, { approximate_member_count: 42 });
  if (/\/applications\/@me$/.test(url)) return reply(200, { id: '111222333444555666' });
  return reply(404, { code: 10003, message: 'Unknown Channel' });
}
const gm = new Map([
  ['chloe:cfg:token', 'mock-token'], ['chloe:cfg:channelId', CH],
  ['chloe:cfg:channels', [CH]], ['chloe:cfg:dmChannels', []], ['chloe:cfg:sendBudgetMs', 0]
  // NOTE: no botUserId — the post-factory-reset state.
]);
const fakeG = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'mockXhr', 'gmStore',
  'var GM_getValue=(key,d)=>gmStore.has(key)?gmStore.get(key):d, GM_setValue=(key,v)=>{gmStore.set(key,v);}, GM_deleteValue=(key)=>{gmStore.delete(key);}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=mockXhr, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
let api = null;
try { const made = make(fakeG, FakeSocket, later, clear, {}, xhr, gm); api = made.api; } catch (e) { ck('F0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
async function dop(cmd, args, budgetMs = 120000) {
  let done = false, out = null;
  Promise.resolve(api.dispatch(cmd, args || {})).then(r => { done = true; out = r; }, e => { done = true; out = { ok: false, reason: 'threw ' + ((e && e.message) || e) }; });
  let spent = 0;
  while (!done && spent < budgetMs) { await advance(3000); spent += 3000; }
  await settle();
  return { done, out };
}
try {
  if (api) {
    // F1 — factory reset preserves the (public, derivable) bot identity.
    // Control: channelId MUST be wiped (proves the cfg-wipe stage actually ran —
    // the 193 run showed a false-green because the check raced ahead of the wipe).
    gm.set('chloe:cfg:botUserId', BOT); gm.set('chloe:cfg:botName', 'chloe-bot');
    const fr = await dop('factory-reset', {}, 180000);
    let wipeRan = !gm.has('chloe:cfg:channelId');
    // the doc-store wipe rides REAL IndexedDB (not fake timers) — alternate real sleeps with fake advances
    for (let i = 0; i < 60 && !wipeRan; i++) { await new Promise(r => setTimeout(r, 300)); await advance(10000); await settle(); wipeRan = !gm.has('chloe:cfg:channelId'); }
    ck('F1-reset-preserves-identity', wipeRan && gm.get('chloe:cfg:botUserId') === BOT && gm.get('chloe:cfg:botName') === 'chloe-bot',
      'done=' + fr.done + ' wipeRan=' + wipeRan + ' botUserId=' + JSON.stringify(gm.get('chloe:cfg:botUserId')) + ' botName=' + JSON.stringify(gm.get('chloe:cfg:botName')) + ' res=' + JSON.stringify(fr.out).slice(0, 160));
    // F2 — start re-validates a missing identity before engines go live
    gm.delete('chloe:cfg:botUserId'); gm.delete('chloe:cfg:botName');
    // factory reset also wiped the channel list; restore it (operator re-adds channels)
    gm.set('chloe:cfg:channelId', CH); gm.set('chloe:cfg:channels', [CH]);
    const st = await dop('start', {}, 120000);
    ck('F2-start-revalidates', gm.get('chloe:cfg:botUserId') === BOT,
      'done=' + st.done + ' botUserId=' + JSON.stringify(gm.get('chloe:cfg:botUserId')) + ' res=' + JSON.stringify(st.out && st.out.value && { running: st.out.value.running, botUserId: st.out.value.botUserId }).slice(0, 200));
    try { await dop('stop', {}, 30000); } catch (e) {}
  }
} catch (e) { ck('F9-threw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
