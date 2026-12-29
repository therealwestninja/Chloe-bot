// Run via page_eval. Real bundle; bare-engine harness (link-lookup pattern).
// v193 (user: "! commands no longer work, /slash don't work either — put them back
// to their ! variants, create new ones if none exist"): maps the current surface:
//   !chloe <verb>  (prefix commands — engine COMMANDS table)
//   !<verb>        (bare-bang variants of the 16 slash verbs — should work like /verb)
//   /<verb>        (slash layer lives in wiring; registration/queue probed separately)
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
  now = end;
};
const sends = [], logs = [], embeds = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)).slice(0, 900) + ' || logs=' + JSON.stringify(logs.slice(-8))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

const bot = '123';
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '991', author: { id: '456', username: 'Mod' }, content: 'hello', type: 0, mentions: [] }, fields);
function makeEngine(chan, extraCfg) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => ({ ok: true, value: 'Mock conversational reply.' }),
      send: async (_ch, text, opts) => { sends.push({ text: String(text), to: opts && opts.replyTo }); return { id: '777' }; },
      sendEmbed: async (_ch, em) => { embeds.push(em); sends.push({ text: '[embed] ' + String((em && em.title) || ''), embed: true }); return { id: '778' }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: false,
      modList: ['456']
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
async function drainForSends(target, budgetMs = 300000) {
  let spent = 0;
  while (sends.length < target && spent < budgetMs) { await advance(5000); spent += 5000; }
}
const fromMod = (content, chan) => mk({ channel_id: chan, content });
const fromUser = (content, chan) => mk({ channel_id: chan, content, author: { id: '457', username: 'Pleb' } });

// ---------- A. !chloe prefix path (existing) ----------
const eng = makeEngine('991');
eng.start(); await settle();
let before = sends.length;
inbox.push(fromMod('!chloe help', '991'));
await drainForSends(before + 1);
check('A1: !chloe help (mod) acks with the command list', sends.length > before && /help|command/i.test(sends[sends.length - 1].text));

before = sends.length;
inbox.push(fromUser('!chloe help', '991'));
await drainForSends(before + 1);
check('A2: !chloe help (non-mod, public verb) acks', sends.length > before);

before = sends.length;
inbox.push(fromMod('!chloe status', '991'));
await drainForSends(before + 1);
check('A3: !chloe status (mod) posts status', sends.length > before);

// ---------- B. bare-bang variants of the slash verbs ----------
before = sends.length;
inbox.push(fromMod('!help', '991'));
await drainForSends(before + 1);
check('B1: !help bare-bang acks like /help', sends.length > before && /help|command/i.test(sends[sends.length - 1].text));

before = sends.length;
inbox.push(fromUser('!wordle', '991'));
await drainForSends(before + 1);
check('B2: !wordle bare-bang (non-mod) acks like /wordle', sends.length > before && /wordle/i.test(sends[sends.length - 1].text));

before = sends.length;
inbox.push(fromMod('!status', '991'));
await drainForSends(before + 1);
check('B3: !status bare-bang (mod-only verb) acks for a mod', sends.length > before);

before = sends.length;
inbox.push(fromUser('!quote', '991'));
await drainForSends(before + 1);
check('B4: !quote bare-bang (non-mod) acks like /quote', sends.length > before);

// bare-bang must not swallow ordinary chat starting with ! that is not a verb
before = sends.length;
const callsBefore = sends.length;
inbox.push(fromMod('!this is not a command at all', '991'));
await advance(60000); await settle();
check('B5: !<non-verb> stays chat (no command ack)', sends.length === before);

// v194+ (user: "@chloe-bot !chloe wordle is landing as a natural language reply,
// not as a chat command"): a leading <@bot> mention before the command prefix
// must not defeat command parsing. M3 control: mention + plain chat stays chat.
before = sends.length;
inbox.push(fromMod('<@123> !chloe wordle', '991'));
await drainForSends(before + 1);
check('M1: @bot !chloe wordle (mod) runs the wordle command', sends.length > before && /Wordle \d\d\/\d\d/.test(sends[sends.length - 1].text));

before = sends.length;
inbox.push(fromUser('<@123> !chloe wordle CRANE', '991'));
await drainForSends(before + 1);
check('M2: @bot !chloe wordle CRANE (non-mod) runs the guess', sends.length > before && /CRANE/.test(sends[sends.length - 1].text));

before = sends.length;
inbox.push(fromMod('<@123> !wordle', '991'));
await drainForSends(before + 1);
check('M3: @bot !wordle bare-bang after mention runs', sends.length > before && /Wordle \d\d\/\d\d/.test(sends[sends.length - 1].text));

before = sends.length;
inbox.push(fromMod('<@123> hello there chloe', '991'));
await drainForSends(before + 1);
check('M4: @bot + plain chat stays conversational (no command ack)', sends.length > before && !/Wordle \d\d\/\d\d/.test(sends[sends.length - 1].text) && !/commands anyone can use|ran \d+ command/i.test(sends[sends.length - 1].text));

eng.stop();
return { version: api.getVersion(), checks };
