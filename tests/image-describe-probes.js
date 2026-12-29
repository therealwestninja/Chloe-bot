// v196 — "Whats in this image" + Pikachu attachment PAINTED the sentence as a
// prompt ("anime artwork featuring whats in this image…") instead of answering
// with vision. Root cause: parseImageRequest's hasNoun path claims ANY addressed
// message containing image/picture/photo — including describe/question asks —
// and the paint lane supersedes the text reply before vision attach can run.
// RED-first on 195: D1 = the reported case (no paint; reply lane; ctx carries
// the attachment image). D2 legit draw still paints. D3 describe+attachment.
// Run: page_eval {path:"src/tests/image-describe-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[imgdesc]', id, detail); } catch (e) {} } }
let now = Date.now(), seq = 0, msgSeq = 11000;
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
const DATAURL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const sends = [], paints = [], images = [], respondCtxs = [], logs = [];
let inbox = [];
function mk(content, fields) {
  return Object.assign({
    id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '991',
    author: { id: '456', username: 'Mod' }, content: content, type: 0,
    timestamp: new Date(now).toISOString(), mentions: [], attachments: []
  }, fields || {});
}
const PIKACHU = [{ filename: 'pikachu.png', content_type: 'image/png', size: 4321, url: 'https://cdn.discordapp.com/attachments/1/2/pikachu.png' }];
const storeMap = new Map();
const eng = engine.createEngine({
  log: (...a) => logs.push(a.join(' ')),
  clock: { now: () => now },
  store: { get: async k => storeMap.get(k), set: async (k, v) => storeMap.set(k, v), del: async k => storeMap.delete(k), listIndex: async () => [], setIndex: async () => {} },
  transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === '991' && m.channel_id === '991' && (!cursor || BigInt(m.id) > BigInt(cursor))) },
  config: {
    defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0, imageCooldownMs: 0,
    respond: async (ctx) => { respondCtxs.push(ctx); return { ok: true, value: 'That is Pikachu, the yellow electric mouse.' }; },
    paint: async (req) => { paints.push(req); return { ok: true, value: DATAURL }; },
    sendImage: async (cid, du, caption) => { images.push({ du: String(du || '').slice(0, 30), caption: String(caption || '') }); return { id: 'img1' }; },
    send: async (_ch, text, opts) => { sends.push({ text: String(text), to: opts && opts.replyTo }); return { id: '777' }; },
    fetchAttachmentImage: async (url) => DATAURL,
    fetchLinkImage: async (url) => DATAURL,
    describeImage: async () => ({ ok: true, value: 'a yellow cartoon mouse character' }),
    channelId: '991', botUserId: BOT, addressMode: 'mention', chanRemember: false,
    pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: false,
    modList: ['456'], image: true
  }
});
async function drainFor(predicate, budgetMs = 240000) {
  let spent = 0;
  while (!predicate() && spent < budgetMs) { await advance(5000); spent += 5000; }
  await settle();
}
try {
  eng.start(); await settle();
  await advance(30000); await settle();   // first poll seeds the cursor on an empty room
  // D1 — the reported case: describe-ask + image attachment
  inbox.push(mk('<@123> Whats in this image', { attachments: PIKACHU }));
  await drainFor(() => sends.some(s => /Pikachu/.test(s.text)) || paints.length > 0);
  const d1Ctx = respondCtxs[respondCtxs.length - 1];
  ck('D1-describe-ask-answers-with-vision', paints.length === 0 && sends.some(s => /Pikachu/.test(s.text)) && d1Ctx && Array.isArray(d1Ctx.linkImages) && d1Ctx.linkImages.length > 0 && d1Ctx.linkImages[0].kind === 'attachment',
    'paints=' + JSON.stringify(paints.map(p => p.prompt)).slice(0, 200) + ' sends=' + JSON.stringify(sends.map(s => s.text.slice(0, 60))).slice(0, 300) + ' ctxImgs=' + JSON.stringify(d1Ctx && d1Ctx.linkImages && d1Ctx.linkImages.map(i => i.kind)));
  // D2 — control: a legit draw ask still paints
  const paintsBefore2 = paints.length;
  inbox.push(mk('<@123> draw a picture of a dragon over a castle'));
  await drainFor(() => paints.length > paintsBefore2);
  ck('D2-legit-draw-still-paints', paints.length > paintsBefore2 && /dragon/.test(paints[paints.length - 1].prompt),
    'paints=' + JSON.stringify(paints.map(p => p.prompt)).slice(0, 250));
  // D3 — describe phrasing + attachment -> vision answer, no paint
  const paintsBefore3 = paints.length;
  inbox.push(mk('<@123> describe this photo please', { attachments: PIKACHU }));
  await drainFor(() => paints.length > paintsBefore3 || sends.filter(s => /Pikachu/.test(s.text)).length >= 2);
  const d3Ctx = respondCtxs[respondCtxs.length - 1];
  ck('D3-describe-please-answers-with-vision', paints.length === paintsBefore3 && d3Ctx && d3Ctx.linkImages && d3Ctx.linkImages.length > 0,
    'paints=' + JSON.stringify(paints.slice(paintsBefore3).map(p => p.prompt)).slice(0, 200) + ' ctxImgs=' + JSON.stringify(d3Ctx && d3Ctx.linkImages && d3Ctx.linkImages.map(i => i.kind)));
  eng.stop();
} catch (e) { ck('D9-threw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { version: api.getVersion(), pass, checks };
