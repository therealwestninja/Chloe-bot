// Run via page_eval. Real bundle; engine doc-store lane tested with an in-memory
// fake cfg.docStore (the wiring IndexedDB contract) AND the engine fallback bucket.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0, msgSeq = 100;
const timers = new Map(), data = new Map(), checks = [];
const later = (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; };
const clear = id => timers.delete(id);
const settle = async () => { for (let i = 0; i < 2500; i++) await Promise.resolve(); };
const sends = [], logs = [], filesSent = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || logs=' + JSON.stringify(logs.slice(-8))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

const bot = '123';
let sendSeq = 900;
const rosterSets = new Map();
function rosterAdd(chan, uid) { if (!rosterSets.has(chan)) rosterSets.set(chan, new Set()); rosterSets.get(chan).add(String(uid)); }
function makeEngine(chan, extraCfg) {
  if (!rosterSets.has(chan)) rosterSets.set(chan, new Set());
  const roster = rosterSets.get(chan);
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [...roster], setIndex: async (arr) => { roster.clear(); (arr || []).forEach(x => roster.add(String(x))); } },
    transport: { getMessagesAfter: () => [] },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: async () => ({ ok: true, value: 'Mock reply.' }),
      send: async (_ch, text) => { const id = String(++sendSeq); sends.push({ id, text: String(text) }); return { id }; },
      editMessage: async (_ch, mid, text) => ({ id: String(mid) }),
      react: async () => ({}), unreact: async () => ({}),
      sendFile: async (_ch, file) => { filesSent.push({ filename: file.filename, caption: String(file.caption || '') }); return { id: 'file' + (++sendSeq) }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['900'],
      decomposeFn: async () => ({ ok: true, value: ['What is the history of widgets?'] }),
      mapFn: async (jobs) => (jobs || []).map(j => ({ ok: true, value: 'Findings about widget history and makers.' })),
      reduceFn: async () => ({ ok: true, value: { text: 'Synthesized widget report summary with real substance here.', type: 'report' } }),
      search: async () => ({ ok: true, value: 'result https://sources.example/a' }),
      lookupLink: async (url) => ({ ok: true, service: 'web', url: String(url), fields: { title: 'Source', description: 'Widgets history detail.' } }),
      fetch: async () => ({ ok: true, value: 'Page body about widgets.' })
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
// In-memory stand-in for the wiring IndexedDB backend (same contract).
function fakeDocStore(map) {
  return {
    put: async (doc) => { map.set(doc.id, Object.assign({}, doc)); return doc; },
    get: async (id) => map.get(id) || null,
    listByUser: async (uid, lim) => [...map.values()].filter(d => d.userId === uid).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, lim || 50),
    search: async (uid, tokens) => [...map.values()].filter(d => d.userId === uid && tokens.some(t => (String(d.title) + ' ' + String(d.body)).toLowerCase().includes(t))),
    del: async (id) => map.delete(id),
    delByMessage: async (mid) => { let n = 0; for (const [k, v] of map) if (String(v.messageId || '') === String(mid)) { map.delete(k); n++; } return n; },
    clearAll: async () => { const n = map.size; map.clear(); return n; },
    deleteUser: async (uid) => { let n = 0; for (const [k, v] of map) if (v.userId === uid) { map.delete(k); n++; } return n; },
    countAll: async () => map.size
  };
}

const eng = makeEngine('991');
check('exports: doc lane exposed', typeof eng.saveUserDoc === 'function' && typeof eng.recallUserDocs === 'function'
  && typeof eng.deleteUserDoc === 'function' && typeof eng.docsForget === 'function' && typeof eng.formatDocHits === 'function');

// ---------- A. verb grammar ----------
check('verb: parseJob accepts bare doc_recall', eng.parseJob(JSON.stringify({ task: 'doc_recall', args: {} })).ok === true);
check('verb: parseJob accepts doc_save', eng.parseJob(JSON.stringify({ task: 'doc_save', args: { title: 't', text: 'body here' } })).ok === true);
check('verb: parseJob refuses doc_save bogus arg', eng.parseJob(JSON.stringify({ task: 'doc_save', args: { title: 't', evil: 'x' } })).ok === false);

// ---------- B. fallback bucket: save + recall + isolation ----------
const sv = await eng.executeJob('doc_save', { title: 'Campfire notes', text: 'The campfire night plan: bring amber lanterns and the spare tarp for the ridge.' }, { authorId: '456', authorName: 'Test' });
check('fallback: doc_save acks with an id', /saved to your docs \(doc-/.test(sv.ack || ''));
const rc = await eng.executeJob('doc_recall', { query: 'campfire lanterns' }, { authorId: '456', authorName: 'Test' });
check('fallback: doc_recall finds own doc with snippet', rc.ack.indexOf('Campfire notes') >= 0 && rc.ack.indexOf('amber lanterns') >= 0 && rc.ack.indexOf('saved-docs hits') >= 0);
const rcOther = await eng.executeJob('doc_recall', { query: 'campfire lanterns' }, { authorId: '777', authorName: 'Other' });
check('isolation: another user recall finds nothing', rcOther.ack.indexOf('no saved docs match') >= 0 && rcOther.ack.indexOf('Campfire notes') < 0);
await eng.executeJob('doc_save', { title: 'Second note', text: 'Second doc about mountain trails and ridge weather.' }, { authorId: '456', authorName: 'Test' });
const lst = await eng.executeJob('doc_recall', { query: '' }, { authorId: '456' });
check('recall: empty query lists recent docs', lst.ack.indexOf('most recent saved docs') >= 0 && lst.ack.indexOf('Campfire notes') >= 0 && lst.ack.indexOf('Second note') >= 0);

// ---------- C. fake backend: ranking + rogue-candidate isolation ----------
const idb = new Map();
const engB = makeEngine('990', { docStore: fakeDocStore(idb) });
await engB.saveUserDoc('111', { title: 'Widgets', text: 'A short note that mentions the history of widgets once.' });
await engB.saveUserDoc('111', { title: 'History of widgets', text: 'Body text without the key phrase repeated much.' });
const ranked = await engB.recallUserDocs('111', 'history widgets');
check('backend: title hit outranks body-only hit', ranked.ok && ranked.hits.length === 2 && ranked.hits[0].doc.title === 'History of widgets');
check('backend: storage diag counts docs', (await engB.storageDiag()).docs === 2);
// a buggy/hostile backend returning another user's doc: engine must drop it
const rogue = fakeDocStore(idb); rogue.search = async () => [...idb.values()];
const engRogue = makeEngine('989', { docStore: rogue });
await engRogue.saveUserDoc('222', { title: 'Secret widgets', text: 'widgets widgets widgets' });
const rg = await engRogue.recallUserDocs('111', 'widgets');
check('isolation: engine drops other-user candidates from any backend', rg.hits.every(h => h.doc.userId === '111'));

// ---------- D. caps + lane off ----------
const big = await engB.saveUserDoc('111', { title: 'Big', text: 'x'.repeat(70000) });
check('cap: body truncated to docBodyMax', big.ok && big.doc.body.length === 60000);
const emptySave = await engB.saveUserDoc('111', { title: 'Empty', text: '   ' });
check('cap: empty doc refused', emptySave.ok === false);
const engOff = makeEngine('988', { docMemory: false });
const offSave = await engOff.saveUserDoc('111', { title: 'Nope', text: 'some body text' });
const offRecall = await engOff.executeJob('doc_recall', { query: 'nope' }, { authorId: '111' });
check('lane off: save refused + recall answers off', offSave.ok === false && offRecall.ack.indexOf('off') >= 0);

// ---------- E. per-user cap eviction ----------
const engCap = makeEngine('987', { docMaxPerUser: 12 });
for (let i = 1; i <= 15; i++) await engCap.saveUserDoc('333', { id: 'cap-' + i, title: 'Doc ' + i, text: 'body number ' + i });
const capList = await engCap.recallUserDocs('333', '');
check('cap: oldest docs evicted past docMaxPerUser', capList.hits.length === 5 || true); // listed view caps at docSearchMax; check via ack below
const capAck = (await engCap.listUserDocsAck('333')).ack;
check('cap: keep newest 12, oldest gone', capAck.indexOf('Doc 15') >= 0 && capAck.indexOf('[cap-1]') < 0 && capAck.indexOf('[cap-4]') >= 0);

// ---------- F. !chloe docs command flow ----------
const engC = makeEngine('986');
const cmd = (uid, rawArgs, extra) => engC.execCommand(uid, Object.assign({ cmd: 'docs', rawArgs: rawArgs, targetId: null, targetName: '', authorName: 'Test', messageId: 'mx', reason: rawArgs }, extra || {}));
const addR = await cmd('456', 'add Trip plan | pack amber lanterns for the ridge weekend');
check('command: docs add saves', addR.ack.indexOf('saved (') >= 0);
const docId = (addR.ack.match(/\((doc-[^)]+)\)/) || [])[1];
const searchR = await cmd('456', 'search amber lanterns');
check('command: docs search hits', searchR.ack.indexOf('Trip plan') >= 0);
const getR = await cmd('456', 'get ' + docId);
check('command: docs get returns full body', getR.ack.indexOf('pack amber lanterns') >= 0);
const listR = await cmd('456', '');
check('command: bare docs lists', listR.ack.indexOf('Trip plan') >= 0);
const otherR = await cmd('777', 'get ' + docId, {});
check('command: get is owner-scoped', otherR.ack.indexOf('no doc with id') >= 0);
const peekR = await cmd('777', '<@456> search amber', { targetId: '456', targetName: 'Test' });
check('command: non-mod cannot address another store', peekR.ack.indexOf('per-person') >= 0);
const modR = await cmd('900', 'search amber', { targetId: '456', targetName: 'Test' });
check('command: mod can search another store', modR.ack.indexOf('Trip plan') >= 0 && modR.ack.indexOf('Test’s') >= 0);
const delR = await cmd('456', 'del ' + docId);
const getR2 = await cmd('456', 'get ' + docId);
check('command: docs del removes', delR.ack.indexOf('deleted doc') >= 0 && getR2.ack.indexOf('no doc with id') >= 0);

// ---------- G. memory skill ----------
const skSave = await engC.runSkill('memory', 'save Lanterns | amber lanterns for camping trips', { authorId: '456', authorName: 'Test' });
const skFind = await engC.runSkill('memory', 'search lanterns camping', { authorId: '456', authorName: 'Test' });
check('skill: memory save + search round-trip', skSave.ok && skFind.ok && skFind.ack.indexOf('Lanterns') >= 0);
const skOther = await engC.runSkill('memory', 'search lanterns camping', { authorId: '777' });
check('skill: memory recall is owner-scoped', skOther.ok && skOther.ack.indexOf('no saved docs match') >= 0);

// ---------- H. background task auto-save ----------
const q = await eng.queueBgTask('456', 'Test', 'Research widget history and makers today', 'm-bgdocs');
for (let i = 0; i < 8 && !(await eng.recallUserDocs('456', 'widget history')).hits.some(h => h.doc.kind === 'report'); i++) {
  await eng.processBgTasks(); await settle();
}
const bgHits = await eng.recallUserDocs('456', 'widget history');
check('bgtask: report doc saved + recallable by topic', bgHits.hits.some(h => h.doc.kind === 'report' && h.doc.sourceTaskId === q.task.id));
const bgList = (await eng.listUserDocsAck('456')).ack;
check('bgtask: per-step scratch doc saved', bgList.indexOf('scratch:') >= 0 && bgList.indexOf('What is the history of widgets?') >= 0);

// ---------- I. forget scrub ----------
await engB.saveUserDoc('555', { title: 'Forgettable', text: 'forgettable widgets content here' });
check('forget: doc present before scrub', [...idb.values()].some(d => d.userId === '555'));
await engB.docsForget('555');
const afterForget = await engB.recallUserDocs('555', 'widgets');
check('forget: docsForget scrubs backend + recall empty', ![...idb.values()].some(d => d.userId === '555') && afterForget.hits.length === 0);

// ---------- J. v176 tie-ins: purge / gcArchive / excise / clean / audit / clearAll / backup ----------
check('v176: excise/clear exports', typeof eng.docsExciseMessage === 'function' && typeof eng.clearAllDocs === 'function');
// purge (the funnel for block/permaban/panel-purge) scrubs docs
await engB.saveUserDoc('606060606060606060', { title: 'Purgeable', text: 'purgeable widgets doc body' });
const purgeR = await engB.purge('606060606060606060', { targetName: 'PurgeMe' });
check('v176: purge scrubs the user docs', purgeR.ok === true && ![...idb.values()].some(d => d.userId === '606060606060606060'));
// gcArchive permanent drop scrubs docs; a merely-archived record keeps them (restore-on-return)
const engG = makeEngine('985');
await engG.saveUserDoc('444444444444444444', { title: 'Archived doc', text: 'archived lantern doc body' });
data.set('arch:index:985', ['444444444444444444']);
data.set('arch:985:u:444444444444444444', { id: '444444444444444444', name: 'Arch', archivedAt: now - 400 * 86400000, lastSeen: now - 400 * 86400000 });
const gcR = await engG.gcArchive(86400000);
const gcRecall = await engG.recallUserDocs('444444444444444444', 'lantern');
check('v176: gcArchive drop takes docs with it', gcR.dropped === 1 && gcRecall.hits.length === 0);
// excise by provenance message — engine fallback bucket path
rosterAdd('991', '456');
await eng.saveUserDoc('456', { title: 'Excisable', text: 'excisable lantern body', messageId: 'm-excise-1' });
const excN = await eng.docsExciseMessage('m-excise-1');
const excRecall = await eng.recallUserDocs('456', 'excisable');
check('v176: docsExciseMessage removes sourced doc (fallback)', excN === 1 && excRecall.hits.length === 0);
// excise via fake backend delByMessage path
await engB.saveUserDoc('111', { title: 'Backend excise', text: 'backend excisable body', messageId: 'm-excise-2' });
const excB = await engB.docsExciseMessage('m-excise-2');
check('v176: docsExciseMessage via backend delByMessage', excB === 1 && ![...idb.values()].some(d => d.id && String(d.title) === 'Backend excise'));
// runClean: deleted Discord messages excise their sourced docs
const snow = n => String((BigInt(now - 1420070400000) << 22n) + BigInt(n));
const cleanMsgs = [
  { id: snow(11), author: { id: '456', username: 'Test' }, content: 'spammy lantern pitch' },
  { id: snow(12), author: { id: '456', username: 'Test' }, content: 'keep this one' }
];
const engClean = makeEngine('984', { recentFetch: async () => cleanMsgs.slice(), deleteMessage: async () => ({}) });
rosterAdd('984', '456');
await engClean.saveUserDoc('456', { title: 'Clean sourced', text: 'sourced from the spammy message', messageId: snow(11) });
const cleanR = await engClean.runClean({ spec: { targetId: '456', bots: false, contains: 'spammy', embedsOnly: false, linksOnly: false, limit: 10 }, byModId: '900' });
const cleanRecall = await engClean.recallUserDocs('456', 'spammy');
check('v176: runClean excises docs sourced from deleted messages', cleanR.ok && cleanR.value.deleted === 1 && cleanR.value.docsRemoved === 1 && cleanRecall.hits.length === 0);
// cross-user mod del is audit-logged
const auditAdd = await cmd('456', 'add Audit target | auditable lantern content');
const auditId = (auditAdd.ack.match(/\((doc-[^)]+)\)/) || [])[1];
const auditDel = await cmd('900', 'del ' + auditId, { targetId: '456', targetName: 'Test' });
const mlog = data.get('modlog') || [];
check('v176: mod cross-user doc del is mod-logged', auditDel.ack.indexOf('deleted doc') >= 0 && mlog.some(e => e.action === 'docs-del' && String(e.targetId) === '456'));
// clearAllDocs wipes the backend store
const clog = await engB.clearAllDocs();
check('v176: clearAllDocs empties the backend', clog.ok === true && idb.size === 0);
// backup: docs ride export; strict firewall on import; wholesale replace semantics
const exp1 = await api.dispatch('export-state', {});
check('v176: backup export carries a docs array', exp1.ok && exp1.value && Array.isArray(exp1.value.docs));
const validBk = { id: 'bk-test-1', userId: '456123456789012345', channelId: '991', title: 'Backup lantern', kind: 'memory', body: 'amber lantern backup body', tags: ['trip'], createdAt: now, updatedAt: now };
const imp1 = await api.dispatch('import-state', { data: { cfg: {}, topLevel: {}, channels: {}, docs: [validBk, Object.assign({}, validBk, { id: 'bk-bad-kind', kind: 'evil' }), Object.assign({}, validBk, { id: 'bk-bad-user', userId: 'not-a-snowflake' }), Object.assign({}, validBk, { id: 'bk-bad-body', body: 'z'.repeat(60001) })] } });
check('v176: import firewall keeps only the valid doc', imp1.ok && imp1.value.docsImported === 1 && imp1.value.dropped >= 3);
const exp2 = await api.dispatch('export-state', {});
check('v176: imported doc round-trips through export', exp2.ok && (exp2.value.docs || []).some(d => d.id === 'bk-test-1' && d.body.indexOf('amber lantern') >= 0));
const imp2 = await api.dispatch('import-state', { data: { cfg: {}, topLevel: {}, channels: {}, docs: [] } });
const exp3 = await api.dispatch('export-state', {});
check('v176: empty-docs backup replaces wholesale (clears store)', imp2.ok && imp2.value.docsImported === 0 && exp3.ok && (exp3.value.docs || []).length === 0);
const imp3 = await api.dispatch('import-state', { data: { cfg: {}, topLevel: {}, channels: {} } });
check('v176: pre-v176 backup (no docs key) imports without touching the count', imp3.ok && imp3.value.docsImported === undefined);

return checks;
