// v190 — reactions shakedown (all Discord reaction lanes).
// Reported: "pinning a reaction 📌 in a DM isn't making the bot respond with
// its instructed personality." Findings pinned here:
//  R1/R2 anchor: 📌 anchoring required a MOD reactor — impossible for the
//    DM counterpart (usually not a mod), so DM persona notes never applied.
//    Fix: in DM engines any human reactor anchors (public stays mod-only).
//  R3 summon: 📌 never summoned anywhere; 🗣️ matching was VS16-exact.
//    Fix: 📌 joins the default summon set; emoji compare normalizes VS16.
//  R4 affect: positive-affect nudge re-fired on every sweep (no dedup).
//  R5 tally: DM significance used the GUILD member count → unreachable.
//  R6/R7/R8/R9: karma/starboard/proc/poll-tally compares were VS16-exact.
// Run: page_eval {path:"src/tests/reactions-shakedown-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0, msgSeq = 900;
const timers = new Map(), checks = [];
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
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[react]', id, detail); } catch (e) {} } }
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
let engine = null;
try { engine = make(fakeG, FakeSocket, later, clear, engines).engine; } catch (e) { ck('boot', false, 'boot threw: ' + ((e && e.message) || e)); }
const BOT = '123', USER = '456', MOD = '789';
const HEART_VS = '❤️', HEART = '❤', PIN = '📌', SPEAK = '🗣️', SPEAK_NV = '🗣', BANG = '❗', STAR = '⭐';
let reactors = [], ballotMsg = null;
function makeEngine(chan, extraCfg, storeMap) {
  const data = storeMap || new Map();
  const cap = { sends: [], embeds: [], edits: [], dels: [], reacts: [], ctxs: [], logs: [], inbox: [] };
  const e = engine.createEngine({
    log: (...a) => cap.logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => cap.inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      channelId: chan, botUserId: BOT, botName: 'chloe-bot', addressMode: 'both', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: [MOD],
      respond: async (ctx) => { cap.ctxs.push(ctx); return { ok: true, value: 'Mock reply.' }; },
      send: async (cid, text, opts) => { cap.sends.push({ cid: String(cid), text, to: opts && opts.replyTo }); return { id: '777' }; },
      sendEmbed: async (cid, em) => { cap.embeds.push({ cid: String(cid), em }); return { id: '555000111' }; },
      editEmbed: async (cid, mid, em) => { cap.edits.push({ cid: String(cid), mid: String(mid) }); return { id: mid }; },
      deleteMessage: async (cid, mid) => { cap.dels.push({ cid: String(cid), mid: String(mid) }); return {}; },
      react: async (cid, mid, em) => { cap.reacts.push({ cid: String(cid), mid: String(mid), em }); return {}; },
      fetchMessage: async () => ballotMsg,
      reactionUsers: async () => reactors,
      recentFetch: async () => cap.inbox.slice()
    }, extraCfg || {})
  });
  engines[chan] = e;
  e.__cap = cap; e.__data = data;
  return e;
}
const mk = (chan, fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: chan, author: { id: USER, username: 'Test' }, content: 'hello', type: 0, mentions: [], timestamp: new Date(now).toISOString() }, fields);
const rx = (name, count) => [{ emoji: { name }, count: count || 1 }];
try {
  // ---------- R1/R2: persona anchoring ----------
  {
    const dm = makeEngine('dm1', { isDM: true, addressMode: 'always', modList: [] });
    const instr = mk('dm1', { content: 'talk like a pirate, say arr a lot', reactions: rx(PIN, 1) });
    reactors = [{ id: USER, username: 'Test' }];
    const r1 = await dm.anchorSweep(async () => [instr], async () => reactors);
    const note = await dm.getPersonaNote();
    ck('R1-dm-anchor-nonmod', r1.changed === true && !!(note && /pirate/.test(note.text)), 'r1=' + JSON.stringify(r1) + ' note=' + JSON.stringify(note));
    // R2 — anchored note actually rides the DM reply context
    dm.start(); dm.__cap.inbox.push(mk('dm1', { content: 'hi there' }));
    for (let i = 0; i < 60 && !dm.__cap.sends.length; i++) { await advance(1000); await settle(); }
    const ctxBlob = JSON.stringify(dm.__cap.ctxs);
    ck('R2-dm-anchor-in-reply', dm.__cap.sends.length >= 1 && /pirate/.test(ctxBlob), 'sends=' + dm.__cap.sends.length + ' ctxHasPirate=' + /pirate/.test(ctxBlob));
    dm.stop(); await settle();
  }
  {
    const pub = makeEngine('pub1', {});
    const instr = mk('pub1', { content: 'talk like a pirate, say arr a lot', reactions: rx(PIN, 1) });
    reactors = [{ id: USER, username: 'Test' }];
    const r1b = await pub.anchorSweep(async () => [instr], async () => reactors);
    ck('R1b-public-anchor-nonmod-denied', r1b.changed === false, JSON.stringify(r1b));
    reactors = [{ id: MOD, username: 'Mod' }];
    const r1c = await pub.anchorSweep(async () => [instr], async () => reactors);
    ck('R1c-public-anchor-mod', r1c.changed === true, JSON.stringify(r1c));
    pub.stop(); await settle();
  }
  // ---------- R3: summon (VS16 normalization + 📌) ----------
  {
    const dm = makeEngine('dm2', { isDM: true, addressMode: 'always', reactionSummon: true, modList: [] });
    reactors = [{ id: USER, username: 'Test' }];
    const s1 = mk('dm2', { content: 'summon me please', reactions: rx(SPEAK_NV, 1) });
    const q1 = await dm.summonCheckReactions(s1);
    ck('R3a-summon-speak-novS16', q1 === USER, 'q1=' + q1);
    const s2 = mk('dm2', { content: 'again please', reactions: rx(BANG, 1) });
    const q2 = await dm.summonCheckReactions(s2);
    ck('R3b-summon-bang', q2 === USER, 'q2=' + q2);
    const s3 = mk('dm2', { content: 'pin summon', reactions: rx(PIN, 1) });
    const q3 = await dm.summonCheckReactions(s3);
    ck('R3c-summon-pin', q3 === USER, 'q3=' + q3 + ' (📌 joins default summon set)');
    const s4 = mk('dm2', { content: 'heart should not summon', reactions: rx(HEART_VS, 1) });
    const q4 = await dm.summonCheckReactions(s4);
    ck('R3d-heart-no-summon', q4 == null, 'q4=' + q4);
    dm.stop(); await settle();
  }
  // ---------- R4: feedback VS16 + affect dedup ----------
  {
    const eA = makeEngine('fb1', { feedbackLearning: true, ownAffect: true });
    const botMsg = mk('fb1', { author: { id: BOT, username: 'chloe-bot' }, content: 'a short reply', reactions: rx(HEART, 1) });
    await eA.processMessageReactions(botMsg); await settle();
    await eA.processMessageReactions(botMsg); await settle();
    const fb = eA.__data.get('feedback:fb1');
    const fbN = fb && fb.len && fb.len.short ? fb.len.short.n : 0;
    ck('R4a-feedback-novS16-once', fbN === 1, 'fb=' + JSON.stringify(fb));
    const af1 = (eA.__data.get('affect:fb1') || {}).warmth || 0;
    const eB = makeEngine('fb2', { feedbackLearning: true, ownAffect: true });
    const botMsg2 = mk('fb2', { author: { id: BOT, username: 'chloe-bot' }, content: 'a short reply', reactions: rx(HEART, 1) });
    await eB.processMessageReactions(botMsg2); await settle();
    await eB.processMessageReactions(botMsg2); await settle();
    await eB.processMessageReactions(botMsg2); await settle();
    const af3 = (eB.__data.get('affect:fb2') || {}).warmth || 0;
    ck('R4b-affect-dedup', Math.abs(af1 - af3) < 1e-9 && af1 > 0, 'warmth1=' + af1 + ' warmth3=' + af3);
    eA.stop(); eB.stop(); await settle();
  }
  // ---------- R5: tally threshold in DM (guild-sized member count must not apply) ----------
  {
    const dm = makeEngine('dm3', { isDM: true, addressMode: 'always', serverMemberCount: 5000 });
    const m = mk('dm3', { content: 'a message worth tallying', reactions: rx(STAR, 2) });
    await dm.processMessageReactions(m); await settle();
    const top = await dm.topReactions(5);
    ck('R5-dm-tally-floor', top.some(t => t.label === STAR), 'top=' + JSON.stringify(top));
    dm.stop(); await settle();
  }
  // ---------- R6: karma VS16 ----------
  {
    const e = makeEngine('k1', { karma: { on: true, add: [HEART_VS], del: [], block: [] } });
    const m = mk('k1', { reactions: rx(HEART, 1) });
    await e.processMessageReactions(m); await settle();
    const sc = await e.karmaScore(USER);
    ck('R6-karma-novS16', sc === 1, 'score=' + sc);
    e.stop(); await settle();
  }
  // ---------- R7: starboard VS16 ----------
  {
    const e = makeEngine('sb1', { starboard: { channel: '555000999', threshold: 2, emote: HEART_VS, karmaGain: 0 } });
    const m = mk('sb1', { content: 'starboard this please', reactions: rx(HEART, 2) });
    await e.processMessageReactions(m); await settle();
    ck('R7-starboard-novS16', e.__cap.embeds.length >= 1 && e.__cap.embeds[0].cid === '555000999', 'embeds=' + JSON.stringify(e.__cap.embeds.slice(0, 1)));
    e.stop(); await settle();
  }
  // ---------- R8: procedural mode VS16 ----------
  {
    const e = makeEngine('pr1', { proceduralModes: true, procRules: [{ emoji: HEART_VS, mode: 'pirate mode', durationMs: 60000 }] });
    reactors = [{ id: MOD, username: 'Mod' }];
    const m = mk('pr1', { reactions: rx(HEART, 1) });
    await e.processMessageReactions(m); await settle();
    const mode = typeof e.getProcMode === 'function' ? await e.getProcMode() : null;
    ck('R8-proc-novS16', !!(mode && /pirate/.test(mode.mode)) || e.__cap.logs.some(l => l.indexOf('[chloe.proc]') >= 0), 'mode=' + JSON.stringify(mode) + ' logs=' + JSON.stringify(e.__cap.logs.slice(-3)));
    e.stop(); await settle();
  }
  // ---------- R9: reaction-poll tally VS16 ----------
  {
    const e = makeEngine('pl1', {});
    ballotMsg = mk('pl1', { author: { id: BOT, username: 'chloe-bot' }, reactions: [{ emoji: { name: '1⃣' }, count: 3, me: true }, { emoji: { name: '2️⃣' }, count: 1, me: true }] });
    const created = await e.pollCreate('best?', ['alpha', 'beta']);
    await settle();
    const closed = await e.pollClose('manual');
    const ack = String(((closed && closed.embed) || {}).description || (closed && closed.ack) || '');
    ck('R9-poll-tally-novS16', created.ack == null && /2 — alpha/.test(ack), 'created=' + JSON.stringify(created) + ' closedAck=' + ack.slice(0, 120));
    e.stop(); await settle();
  }
} catch (e) { ck('no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
