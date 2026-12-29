// v189 — DM channels must be inside every queue line, and opening a DM must
// start polling it. Audit findings pinned here:
//  (1) Engine-opened DMs (cfg.openDM via sendDmText saves/game secrets and
//      image p.dm delivery) recorded the session but never started its
//      engine — replies in that DM were silently ignored until a restart.
//      Fix: engineOpenDM records + startDmEngine (targeted build+start).
//  (2) Cold inbound DMs (user messages the bot first) were undiscoverable:
//      gateway MESSAGE_CREATE only woke known engines. Fix:
//      gatewayMessageCreate enrolls unknown channels that REST-validates
//      as type-1 DMs from a human while dmReplies is on.
//  Engine lanes (reply queue with DM priority >=1000, paint queue) already
//  include DM engines (addressMode 'always' from buildEngine) — E-checks.
// Run: page_eval {path:"src/tests/dm-queue-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[dmqueue]', id, detail); } catch (e) {} } }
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
// ---- fake Discord (REST via GM xhr) + GM store -------------------------------
const BOT = '123000000000000000', PUB = '111111111111111111', DM1 = '222222222222222222',
  NEWDM = '333333333333333333', COLDDM = '444444444444444444', COLD2 = '666666666666666666',
  GUILDCH = '555555555555555555', HUMAN = '222222222222222221', NEWUSER = '777777777777777777', H2 = '888888888888888888';
const DMSET = new Set([DM1, NEWDM, COLDDM, COLD2]);
const pollHits = {}, chanGets = [];
function xhr(opts) {
  const url = String(opts.url || '');
  const reply = (status, body) => { try { opts.onload({ status, responseText: JSON.stringify(body), responseHeaders: '' }); } catch (e) {} };
  let m;
  if ((m = /\/channels\/(\d+)\/messages(?:\?|$)/.exec(url)) && opts.method === 'GET') { pollHits[m[1]] = (pollHits[m[1]] || 0) + 1; return reply(200, []); }
  if ((m = /\/channels\/(\d+)$/.exec(url)) && opts.method === 'GET') { chanGets.push(m[1]); return reply(200, { id: m[1], type: DMSET.has(m[1]) ? 1 : 0, guild_id: '999000000000000000' }); }
  if ((m = /\/users\/(\d+)$/.exec(url)) && opts.method === 'GET') return reply(200, { id: m[1], username: 'u' + m[1].slice(-1), bot: false });
  if (/\/users\/@me\/channels$/.test(url) && opts.method === 'POST') {
    let rec = ''; try { rec = (JSON.parse(opts.data || '{}').recipient_id) || ''; } catch (e) {}
    if (rec === NEWUSER) return reply(200, { id: NEWDM, type: 1 });
    return reply(400, { code: 50033, message: 'Invalid Recipient(s)' });
  }
  if (/\/channels\/\d+\/messages$/.test(url) && opts.method === 'POST') return reply(200, { id: 'm1' });
  return reply(404, { code: 10003, message: 'Unknown Channel' });
}
const gm = new Map([
  ['chloe:cfg:token', 'mock-token'], ['chloe:cfg:botUserId', BOT], ['chloe:cfg:channelId', PUB],
  ['chloe:cfg:channels', []], ['chloe:cfg:dmChannels', []],
  ['chloe:cfg:dmSessions', JSON.parse(JSON.stringify({ [DM1]: { user: HUMAN, name: 'human' } }))],
  ['chloe:cfg:sendBudgetMs', 0]
]);
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'mockXhr', 'gmStore',
  'var GM_getValue=(key,d)=>gmStore.has(key)?gmStore.get(key):d, GM_setValue=(key,v)=>{gmStore.set(key,v);}, GM_deleteValue=(key)=>{gmStore.delete(key);}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=mockXhr, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
let engine = null, api = null;
try { const made = make(fakeG, FakeSocket, later, clear, {}, xhr, gm); engine = made.engine; api = made.api; } catch (e) { ck('W0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
async function dop(cmd, args) {
  if (!api || typeof api.dispatch !== 'function') return { ok: false, reason: 'no dispatch' };
  let settled = false, out = null;
  Promise.resolve(api.dispatch(cmd, args)).then(r => { settled = true; out = r; }, e => { settled = true; out = { ok: false, reason: 'threw ' + ((e && e.message) || e) }; });
  for (let i = 0; i < 30 && !settled; i++) { await advance(1500); await settle(); }
  if (!settled) await settle();
  return out || { ok: false, reason: 'never settled' };
}
try {
  const seam = fakeG.__chloeDm;
  ck('W0-seams', !!(seam && typeof seam.engineOpenDM === 'function' && typeof seam.gatewayMessageCreate === 'function' && typeof seam.startDmEngine === 'function'), 'seam=' + (seam ? Object.keys(seam).join(',') : 'none'));
  // W1 — start: public + session-DM engines both poll
  const st1 = await dop('start', {});
  await advance(8000); await settle();
  ck('W1-start-polls-dm', !!(st1 && st1.ok) && (pollHits[PUB] || 0) > 0 && (pollHits[DM1] || 0) > 0, 'st1.ok=' + (st1 && st1.ok) + ' polls=' + JSON.stringify(pollHits));
  // W2 — engine-path openDM (the sendDmText/image-delivery route): session recorded AND engine started targetedly
  if (seam && typeof seam.engineOpenDM === 'function') {
    const dmId = await seam.engineOpenDM(NEWUSER);
    await settle(); await advance(8000); await settle();
    const lst = await dop('dm.list', {});
    const st2 = await dop('status', {});
    const run2 = (st2 && st2.value && st2.value.runningByChannel) || {};
    ck('W2-engineop-start', dmId === NEWDM && !!((lst.value || {}).sessions || {})[NEWDM] && run2[NEWDM] === true && run2[PUB] === true && (pollHits[NEWDM] || 0) > 0, 'dmId=' + dmId + ' run=' + JSON.stringify(run2) + ' polls=' + JSON.stringify(pollHits));
  } else { ck('W2-engineop-start', false, 'seam.engineOpenDM missing'); }
  // W3 — cold inbound DM via gateway hint: enrolls + polls
  if (seam && typeof seam.gatewayMessageCreate === 'function') {
    seam.gatewayMessageCreate({ channel_id: COLDDM, id: '999999999999999991', author: { id: H2, username: 'colduser' } });
    await settle(); await advance(8000); await settle();
    const lst3 = await dop('dm.list', {});
    ck('W3-cold-dm-enroll', !!((lst3.value || {}).sessions || {})[COLDDM] && (pollHits[COLDDM] || 0) > 0, 'sessions=' + JSON.stringify((lst3.value || {}).sessions || {}) + ' polls=' + JSON.stringify(pollHits));
    // W4 — unknown guild channel (REST type 0): not enrolled
    seam.gatewayMessageCreate({ channel_id: GUILDCH, id: '999999999999999992', author: { id: H2, username: 'colduser' } });
    await settle();
    const lst4 = await dop('dm.list', {});
    ck('W4-guild-not-enroll', !((lst4.value || {}).sessions || {})[GUILDCH], 'sessions=' + JSON.stringify((lst4.value || {}).sessions || {}));
    // W5 — cold DM from a BOT author: not enrolled
    seam.gatewayMessageCreate({ channel_id: COLD2, id: '999999999999999993', author: { id: '888888888888888889', username: 'somebot', bot: true } });
    await settle();
    const lst5 = await dop('dm.list', {});
    ck('W5-bot-not-enroll', !((lst5.value || {}).sessions || {})[COLD2], 'sessions=' + JSON.stringify((lst5.value || {}).sessions || {}));
  } else { ck('W3-cold-dm-enroll', false, 'seam.gatewayMessageCreate missing'); }
} catch (e) { ck('W0-no-throw', false, String((e && e.message) || e)); }

// ---- engine level: DM-config engine (isDM + addressMode 'always', as buildEngine makes it) ----
try {
  const data = new Map(), sends = [], imgSent = [], paintCalls = [], pris = [];
  let msgSeq = 700;
  const DME = '444444444444444444';
  let inbox = [];
  const mkE = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: DME, author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
  const eng = engine.createEngine({
    log: () => {},
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === DME && m.channel_id === DME && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: {
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => { return { ok: true, value: 'Mock DM reply.' }; },
      send: async (chId, text, opts) => { sends.push({ chId, text, to: opts && opts.replyTo }); return { id: '777' }; },
      canSend: (kind, pri) => { pris.push(pri || 0); return true; }, noteSend: () => {}, releaseSend: () => {},
      channelId: DME, botUserId: BOT, botName: 'chloe-bot', addressMode: 'always', isDM: true, chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      image: true, imageCooldownMs: 10, imageQueueMax: 5,
      paint: async (args) => { paintCalls.push(args); return { ok: true, value: 'data:image/png;base64,QUJD' }; },
      sendImage: async (cid, du, caption) => { imgSent.push({ cid: String(cid), caption: String(caption || '') }); return { id: '889' }; }
    }
  });
  engines[DME] = eng;
  async function drainN(get, target, tries = 80) { for (let i = 0; i < tries && get() < target; i++) { await advance(1000); await settle(); } }
  eng.start(); await settle();
  // E1 — plain DM message (no mention): queued, answered in-channel, DM priority claimed
  const m1 = mkE({ content: 'hello there, no mention at all' });
  inbox.push(m1); await drainN(() => sends.length, sends.length + 1);
  ck('E1-dm-text-reply', sends.length >= 1 && sends[sends.length - 1].chId === DME && sends[sends.length - 1].to === m1.id && pris.some(p => p >= 1000), 'sends=' + JSON.stringify(sends.slice(-2)) + ' pris=' + JSON.stringify(pris.slice(-4)));
  // E2 — image ask in DM: paint queue runs, image delivered to the DM channel
  inbox.push(mkE({ content: 'image a simple yellow star with a thick black outline' }));
  await drainN(() => imgSent.length, imgSent.length + 1);
  ck('E2-dm-image', paintCalls.length >= 1 && imgSent.length >= 1 && imgSent[imgSent.length - 1].cid === DME, 'paints=' + paintCalls.length + ' imgs=' + JSON.stringify(imgSent.slice(-2)));
  try { eng.stop(); } catch (e) {}
} catch (e) { ck('E0-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
