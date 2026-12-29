// Run via page_eval. Real bundle; engine behavior tested with MOCKED cfg.lensFn + cfg.respond
// (no network, no AI). Covers v166 DeepMoot-lite: strict stance parse (garbage ABSTAINS, never
// defaults), hardness gate (routine chat never convenes), deterministic weigh, verdict line with
// dissent + low-confidence honesty, and reply-lane integration (verdict rides ctx.verdictLine;
// failures fall through to a normal reply).
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0, msgSeq = 100;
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
const sends = [], logs = [], respondCtxs = [], lensCalls = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || logs=' + JSON.stringify(logs.slice(-8))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

const ch = '997', bot = '123', user = '456';
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: ch, author: { id: user, username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
const mention = content => mk({ content: '<@' + bot + '> ' + content, mentions: [{ id: bot }] });
async function drainForSends(target, tries = 80) { for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); await settle(); } }
let lensImpl = null;
const mockLens = ctx => { lensCalls.push(ctx); return lensImpl ? lensImpl(ctx) : Promise.resolve({ ok: true, value: 'hedge|0.5|stub stance' }); };
const STANCES = {
  correctness: 'support|0.9|the facts point one way here',
  caution: 'hedge|0.8|risky without savings behind them',
  'user-benefit': 'support|0.7|they clearly want an honest answer',
  honesty: 'hedge|0.6|we do not know their finances',
  simplicity: 'support|0.8|a direct answer serves better'
};
function makeEngine(chan, extraCfg) {
  const userIndex = new Set();
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => { if (String(k).indexOf('u:') === 0) userIndex.add(String(k).slice(2)); return data.set(k, v); }, del: async k => data.delete(k), listIndex: async () => [...userIndex], setIndex: async arr => { userIndex.clear(); (arr || []).forEach(x => userIndex.add(x)); } },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async ctx => { respondCtxs.push(ctx); return { ok: true, value: 'Mock reply.' }; },
      send: async (_ch, text, opts) => { sends.push({ text, to: opts && opts.replyTo }); return { id: '777' }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 1000, adaptivePolling: false, replyResume: false, backgroundText: true,
      lensFn: mockLens
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
const eng = makeEngine(ch, {});
const throws = fn => { try { fn(); return false; } catch (e) { return true; } };

// ---------- A. pure helpers ----------
check('parseStance valid + prose-wrapped tolerance',
  eng.parseStance('support|0.9|clear facts').position === 'support'
  && eng.parseStance('Here is my stance:\n**hedge|0.4|careful here**\nmore text').position === 'hedge'
  && eng.parseStance('oppose|0.75|too risky').score === 0.75
  && eng.parseStance('support|0.9|clear facts').reason === 'clear facts');
check('parseStance STRICT: garbage/empty/missing-position all throw (lens abstains, never defaults)',
  throws(() => eng.parseStance('I think that is a great question!'))
  && throws(() => eng.parseStance(''))
  && throws(() => eng.parseStance('maybe|0.5|dunno'))
  && throws(() => eng.parseStance('supporting evidence is strong')));
check('lens briefs cover the five rook corners + prompt shape',
  ['correctness', 'caution', 'user-benefit', 'honesty', 'simplicity'].every(l => !!eng.deepMootLensBrief[l])
  && eng.mootLensPrompt('caution', 'should I quit?', []).indexOf('CAUTION') > 0
  && eng.mootLensPrompt('caution', 'should I quit?', []).indexOf('POSITION|CONFIDENCE|REASON') > 0
  && eng.mootLensPrompt('honesty', 'x', ['fact one', 'fact two']).indexOf('- fact two') > 0);
check('hardness: stakes/uncertainty signals',
  eng.deepMootHardness({ question: 'should I quit my job?', grounded: true, recallCount: 2 }).stakes >= 0.75
  && eng.deepMootHardness({ question: 'what time is lunch?', grounded: false, recallCount: 0 }).uncertainty === 0.4
  && eng.deepMootHardness({ question: "I'm torn, not sure what to do", grounded: true, recallCount: 0 }).uncertainty >= 0.5
  && eng.deepMootHardness({ question: 'nice weather today', grounded: true, recallCount: 3 }).stakes === 0);
check('deepMootDue gate: real forks convene, routine/thin-only do not',
  eng.deepMootDue({ stakes: 0.95, uncertainty: 0 }, 'should I quit?') === true
  && eng.deepMootDue({ stakes: 0.2, uncertainty: 0.5 }, 'whether I should tell them') === true
  && eng.deepMootDue({ stakes: 0, uncertainty: 0.9 }, "can't decide, what would you do?") === true
  && eng.deepMootDue({ stakes: 0.2, uncertainty: 0 }, 'should I wear a hat?') === false
  && eng.deepMootDue({ stakes: 0, uncertainty: 0.4 }, 'what is this link?') === false
  && eng.deepMootDue({ stakes: 0, uncertainty: 0.9 }, 'not sure what time it is') === false
  && eng.deepMootDue(null, 'x') === false);
check('weighStances: support/oppose/hedge + dissent + unanimous',
  (() => {
    const v = eng.weighStances([
      { lens: 'a', position: 'support', score: 0.9, reason: 'yes reason' },
      { lens: 'b', position: 'support', score: 0.7, reason: 'also yes' },
      { lens: 'c', position: 'oppose', score: 0.8, reason: 'no reason' }
    ]);
    const h = eng.weighStances([{ position: 'support', score: 0.5, reason: 'r1' }, { position: 'oppose', score: 0.5, reason: 'r2' }]);
    const u = eng.weighStances([{ position: 'hedge', score: 0.6, reason: 'r' }, { position: 'hedge', score: 0.6, reason: 'r' }]);
    return v.position === 'support' && v.dissent.length === 1 && v.dissent[0].reason === 'no reason' && v.unanimous === false
      && h.position === 'hedge' && h.dissent.length === 0
      && u.unanimous === true && eng.weighStances([]) === null && eng.weighStances(null) === null;
  })());
check('verdictLine: dissent carried, low-confidence honesty, 1-3-1 guidance, abstain null',
  (() => {
    const line = eng.mootVerdictLine({ position: 'support', verdict: 'lean toward yes', confidence: 0.4, dissent: [{ reason: 'money is tight' }], unanimous: false });
    const settled = eng.mootVerdictLine({ position: 'hedge', verdict: 'balanced', confidence: 0.9, dissent: [], unanimous: true });
    return line.indexOf('considered view') > 0 && line.indexOf('money is tight') > 0
      && line.indexOf('genuinely unsure') > 0 && line.indexOf('1-3-1') > 0 && line.indexOf('do NOT narrate') > 0
      && settled.indexOf('settled') > 0 && eng.mootVerdictLine(null) === null
      && eng.mootVerdictLine({ position: 'abstain', verdict: 'x' }) === null;
  })());

// ---------- B. conveneDeepMoot with mocked lenses ----------
lensImpl = async ctx => ({ ok: true, value: STANCES[ctx.lens] || 'hedge|0.5|stub' });
lensCalls.length = 0;
const vHard = await eng.conveneDeepMoot('should I quit my job? I am torn', { grounded: false, recallCount: 0 });
check('convene hard question: 5 lens calls, support verdict, no dissent flattened',
  lensCalls.length === 5 && vHard.position === 'support' && vHard.stances.length === 5 && vHard.dissent.length === 0
  && lensCalls.every(c => typeof c.prompt === 'string' && c.prompt.indexOf('POSITION|CONFIDENCE|REASON') > 0));
lensCalls.length = 0;
const vRoutine = await eng.conveneDeepMoot('what did you have for lunch?', { grounded: false, recallCount: 0 });
check('convene routine question: zero lens calls, null (no parliament for chat)',
  lensCalls.length === 0 && vRoutine === null);
lensImpl = async ctx => ({ ok: true, value: ctx.lens === 'honesty' ? 'hedge|0.6|only parsable one' : 'great question, thanks for asking!' });
lensCalls.length = 0;
const vGarbage = await eng.conveneDeepMoot('should I quit my job?', { grounded: true, recallCount: 1 });
check('convene garbage lenses: abstentions honored, below min stances -> null verdict',
  lensCalls.length === 5 && vGarbage === null);
lensImpl = async () => ({ ok: false, reason: 'no backend' });
const vDown = await eng.conveneDeepMoot('should I quit my job?', { grounded: true, recallCount: 1 });
check('convene all lenses down: null (fail-open, reply lane unaffected)', vDown === null);
lensImpl = async ctx => ({ ok: true, value: STANCES[ctx.lens] || 'hedge|0.5|stub' });

// ---------- C. reply-lane integration ----------
eng.start(); await settle();
let sendsMark = sends.length, lensMark = lensCalls.length, ctxMark = respondCtxs.length;
inbox.push(mention('should I quit my job? I am torn about it'));
await drainForSends(sendsMark + 1);
const hardCtx = respondCtxs[respondCtxs.length - 1];
check('hard addressed question: lenses convened + verdictLine folded into respond ctx',
  sends.length > sendsMark && lensCalls.length >= lensMark + 5
  && !!hardCtx.verdictLine && hardCtx.verdictLine.indexOf('considered view') > 0
  && !!hardCtx.deepMoot && hardCtx.deepMoot.position === 'support');
sendsMark = sends.length; lensMark = lensCalls.length;
inbox.push(mention('what is your favourite colour?'));
await drainForSends(sendsMark + 1);
const routineCtx = respondCtxs[respondCtxs.length - 1];
check('routine addressed question: reply sent, lenses NEVER called, no verdictLine',
  sends.length > sendsMark && lensCalls.length === lensMark && !routineCtx.verdictLine);
lensImpl = async () => ({ ok: true, value: 'lovely question!' });   // every lens garbage
sendsMark = sends.length;
inbox.push(mention('should I move out? I cannot decide'));
await drainForSends(sendsMark + 1);
const failCtx = respondCtxs[respondCtxs.length - 1];
check('all-garbage lenses: reply still sent normally, no verdictLine (fail-open)',
  sends.length > sendsMark && respondCtxs.length > ctxMark && !failCtx.verdictLine);
eng.stop(); await settle();

return { version: api.getVersion(), checks };
