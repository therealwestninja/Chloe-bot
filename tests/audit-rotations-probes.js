// v181 audit rotations suite (R1 remainder, R4, R6, R8 from src/AUDIT.md).
// R1: poll-lane AI passes race cfg.passTimeoutMs (hanging beatFn settles to the canned
// fallback instead of stalling the lane; passTimeoutMs<=0 disables the wrap).
// R4: an edit-shaped ask with images off gets an honesty injection (no fake "done").
// R6: unstarted paint jobs persist across restart; stale ones drop.
// R8: a resumed pending reply restores its attachment refs (vision re-attaches).
// Run via page_eval {path:"src/tests/audit-rotations-probes.js"} after page_refresh.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0, msgSeq = 9000;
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
const sends = [], logs = [], paintCalls = [], imgSent = [], respondCtxs = [], userIndex = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || logs=' + JSON.stringify(logs.slice(-8)) + ' || paints=' + JSON.stringify(paintCalls.slice(-3)).slice(0, 600)); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

const bot = '123';
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: fields.channel_id || '940', author: { id: '456', username: 'therealwestninja' }, content: 'hello', type: 0, mentions: [] }, fields);
const mockPaint = async (args) => { paintCalls.push(args); return { ok: true, value: 'data:image/png;base64,QUJD' }; };
const mockSendImage = async (cid, du, caption) => { imgSent.push({ cid: String(cid), caption: String(caption || '') }); return { id: '889' }; };
function makeEngine(chan, extraCfg) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => { data.set(k, v); if (String(k).indexOf('u:') === 0 && !userIndex.includes(k.slice(2))) userIndex.push(k.slice(2)); }, del: async k => data.delete(k), listIndex: async () => userIndex.slice(), setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async (ctx) => { respondCtxs.push(ctx); return { ok: true, value: 'Mock text reply.' }; },
      send: async (_ch, text, opts) => { sends.push({ text, to: opts && opts.replyTo }); return { id: '777' }; },
      channelId: chan, botUserId: bot, botName: 'chloe-bot', addressMode: 'both', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      imageCooldownMs: 10, imageQueueMax: 5
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
async function drainForImages(target, tries = 90) { for (let i = 0; i < tries && imgSent.length < target; i++) { await advance(1000); } await settle(); }
async function drainForSends(target, tries = 60) { for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); } await settle(); }

// ---------- R1: hanging beatFn races passTimeoutMs -> canned fallback ----------
// runBeatNow only marks the beat due; the next poll tick (30s fake) fires it.
{
  let beatCalled = false;
  const e = makeEngine('941', {
    passTimeoutMs: 1200, pollIntervalMs: 1000, greetSettleMs: 0,
    beats: [{ id: 'otters', prompt: 'Say a line about otters', texts: ['canned otter line'], intervalMs: 3600000 }],
    beatFn: () => { beatCalled = true; return new Promise(() => {}); },   // panel stall: never settles
  });
  e.start(); await settle();
  inbox.push(mk({ channel_id: '941', content: 'otters are the best animals, change my mind' }));
  inbox.push(mk({ channel_id: '941', content: 'especially the little hand-holding thing' }));
  const sendBase = sends.length;
  await e.runBeatNow('otters'); await settle();
  for (let i = 0; i < 90 && !logs.some(l => l.indexOf('[chloe.pass] beatFn timed out') >= 0); i++) await advance(1000);
  check('R1 hanging beatFn was invoked on the poll', beatCalled === true);
  check('R1 hanging beatFn settles at passTimeoutMs (no lane stall)', logs.some(l => l.indexOf('[chloe.pass] beatFn timed out') >= 0));
  check('R1 canned beat text delivered after timeout', sends.slice(sendBase).length >= 1 && sends.slice(sendBase).some(s => String(s.text || '').length > 0));
  e.stop(); await settle();
}
// ---------- R1 knob: passTimeoutMs<=0 disables the wrap ----------
{
  let beatCalled = false;
  const e = makeEngine('942', {
    passTimeoutMs: 0, pollIntervalMs: 1000, greetSettleMs: 0,
    beats: [{ id: 'otters', prompt: 'Say a line about otters', texts: ['canned otter line'], intervalMs: 3600000 }],
    beatFn: () => { beatCalled = true; return new Promise(() => {}); },
  });
  e.start(); await settle();
  inbox.push(mk({ channel_id: '942', content: 'otters are the best animals, change my mind' }));
  const sendBase = sends.length;
  const logBase = logs.length;
  await e.runBeatNow('otters'); await settle();
  for (let i = 0; i < 50 && !beatCalled; i++) await advance(1000);
  await advance(10000);
  // (a later fire can still deliver canned text via the assembleContext-failure catch, so the
  // knob assertion is: beatFn invoked, hanging, and NO pass-race timeout fired in THIS engine)
  check('R1 passTimeoutMs=0 disables the race (hang stays hang)', beatCalled === true && !logs.slice(logBase).some(l => l.indexOf('[chloe.pass] beatFn timed out') >= 0));
  e.stop(); await settle();
}

// ---------- R6: paint queue persists across restart; stale jobs drop ----------
{
  data.set('paintqueue:943', [
    { messageId: 'm1', authorId: '456', authorName: 'therealwestninja', prompt: 'a restored lighthouse', resolution: '1024x1024', dm: false, at: now },
    { messageId: 'm2', authorId: '456', authorName: 'therealwestninja', prompt: 'stale job should drop', resolution: '1024x1024', dm: false, at: now - 7200000 },
  ]);
  const e = makeEngine('943', { image: true, paint: mockPaint, sendImage: mockSendImage, imageMemory: true, paintQueueMaxAgeMs: 3600000 });
  const before = paintCalls.length;
  e.start(); await settle();
  await drainForImages(imgSent.length + 1);
  check('R6 fresh queued paint restored + painted after restart', paintCalls.length > before && String(paintCalls[paintCalls.length - 1].prompt).indexOf('restored lighthouse') >= 0);
  check('R6 stale queued paint dropped (age cap)', !paintCalls.slice(before).some(c => String(c.prompt).indexOf('stale job') >= 0));
  e.stop(); await settle();
}

// ---------- R4: edit-shaped ask, images off -> honesty injection ----------
{
  // engine A paints (records lastImage on the partition in the shared store)
  const a = makeEngine('944', { image: true, paint: mockPaint, sendImage: mockSendImage, imageMemory: true });
  a.start(); await settle();
  const imgBase = imgSent.length;
  inbox.push(mk({ channel_id: '944', content: '<@' + bot + '> image a simple yellow star', mentions: [{ id: bot }] }));
  await drainForImages(imgBase + 1);
  check('R4 setup: image painted + recorded', imgSent.length > imgBase);
  a.stop(); await settle();
  // engine B: same channel/store, images OFF (no paint hook) but memory on
  respondCtxs.length = 0;
  const b = makeEngine('944', { imageMemory: true });
  b.start(); await settle();
  const sendBase = sends.length;
  inbox.push(mk({ channel_id: '944', content: 'chloe, refine it for me. really make it pop, bright and bold', mentions: [] }));
  await drainForSends(sendBase + 1);
  const ctx = respondCtxs[respondCtxs.length - 1];
  check('R4 honesty note seeded when edit lane unavailable', !!ctx && Array.isArray(ctx.injections) && ctx.injections.some(t => String(t).indexOf('Honesty note') === 0 && String(t).indexOf('do NOT claim you edited') > 0));
  b.stop(); await settle();
}

// ---------- R8: resumed pending reply restores attachment refs ----------
{
  const targetId = mk({ channel_id: '945' }).id;
  data.set('pending-reply:945', {
    messageId: targetId, authorId: '456', authorName: 'therealwestninja',
    content: 'what do you think of this photo?', at: now, priority: 0, runId: 'dead',
    attachImageRef: { url: 'https://cdn.example/photo.png', filename: 'photo.png' },
    refAttachImageRef: null, refContent: '',
  });
  respondCtxs.length = 0;
  const e = makeEngine('945', {
    replyResume: true,
    recentFetch: async () => [],
    fetchAttachmentImage: async () => 'data:image/png;base64,QUJD',
  });
  e.start(); await settle();
  const sendBase = sends.length;
  await drainForSends(sendBase + 1);
  const ctx = respondCtxs[respondCtxs.length - 1];
  check('R8 resumed reply re-attaches the posted image (vision ref restored)', !!ctx && Array.isArray(ctx.linkImages) && ctx.linkImages.length >= 1 && ctx.linkImages[0].kind === 'attachment');
  e.stop(); await settle();
}

// ---------- v182 (reported live failure): seed fires for EVERY unavailable reason ----------
// The v181 seed reused parseImageEdit, which itself gates on imageMemory/lastImage/window —
// so with memory off (the default) NO seed fired and the model improvised a witty text reply
// to "chloe, refine it for me. really make it pop..." instead of painting or declining honestly.
{
  const pure = makeEngine('946', { imageMemory: false });
  check('v182 looksLikeImageEdit is gates-free (memory off still shapes)', typeof pure.looksLikeImageEdit === 'function'
    && !!pure.looksLikeImageEdit('chloe, refine it for me. really make it pop, bright and bold, but keep the heavy black outlines and pixelated look')
    && pure.parseImageEdit('chloe, refine it for me. really make it pop', { prompt: 'x', at: now }, now) === null);
  pure.stop(); await settle();
}
{
  // memory OFF, images ON: star paints but is never recorded -> refine cannot target it
  const e = makeEngine('947', { image: true, paint: mockPaint, sendImage: mockSendImage, imageMemory: false });
  e.start(); await settle();
  const imgBase = imgSent.length;
  inbox.push(mk({ channel_id: '947', content: '<@' + bot + '> image a simple yellow star', mentions: [{ id: bot }] }));
  await drainForImages(imgBase + 1);
  check('v182 setup: star painted with memory off', imgSent.length > imgBase);
  respondCtxs.length = 0;
  const sendBase = sends.length;
  const paintsBefore = paintCalls.length;
  inbox.push(mk({ channel_id: '947', content: 'chloe, refine it for me. really make it pop, bright and bold, but keep the heavy black outlines and pixelated look' }));
  await drainForSends(sendBase + 1);
  const ctx = respondCtxs[respondCtxs.length - 1];
  check('v182 memory-off refine seeds honesty (no paint, no fake done)', paintCalls.length === paintsBefore
    && !!ctx && Array.isArray(ctx.injections) && ctx.injections.some(t => String(t).indexOf('Honesty note') === 0 && String(t).indexOf('image memory is off') > 0 && String(t).indexOf('do NOT claim you edited') > 0));
  e.stop(); await settle();
}
{
  // memory ON but the 10-minute edit window has expired
  const e = makeEngine('948', { image: true, paint: mockPaint, sendImage: mockSendImage, imageMemory: true });
  e.start(); await settle();
  const imgBase = imgSent.length;
  inbox.push(mk({ channel_id: '948', content: '<@' + bot + '> image a simple yellow star', mentions: [{ id: bot }] }));
  await drainForImages(imgBase + 1);
  await advance(700000);   // past imageEditWindowMs (600000)
  respondCtxs.length = 0;
  const sendBase = sends.length;
  inbox.push(mk({ channel_id: '948', content: 'chloe, refine it for me. really make it pop' }));
  await drainForSends(sendBase + 1);
  const ctx = respondCtxs[respondCtxs.length - 1];
  check('v182 window-expired refine seeds honesty (too old)', !!ctx && Array.isArray(ctx.injections) && ctx.injections.some(t => String(t).indexOf('too old to edit') > 0));
  e.stop(); await settle();
}

// ---------- v183: pass-race must NOT log a timeout when the pass already won ----------
{
  const e = makeEngine('949', {
    passTimeoutMs: 1200, pollIntervalMs: 1000, greetSettleMs: 0,
    beats: [{ id: 'otters', prompt: 'Say a line about otters', texts: ['canned otter line'], intervalMs: 3600000 }],
    beatFn: async () => ({ ok: true, value: 'a real otter line' }),
  });
  e.start(); await settle();
  inbox.push(mk({ channel_id: '949', content: 'otters are the best animals, change my mind' }));
  const logBase = logs.length;
  await e.runBeatNow('otters'); await settle();
  for (let i = 0; i < 50 && !logs.slice(logBase).some(l => l.indexOf('[chloe.beat]') >= 0); i++) await advance(1000);
  await advance(4000);   // let the 45s... 1200ms race timer fire (it must stay silent on a win)
  check('v183R1 healthy pass delivers + no false timeout warning after the race timer fires',
    sends.some(s => String(s.text).indexOf('real otter line') >= 0)
    && !logs.slice(logBase).some(l => l.indexOf('[chloe.pass] beatFn timed out') >= 0));
  e.stop(); await settle();
}

return checks.length + '/' + checks.length + ' audit-rotations checks: ' + checks.join(' | ');
