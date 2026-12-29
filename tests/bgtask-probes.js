// Run via page_eval. Real bundle; engine bg-task lane tested with MOCKED
// decompose/map/reduce/search/lookup transports + captured send/edit/react/sendFile.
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
const sends = [], edits = [], reacts = [], unreacts = [], filesSent = [], logs = [], ctxs = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || edits=' + JSON.stringify(edits.slice(-3)) + ' || logs=' + JSON.stringify(logs.slice(-8))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

const bot = '123';
const mockLookup = (url) => Promise.resolve({ ok: true, service: 'web', url: String(url), fields: { title: 'Source Page', description: 'A source page about widgets with enough detail to brief from. '.repeat(2), siteName: 'src.example' } });
const mockDecompose = (o) => Promise.resolve({ ok: true, value: ['What is the history of widgets?', 'Who makes widgets today?'] });
const mockMap = (jobs) => Promise.resolve((jobs || []).map(j => ({ ok: true, value: 'Findings for "' + j.question + '": solid sourced detail about widgets and their makers over time.' })));
const mockReduce = (o) => Promise.resolve({ ok: true, value: { text: 'Synthesized report summary: widgets evolved from simple tools to precise instruments, and today a handful of makers dominate.', type: 'report' } });
const mockSearch = (q) => Promise.resolve({ ok: true, value: 'result one https://sources.example/a\nresult two https://sources.example/b' });
const mockFetch = (url) => Promise.resolve({ ok: true, value: 'Fetched page body about widgets. '.repeat(5) });
const mockDescribe = () => Promise.resolve({ ok: true, value: 'A widget on a bench.' });
const plainRespond = async (ctx) => { ctxs.push(JSON.parse(JSON.stringify(ctx.toolResults || null))); return { ok: true, value: 'Mock reply.' }; };
let sendSeq = 900;
function makeEngine(chan, extraCfg, extraTransport) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: extraTransport || { getMessagesAfter: () => [] },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: plainRespond,
      send: async (_ch, text) => { const id = String(++sendSeq); sends.push({ id, text: String(text) }); return { id }; },
      editMessage: async (_ch, mid, text) => { edits.push({ id: String(mid), text: String(text) }); return { id: String(mid) }; },
      react: async (_ch, mid, emoji) => { reacts.push({ id: String(mid), emoji }); return {}; },
      unreact: async (_ch, mid, emoji) => { unreacts.push({ id: String(mid), emoji }); return {}; },
      sendFile: async (_ch, file) => { filesSent.push({ filename: file.filename, contentType: file.contentType, caption: String(file.caption || ''), bytes: file.bytes }); return { id: 'file' + (++sendSeq) }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456'], lookupLink: mockLookup, fetchLinkImage: async () => null, describeImage: mockDescribe,
      decomposeFn: mockDecompose, mapFn: mockMap, reduceFn: mockReduce, search: mockSearch, fetch: mockFetch
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
const eng = makeEngine('999', {});
check('engine exposes bg lane', typeof eng.queueBgTask === 'function' && typeof eng.processBgTasks === 'function' && typeof eng.buildStoredZip === 'function' && typeof eng.bgCrc32 === 'function');

// ---------- A. stored-zip writer (pure) ----------
check('crc32 known vector', eng.bgCrc32(new TextEncoder().encode('123456789')) === 0xCBF43926);
function unzipStored(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = {};
  let off = 0;
  while (off + 4 <= bytes.length && dv.getUint32(off, true) === 0x04034b50) {
    const nl = dv.getUint16(off + 26, true), xl = dv.getUint16(off + 28, true);
    const size = dv.getUint32(off + 18, true);
    const name = new TextDecoder().decode(bytes.subarray(off + 30, off + 30 + nl));
    out[name] = new TextDecoder().decode(bytes.subarray(off + 30 + nl + xl, off + 30 + nl + xl + size));
    off += 30 + nl + xl + size;
  }
  return { files: out, centralAt: off, sig: off + 4 <= bytes.length ? dv.getUint32(off, true) : 0 };
}
const z1 = eng.buildStoredZip([{ name: 'a.txt', text: 'hello zip' }, { name: 'b.txt', text: 'héllo→world' }]);
const uz = unzipStored(z1);
check('zip: local headers + central dir + contents round-trip (incl. UTF-8)', z1[0] === 0x50 && z1[1] === 0x4b && uz.sig === 0x02014b50
  && uz.files['a.txt'] === 'hello zip' && uz.files['b.txt'] === 'héllo→world'
  && dv32(z1, z1.length - 22) === 0x06054b50);
function dv32(b, o) { return new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(o, true); }

// ---------- B. full lifecycle: queue -> plan -> steps -> zip.txt delivery ----------
const q1 = await eng.queueBgTask('456', 'Test', 'Research widget history and who makes them today', 'msg-origin-1');
await settle();
check('queue: accepted + 🧵 reaction on origin', q1.ok && reacts.some(r => r.id === 'msg-origin-1' && r.emoji === '🧵'));
const tid = q1.task.id;
let r = await eng.processBgTasks(); await settle();
check('step plan: status card posted + edited with steps', r && r.bgTask.indexOf('planned') === 0
  && sends.some(s => s.text.indexOf('Background task ' + tid) >= 0)
  && edits.some(e => e.text.indexOf('Step 1/2') >= 0 && e.text.indexOf('history of widgets') >= 0));
r = await eng.processBgTasks(); await settle();
check('step 1 research: card advances', r && r.bgTask.indexOf('step') === 0 && edits.some(e => e.text.indexOf('✓') >= 0));
r = await eng.processBgTasks(); await settle();
r = await eng.processBgTasks(); await settle();
check('deliver: status done', r && r.bgTask.indexOf('done') === 0);
const f1 = filesSent[filesSent.length - 1] || {};
check('deliver: report posted as .zip.txt file with caption', /\.zip\.txt$/.test(f1.filename || '') && f1.contentType === 'application/zip' && (f1.caption || '').indexOf('Task done') >= 0);
const uz1 = f1.bytes ? unzipStored(f1.bytes) : { files: {} };
check('deliver: zip carries report.txt (synthesis + sections + sources)', (uz1.files['report.txt'] || '').indexOf('Synthesized report summary') >= 0
  && (uz1.files['report.txt'] || '').indexOf('## 1. What is the history of widgets?') >= 0
  && (uz1.files['report.txt'] || '').indexOf('https://sources.example/a') >= 0
  && (uz1.files['sources.txt'] || '').indexOf('sources.example/b') >= 0);
check('deliver: card final edit + ✅ reaction replaces 🧵', edits.some(e => e.text.indexOf('✅') >= 0 && e.text.indexOf('Done in') >= 0)
  && reacts.some(x => x.id === 'msg-origin-1' && x.emoji === '✅') && unreacts.some(x => x.id === 'msg-origin-1' && x.emoji === '🧵'));
const stored1 = data.get('bgtasks:999') || {};
check('persisted: task record done with steps', (stored1.list || []).some(t => t.id === tid && t.status === 'done' && t.steps.length === 2 && t.steps.every(s => s.done)));

// ---------- C. cancel mid-run ----------
const q2 = await eng.queueBgTask('456', 'Test', 'A second job that will be cancelled midway', null);
await eng.processBgTasks(); await settle();   // plan
const cx = await eng.cancelBgTask(q2.task.id, '456');
await settle();
await eng.processBgTasks(); await settle();
const stored2 = data.get('bgtasks:999') || {};
const t2 = (stored2.list || []).filter(t => t.id === q2.task.id)[0] || {};
check('cancel: owner cancels running job, card says cancelled, no delivery step runs', cx.ok && t2.status === 'dropped'
  && edits.some(e => e.text.indexOf('Cancelled') >= 0 && e.text.indexOf(q2.task.id) >= 0));

// ---------- D. deadline delivers partial ----------
const eng2 = makeEngine('998', {});
const q3 = await eng2.queueBgTask('456', 'Test', 'Slow job that hits its deadline', null);
await eng2.processBgTasks(); await settle();   // plan
const filesBefore = filesSent.length;
now += 901000;
const r3 = await eng2.processBgTasks(); await settle();
const f3 = filesSent[filesSent.length - 1] || {};
const uz3 = f3.bytes ? unzipStored(f3.bytes) : { files: {} };
check('deadline: partial report delivered (labelled, steps not reached)', r3 && r3.bgTask.indexOf('done') === 0 && filesSent.length > filesBefore
  && (uz3.files['report.txt'] || '').indexOf('partial report') >= 0 && (f3.caption || '').indexOf('partial') >= 0);

// ---------- E. queue cap + lane off ----------
const eng3 = makeEngine('997', {});
await eng3.queueBgTask('456', 'T', 'Job number one for the cap test', null);
await eng3.queueBgTask('456', 'T', 'Job number two for the cap test', null);
await eng3.queueBgTask('456', 'T', 'Job number three for cap test', null);
const q4 = await eng3.queueBgTask('456', 'T', 'Job number four for the cap test', null);
check('cap: 4th in-flight job refused with reason', q4.ok === false && q4.reason.indexOf('in flight') >= 0);
const engOff = makeEngine('996', { bgTasks: false });
const qOff = await engOff.queueBgTask('456', 'T', 'A job while the lane is off', null);
check('lane off: queue refused', qOff.ok === false && qOff.reason.indexOf('off') >= 0);

// ---------- F. command flow (!chloe task / task list) ----------
const eng4 = makeEngine('995', {}, { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === '995' && m.channel_id === '995' && (!cursor || BigInt(m.id) > BigInt(cursor))) });
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '995', author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
async function drainForSends(target, tries = 80) {
  for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); await settle(); }
  for (let i = 0; i < 6 && sends.filter(s => s.text.indexOf('started (') >= 0).length === 0; i++) { await advance(1000); await settle(); }
}
eng4.start(); await settle();
const sBefore = sends.length;
inbox.push(mk({ content: '!chloe task Research the widget market and summarize it' }));
await drainForSends(sBefore + 1);
check('command: !chloe task starts + acks in channel', sends.some(s => s.text.indexOf('started (') >= 0 && s.text.indexOf('🧵') >= 0));
// drive the remaining steps deterministically (polls also run them)
for (let i = 0; i < 8; i++) { await eng4.processBgTasks(); await settle(); }
const stored4 = data.get('bgtasks:995') || {};
check('command: job completes through the lane', (stored4.list || []).some(t => t.status === 'done'));
const sList = sends.length;
inbox.push(mk({ content: '!chloe task list' }));
await drainForSends(sList + 1);
check('command: task list reports status', sends.some(s => s.text.indexOf('background tasks:') >= 0));

// ---------- G. tool verb validation + dispatch target ----------
const pj = eng.parseJob(JSON.stringify({ task: 'bgtask', args: { text: 'Research something else entirely please' } }));
check('verb: parseJob accepts bgtask with text', pj.ok === true);
const pjBad = eng.parseJob(JSON.stringify({ task: 'bgtask', args: {} }));
check('verb: parseJob refuses bgtask without text', pjBad.ok === false);
const ej = await eng.executeJob('bgtask', { text: 'Another background research job via the tool verb' }, { authorId: '456', authorName: 'Test' });
await settle();
const storedG = data.get('bgtasks:999') || {};
check('verb: executeJob queues + acks', ej.ack.indexOf('started in the background') >= 0
  && (storedG.list || []).some(t => t.text.indexOf('tool verb') >= 0 && t.status === 'queued'));

return { version: api.getVersion(), checks };
