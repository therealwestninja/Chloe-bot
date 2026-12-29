// v194 — `!chloe wordle` generates its ack but nothing lands in Discord (user report).
// Drives the REAL wiring stack (bundle boot, fake GM store, fake Discord REST):
// start the engine, let the first poll seed the cursor, then inject a raw
// Discord-shaped `!chloe wordle` message through the poll and assert the ack
// POSTs to /channels/{id}/messages with the board text. cmd-bang-probes proved
// the bare-engine path with a mock send; this proves (or breaks) the live
// transport path: gateSpeak -> paced queue -> gatedBody -> requestJSON.
// Run: page_eval {path:"src/tests/wordle-chat-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wordlechat]', id, detail); } catch (e) {} } }
let now = Date.now(), seq = 0, msgSeq = 7000;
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
// ---- fake Discord REST ---------------------------------------------------------------
const BOT = '123000000000000000', CH = '555666777888999000', USER = '456789012345678901';
const posts = [];   // {url, body} for POST /channels/{id}/messages
let inbox = [];
function mkMsg(content, author) {
  return {
    id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: CH,
    author: author || { id: USER, username: 'wordlefan', bot: false },
    content: content, type: 0, timestamp: new Date(now).toISOString(),
    mentions: [], attachments: [], embeds: [], reactions: []
  };
}
function xhr(opts) {
  const url = String(opts.url || '');
  const reply = (status, body) => { try { opts.onload({ status, responseText: JSON.stringify(body), responseHeaders: '' }); } catch (e) {} };
  let body = null; try { body = JSON.parse(opts.data || 'null'); } catch (e) {}
  if (/\/channels\/\d+\/messages/.test(url) && opts.method === 'GET') {
    const mAfter = /[?&]after=(\d+)/.exec(url);
    let list = inbox.slice();
    if (mAfter) { try { list = list.filter(x => BigInt(x.id) > BigInt(mAfter[1])); } catch (e) {} }
    list.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    return reply(200, list);
  }
  if (/\/channels\/\d+\/messages$/.test(url) && opts.method === 'POST') { posts.push({ url, body }); return reply(200, { id: 'm' + posts.length }); }
  if (/\/channels\/\d+\/typing$/.test(url)) return reply(200, {});
  if (/\/reactions\//.test(url)) return reply(200, {});
  if (/\/users\/@me$/.test(url) && opts.method === 'GET') return reply(200, { id: BOT, username: 'chloe', bot: true });
  if (/\/channels\/\d+$/.test(url) && opts.method === 'GET') return reply(200, { id: CH, type: 0, guild_id: '999000000000000000' });
  if (/\/applications\/@me$/.test(url)) return reply(200, { id: '111222333444555666' });
  return reply(404, { code: 10003, message: 'Unknown Channel' });
}
const gm = new Map([
  ['chloe:cfg:token', 'mock-token'], ['chloe:cfg:botUserId', BOT], ['chloe:cfg:channelId', CH],
  ['chloe:cfg:channels', [CH]], ['chloe:cfg:dmChannels', []], ['chloe:cfg:sendBudgetMs', 0],
  ['chloe:cfg:modList', [USER]]
]);
const fakeG = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'mockXhr', 'gmStore',
  'var GM_getValue=(key,d)=>gmStore.has(key)?gmStore.get(key):d, GM_setValue=(key,v)=>{gmStore.set(key,v);}, GM_deleteValue=(key)=>{gmStore.delete(key);}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=mockXhr, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
let api = null;
try { const made = make(fakeG, FakeSocket, later, clear, {}, xhr, gm); api = made.api; } catch (e) { ck('W0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
async function drainFor(predicate, budgetMs = 240000) {
  let spent = 0;
  while (!predicate() && spent < budgetMs) { await advance(3000); spent += 3000; }
  await settle();
}
function ackPosts() { return posts.filter(p => p.body && typeof p.body.content === 'string' && p.body.content.length); }
try {
  if (api) {
    // start the engine; let the first (startup) poll seed the cursor on an empty room
    let startDone = false, startRes = null;
    Promise.resolve(api.dispatch('start', {})).then(r => { startDone = true; startRes = r; }, e => { startDone = true; startRes = { ok: false, reason: String((e && e.message) || e) }; });
    await drainFor(() => startDone, 60000);
    ck('W1-start', startDone && startRes && startRes.ok !== false, 'start=' + JSON.stringify(startRes).slice(0, 200));
    await advance(30000); await settle();
    // W2 — the reported case: !chloe wordle (bare, no guess) must POST its board ack
    inbox.push(mkMsg('!chloe wordle'));
    await drainFor(() => ackPosts().some(p => /Wordle \d\d\/\d\d/.test(p.body.content)));
    const w2 = ackPosts().find(p => /Wordle \d\d\/\d\d/.test(p.body.content));
    ck('W2-chloe-wordle-posts', !!w2, 'posts=' + JSON.stringify(ackPosts().map(p => String(p.body.content).slice(0, 60))).slice(0, 400));
    // W3 — a guess posts the board including the guess row
    const before3 = ackPosts().length;
    inbox.push(mkMsg('!chloe wordle CRANE'));
    await drainFor(() => ackPosts().length > before3);
    const w3 = ackPosts().slice(before3).find(p => /CRANE/.test(p.body.content));
    ck('W3-chloe-wordle-guess-posts', !!w3, 'new=' + JSON.stringify(ackPosts().slice(before3).map(p => String(p.body.content).slice(0, 80))).slice(0, 400));
    // W4 — control: !chloe help posts too (help acks as an EMBED, not content —
    // count embed posts; if W4 passes but W2 failed, wordle-specific)
    const postsBefore4 = posts.length;
    inbox.push(mkMsg('!chloe help'));
    await drainFor(() => posts.slice(postsBefore4).some(p => p.body && p.body.embeds && p.body.embeds.length));
    ck('W4-chloe-help-posts', posts.slice(postsBefore4).some(p => p.body && p.body.embeds && p.body.embeds.length), 'new=' + JSON.stringify(posts.slice(postsBefore4).map(p => String((p.body && (p.body.content || (p.body.embeds && p.body.embeds[0] && p.body.embeds[0].title))) || '').slice(0, 60))).slice(0, 300));
    // W5 — bare-bang !wordle via chat posts
    const before5 = ackPosts().length;
    inbox.push(mkMsg('!wordle'));
    await drainFor(() => ackPosts().length > before5);
    ck('W5-bang-wordle-posts', ackPosts().length > before5, 'new=' + JSON.stringify(ackPosts().slice(before5).map(p => String(p.body.content).slice(0, 60))).slice(0, 300));
    // W6 — "@bot !chloe wordle" (user report: lands as a natural-language reply,
    // not a command — the leading <@bot> defeats prefix parsing)
    const before6 = ackPosts().length;
    inbox.push(mkMsg('<@' + BOT + '> !chloe wordle CRANE'));
    await drainFor(() => ackPosts().length > before6);
    const w6 = ackPosts().slice(before6).find(p => /CRANE/.test(p.body.content));
    ck('W6-mention-prefix-wordle-posts', !!w6, 'new=' + JSON.stringify(ackPosts().slice(before6).map(p => String(p.body.content).slice(0, 80))).slice(0, 400));
    try { await api.dispatch('stop', {}); } catch (e) {}
  }
} catch (e) { ck('W9-threw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
