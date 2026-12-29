// v193 — slash auto-respond: a gateway INTERACTION_CREATE must defer + run + webhook-edit
// inside Discord's 3s window with NO panel clicking (before v193 the queue was consumed only
// by hand via Parse/Ack/Respond buttons, so every slash command expired unanswered; the
// gateway also had no Start button anywhere and was never even started, and the 16 commands
// were never registered — slashState said "never registered from here").
// Run: page_eval {path:"src/tests/slash-auto-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[slashauto]', id, detail); } catch (e) {} } }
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
// ---- fake Discord REST (interactions + webhooks captured) ------------------------------
const BOT = '123000000000000000', CH = '555666777888999000', USER = '456789012345678901', APP = '111222333444555666';
const posts = [], patches = [];
function xhr(opts) {
  const url = String(opts.url || '');
  const reply = (status, body) => { try { opts.onload({ status, responseText: JSON.stringify(body), responseHeaders: '' }); } catch (e) {} };
  let body = null; try { body = JSON.parse(opts.data || 'null'); } catch (e) {}
  if (/\/interactions\/[^/]+\/[^/]+\/callback$/.test(url) && opts.method === 'POST') { posts.push({ url, body }); return reply(200, {}); }
  if (/\/webhooks\/[^/]+\/[^/]+\/messages\/@original$/.test(url) && opts.method === 'PATCH') { patches.push({ url, body }); return reply(200, {}); }
  if (/\/channels\/\d+\/messages/.test(url) && opts.method === 'GET') return reply(200, []);
  if (/\/channels\/\d+\/messages$/.test(url) && opts.method === 'POST') return reply(200, { id: 'm1' });
  if (/\/applications\/@me$/.test(url)) return reply(200, { id: APP });
  return reply(404, { code: 10003, message: 'Unknown Channel' });
}
const gm = new Map([
  ['chloe:cfg:token', 'mock-token'], ['chloe:cfg:botUserId', BOT], ['chloe:cfg:channelId', CH],
  ['chloe:cfg:channels', [CH]], ['chloe:cfg:dmChannels', []], ['chloe:cfg:sendBudgetMs', 0]
]);
const fakeG = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'mockXhr', 'gmStore',
  'var GM_getValue=(key,d)=>gmStore.has(key)?gmStore.get(key):d, GM_setValue=(key,v)=>{gmStore.set(key,v);}, GM_deleteValue=(key)=>{gmStore.delete(key);}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=mockXhr, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
let api = null;
try { const made = make(fakeG, FakeSocket, later, clear, {}, xhr, gm); api = made.api; } catch (e) { ck('S0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
function inter(name, opts, id) {
  return { id: id || '987654321098765432', token: 'tok-' + name, type: 2, application_id: APP, channel_id: CH, guild_id: '999000000000000000',
    member: { user: { id: USER, username: 'slashuser' }, permissions: '0' }, data: { name: name, options: opts || [] } };
}
async function drainFor(predicate, budgetMs = 120000) {
  let spent = 0;
  while (!predicate() && spent < budgetMs) { await advance(2000); spent += 2000; }
  await settle();
}
try {
  const seam = fakeG.__chloeSlash;
  ck('S0-seam', !!(seam && typeof seam.autoRespond === 'function' && typeof seam.respondEntry === 'function'), 'seam=' + (seam ? Object.keys(seam).join(',') : 'none'));
  if (seam && api) {
    // S1 — /help auto-answered: ephemeral defer (type 5, flags 64) + webhook edit with the help text
    seam.autoRespond(inter('help', [], '987654321098765400'));
    await drainFor(() => patches.length >= 1);
    ck('S1-help-autorespond', posts.length >= 1 && posts[0].body && posts[0].body.type === 5 && posts[0].body.data && posts[0].body.data.flags === 64
      && patches.length >= 1 && /commands anyone can use/.test(String(patches[0].body.content || '')), 'posts=' + JSON.stringify(posts[0] || null).slice(0, 160) + ' patch=' + String(patches[0] && patches[0].body.content || '').slice(0, 120));
    // S2 — /status from a non-mod: ephemeral mods-only refusal inside the window, verb never runs
    const postsBefore = posts.length, patchesBefore = patches.length;
    seam.autoRespond(inter('status', [], '987654321098765401'));
    await drainFor(() => patches.length > patchesBefore);
    ck('S2-status-modrefusal', posts.length > postsBefore && patches.length > patchesBefore && /mods only/.test(String(patches[patches.length - 1].body.content || '')),
      'patch=' + String(patches[patches.length - 1] && patches[patches.length - 1].body.content || '').slice(0, 120));
    // S3 — respondEntry core directly: /wordle guess runs the verb and edits
    const patchesBefore3 = patches.length;
    const r3 = await seam.respondEntry({ data: inter('wordle', [{ name: 'guess', value: 'crane' }], '987654321098765402') });
    await drainFor(() => patches.length > patchesBefore3);
    ck('S3-wordle-core', r3 && r3.ok === true && r3.value && r3.value.cmd === 'wordle' && patches.length > patchesBefore3, 'r3=' + JSON.stringify(r3).slice(0, 200));
    // S4 — unknown slash name: refused, no defer, no edit
    const postsBefore4 = posts.length, patchesBefore4 = patches.length;
    seam.autoRespond(inter('nosuchverb', [], '987654321098765403'));
    await advance(10000); await settle();
    ck('S4-unknown-refused', posts.length === postsBefore4 && patches.length === patchesBefore4, 'posts=' + (posts.length - postsBefore4) + ' patches=' + (patches.length - patchesBefore4));
  }
} catch (e) { ck('S9-threw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
