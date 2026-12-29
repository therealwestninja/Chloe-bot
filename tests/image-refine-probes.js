// v179 regression: the reported image-refine freeze.
// Sequence under test (verbatim from the report): "@chloe-bot image a simple
// lopsided, yellow star..." -> bot offers "want me to refine that?" -> user:
// "chloe, refine it for me. really make it pop, bright and bold, but keep the
// heavy black outlines and pixelated look" -> bot froze (needed restart) and,
// after a forced poll, answered with an unrelated ambient line.
// Run via page_eval {path:"src/tests/image-refine-probes.js"} after page_refresh.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0, msgSeq = 5000;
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
  now = end; await settle();
};
const sends = [], logs = [], paintCalls = [], imgSent = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || logs=' + JSON.stringify(logs.slice(-8)) + ' || paints=' + JSON.stringify(paintCalls.slice(-3)).slice(0, 700)); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

const bot = '123';
const ASK = '<@' + bot + '> image a simple lopsided, yellow star, thick jageded pixel black outline. Simple stark white background. Impact-font black text with a white border reads: "you tried"';
const REFINE = 'chloe, refine it for me. really make it pop, bright and bold, but keep the heavy black outlines and pixelated look';
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: fields.channel_id || '900', author: { id: '456', username: 'therealwestninja' }, content: 'hello', type: 0, mentions: [] }, fields);
let editImpl = null;
const mockPaint = async (args) => { paintCalls.push(args); return { ok: true, value: 'data:image/png;base64,QUJD' }; };
const mockSendImage = async (cid, du, caption) => { imgSent.push({ cid: String(cid), caption: String(caption || '') }); return { id: '889' }; };
const mockEdit = async (ctx) => { if (editImpl) return editImpl(ctx); return { ok: true, value: 'EDITED PROMPT: ' + ctx.prev + ', ' + ctx.request }; };
function makeEngine(chan, extraCfg) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => ({ ok: true, value: 'Mock text reply.' }),
      send: async (_ch, text, opts) => { sends.push({ text, to: opts && opts.replyTo }); return { id: '777' }; },
      channelId: chan, botUserId: bot, botName: 'chloe-bot', addressMode: 'both', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      image: true, paint: mockPaint, sendImage: mockSendImage, editPrompt: mockEdit, imageCooldownMs: 10, imageQueueMax: 5
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
async function drainForImages(target, tries = 90) { for (let i = 0; i < tries && imgSent.length < target; i++) { await advance(1000); } await settle(); }
async function drainForSends(target, tries = 60) { for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); } await settle(); }

// ---------- pure helpers ----------
const pure = makeEngine('910', { imageMemory: true });
check('parseImageEdit matches the reported refine sentence', typeof pure.parseImageEdit === 'function'
  && !!pure.parseImageEdit(REFINE, { prompt: 'a yellow star', at: now }, now));
check('parseImageEdit bare refine lead-in (v179)', !!pure.parseImageEdit('refine please', { prompt: 'a yellow star', at: now }, now));
check('parseImageEdit rejects a fresh subject', pure.parseImageEdit('make a dragon', { prompt: 'a yellow star', at: now }, now) === null);
check('buildEditedPrompt folds the reported change in', (() => {
  const b = pure.buildEditedPrompt('a lopsided yellow star, thick pixel black outline, stark white background', REFINE);
  return b.prompt.indexOf('pixelated look') > 0 && b.prompt.indexOf('lopsided yellow star') > 0;
})());
pure.stop(); await settle();

// ---------- S1: both mode, memory ON, offer ON, healthy rewrite ----------
{
  const e = makeEngine('911', { imageMemory: true, imageEnhanceOffer: true });
  e.start(); await settle();
  inbox.push(mk({ channel_id: '911', content: ASK, mentions: [{ id: bot }] }));
  await drainForImages(1);
  check('S1 star image delivered with the asked prompt', imgSent.length >= 1 && paintCalls.length >= 1 && String(paintCalls[0].prompt).indexOf('you tried') > 0);
  await advance(3000);
  for (let i = 0; i < 30 && !sends.some(s => s.text.indexOf('want me to refine that') >= 0); i++) { await advance(1000); }
  check('S1 refine offer fires (memory on)', sends.some(s => s.text.indexOf('want me to refine that') >= 0));
  const paintsBefore = paintCalls.length;
  inbox.push(mk({ channel_id: '911', content: REFINE }));
  await drainForImages(2);
  check('S1 refine follow-up paints the AI-edited prompt', paintCalls.length > paintsBefore && String(paintCalls[paintCalls.length - 1].prompt).indexOf('EDITED PROMPT') === 0);
  e.stop(); await settle();
}

// ---------- S2: memory OFF + offer ON: no false promise ----------
{
  const e = makeEngine('912', { imageMemory: false, imageEnhanceOffer: true });
  e.start(); await settle();
  const imgBase = imgSent.length, sendBase = sends.length;
  inbox.push(mk({ channel_id: '912', content: ASK, mentions: [{ id: bot }] }));
  await drainForImages(imgBase + 1);
  await advance(3000);
  check('S2 no refine offer when image memory is off (v179 gate)', !sends.slice(sendBase).some(s => s.text.indexOf('want me to refine that') >= 0));
  const paintsBefore = paintCalls.length;
  inbox.push(mk({ channel_id: '912', content: REFINE }));
  await drainForSends(sends.length + 1);
  await advance(5000);
  check('S2 refine follow-up falls to the text lane, no paint', paintCalls.length === paintsBefore && sends[sends.length - 1].text === 'Mock text reply.');
  e.stop(); await settle();
}

// ---------- S3: mention-only mode: name-led refine still edits ----------
{
  const e = makeEngine('913', { addressMode: 'mention', imageMemory: true, imageEnhanceOffer: true });
  e.start(); await settle();
  const imgBase = imgSent.length;
  inbox.push(mk({ channel_id: '913', content: ASK, mentions: [{ id: bot }] }));
  await drainForImages(imgBase + 1);
  await advance(3000);
  const paintsBefore = paintCalls.length;
  inbox.push(mk({ channel_id: '913', content: REFINE }));
  await drainForImages(imgBase + 2);
  check('S3 mention-mode name-led refine paints the edit (v179)', paintCalls.length > paintsBefore && String(paintCalls[paintCalls.length - 1].prompt).indexOf('EDITED PROMPT') === 0);
  e.stop(); await settle();
}

// ---------- S4: editPrompt NEVER resolves: poll must not wedge; timeout falls back ----------
{
  editImpl = () => new Promise(() => {});   // panel stall: never settles
  const e = makeEngine('914', { imageMemory: true, imageEnhanceOffer: true });
  e.start(); await settle();
  const imgBase = imgSent.length;
  inbox.push(mk({ channel_id: '914', content: ASK, mentions: [{ id: bot }] }));
  await drainForImages(imgBase + 1);
  await advance(3000);
  const paintsBefore = paintCalls.length, sendBase = sends.length;
  inbox.push(mk({ channel_id: '914', content: REFINE }));
  await advance(5000);
  check('S4 no paint yet while the rewrite is stalled (and none expected instantly)', paintCalls.length === paintsBefore);
  // the poll loop must still answer a later message while the rewrite hangs
  inbox.push(mk({ channel_id: '914', content: '<@' + bot + '> hello, are you alive?', mentions: [{ id: bot }] }));
  await drainForSends(sendBase + 1);
  check('S4 later message answered while rewrite stalls (no wedge)', sends.length > sendBase);
  // past the 20s race bound the deterministic fallback paints the edit
  await drainForImages(imgBase + 2, 90);
  const fb = paintCalls[paintCalls.length - 1] || {};
  check('S4 timeout fallback paints a deterministic edit', paintCalls.length > paintsBefore
    && String(fb.prompt).indexOf('you tried') > 0 && String(fb.prompt).indexOf('EDITED PROMPT') < 0);
  editImpl = null;
  e.stop(); await settle();
}

return { version: api.getVersion(), checks };
