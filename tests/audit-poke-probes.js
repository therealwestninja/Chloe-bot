// v180 audit poke suite (distilled from scratch/audit-poke-probes.js full table).
// Bare engine (no transports): every gated surface must answer honestly —
// never reject, hang, or claim success it did not achieve. Plus the two
// audit fixes: dpoll array options, recap-command AI race (R1 class).
// Run via page_eval {path:"src/tests/audit-poke-probes.js"} after page_refresh.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0;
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
const logs = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || logs=' + JSON.stringify(logs.slice(-6))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);
function makeEngine(chan, extraCfg) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: () => [] },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      channelId: chan, botUserId: '123', botName: 'chloe-bot', addressMode: 'both', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456'], send: async () => ({ id: '1' })
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
const who = { authorId: '456', authorName: 'Tester' };
async function job(eng, task, args) {
  let done = false, val = null, err = null;
  Promise.resolve().then(() => eng.executeJob(task, args, who)).then(v => { done = true; val = v; }, e => { done = true; err = e; });
  await advance(30000);
  if (!done || err) throw Error('job ' + task + ' did not settle cleanly: ' + err);
  return String((val && val.ack) || '');
}
const bare = makeEngine('930', {});
await settle();

// gated-off honesty (bare: no transports wired)
check('recap unavailable honest', (await job(bare, 'recap', {})).indexOf('not available') > 0);
check('fetch unavailable honest', (await job(bare, 'fetch', { url: 'https://en.wikipedia.org/wiki/Wombat' })).indexOf('not available') > 0);
check('almanac unavailable honest', (await job(bare, 'almanac', { kind: 'define', query: 'wombat' })).indexOf('not available') > 0);
check('lookup unavailable honest', (await job(bare, 'lookup', { url: 'https://www.youtube.com/watch?v=QhIs1k8yuPU' })).indexOf('not available') > 0);
check('search fallback labelled routes (no fake results)', (await job(bare, 'search', { query: 'wombats' })).indexOf('routes:') === 0);
check('events DM-context honest', (await job(bare, 'events', {})).indexOf('server channel') > 0);

// validation + caps honesty
check('roll with grammar arg (dice) works', (await job(bare, 'roll', { dice: '2d6+3' })).indexOf('rolled 2d6+3') === 0);
check('roll garbage honest', (await job(bare, 'roll', { dice: 'banana' })).indexOf('roll dice like') === 0);
check('calc div0 honest', (await job(bare, 'calc', { expr: '1/0' })).indexOf('divide by zero') > 0);
check('calc works', (await job(bare, 'calc', { expr: '2*(3+4)^2' })).indexOf('= 98') > 0);
check('remindme over-cap honest', (await job(bare, 'remindme', { minutes: 99999, text: 'x' })).indexOf('capped at 1440') > 0);
check('remindme overlong text honest', (await job(bare, 'remindme', { minutes: 5, text: 'x'.repeat(400) })).indexOf('280 characters') > 0);
check('dpoll bogus action honest', (await job(bare, 'dpoll', { action: 'bogus' })).indexOf('must be create|end|results') > 0);
// v180 fix: array options accepted (falls through to the pollPost gate, not the options error)
check('dpoll array options accepted (v180)', (await job(bare, 'dpoll', { action: 'create', question: 'Tea?', options: ['yes', 'no'] })).indexOf('native polls are not available') >= 0);
check('dpoll string options still work', (await job(bare, 'dpoll', { action: 'create', question: 'Tea?', options: 'yes;no' })).indexOf('native polls are not available') >= 0);
// todo cap (default 20/user)
let capAck = '';
for (let i = 0; i < 25; i++) capAck = await job(bare, 'todo_add', { text: 'cap filler ' + i });
check('todo cap honest at limit', capAck.indexOf('that is my limit per person') > 0);

// gated configs
const gated = makeEngine('931', { docMemory: false, bgTasks: false });
await settle();
check('doc_recall gated honest', (await job(gated, 'doc_recall', { query: 'x' })).indexOf('saved-doc memory is off') >= 0);
check('bgtask gated honest', (await job(gated, 'bgtask', { text: 'research wombat mating habits thoroughly' })).indexOf('background tasks are off') > 0);

// skills honesty on the bare engine
async function skill(id, input, w) {
  let done = false, val = null, err = null;
  Promise.resolve().then(() => bare.runSkill(id, input, w || who)).then(v => { done = true; val = v; }, e => { done = true; err = e; });
  await advance(30000);
  if (!done || err) throw Error('skill ' + id + ' did not settle: ' + err);
  return val;
}
const skTodo = await skill('todo-pack', 'nonsense input');
check('todo-pack usage honest', skTodo && skTodo.ok === false && String(skTodo.reason).indexOf('usage:') === 0);
const skMem = await skill('memory', 'wombats');
check('memory skill bare honest', skMem && skMem.ok === true && String(skMem.ack).indexOf('no saved docs match') >= 0);
const outsider = { authorId: '999', authorName: 'Outsider' };
const skBug = await skill('bug-hunt', '', outsider);
check('review skill mod-gate honest', skBug && skBug.ok === false && String(skBug.reason).indexOf('mods-only') > 0);
// custom skill round-trip (correct positional shape)
const addR = await bare.addSkill('fern-care', 'fern', 'water the fern weekly', '456');
check('custom skill add honest ok', !!addR && (addR.ok !== false));
const runR = await skill('fern-care', 'fern');
check('custom skill run echoes its text', runR && runR.ok === true && String(runR.ack).indexOf('water the fern weekly') > 0);

// parseJob robustness (text grammar)
check('parseJob garbage text honest', bare.parseJob('not json').ok === false);
check('parseJob proto key rejected', bare.parseJob('{"verb":"__proto__"}').ok === false);
check('parseJob constructor/toString verbs rejected, never throw (v180)', bare.parseJob('{"verb":"constructor"}').ok === false && bare.parseJob('{"verb":"toString"}').ok === false && bare.parseJob('{"verb":"hasOwnProperty"}').ok === false);
const pjOk = bare.parseJob('{"verb":"calc","args":{"expr":"1/0"}}');
check('parseJob valid calc parses', pjOk.ok === true && !!pjOk.job && pjOk.job.task === 'calc');
check('parseJob unknown verb rejected', bare.parseJob('{"verb":"nope"}').ok === false);

// v180 fix: ingest-awaited recap command races a stalling panel AI
let recapImpl = () => new Promise(() => {});   // never settles
const recEng = makeEngine('932', { recapFn: (ctx) => recapImpl(ctx) });
await settle();
async function recapCmd() {
  let done = false, val = null, err = null;
  Promise.resolve().then(() => recEng.execCommand('456', { cmd: 'recap', messageId: '4242' })).then(v => { done = true; val = v; }, e => { done = true; err = e; });
  for (let i = 0; i < 40 && !done; i++) await advance(10000);   // drain: assembleContext itself burns deferred waits on a bare engine before the race clock starts
  if (!done || err) throw Error('recap cmd did not settle: ' + err);
  return String((val && val.ack) || '');
}
const ackTimeout = await recapCmd();
check('recap command times out honestly (v180 R1 race)', ackTimeout.indexOf('recap timed out') === 0);
await advance(30000);   // clear the 20s per-command cooldown
recapImpl = async () => ({ ok: true, value: 'A healthy recap of wombat chat.' });
const ackOk = await recapCmd();
check('recap command healthy path still answers', ackOk.indexOf('healthy recap of wombat chat') > 0);

return { version: api.getVersion(), checks };
