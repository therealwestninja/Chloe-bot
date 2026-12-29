// Run via page_eval. Real bundle + wiring with a Map-backed GM store (incl. GM_listValues).
// Covers v172 storage report + GC dispatch: grouping/sizes, link-cache prune/clear,
// news-state prune, archived-friends age drop, modlog clear, unknown-action refusal.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0;
const timers = new Map(), checks = [];
const later = (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; };
const clear = id => timers.delete(id);
const settle = async () => { for (let i = 0; i < 2500; i++) await Promise.resolve(); };
const check = (name, ok) => { if (!ok) throw Error(name); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const gm = new Map();
const DAY = 86400000;
gm.set('chloe:cfg:channelId', '999');
gm.set('chloe:cfg:channels', ['999']);
gm.set('chloe:linkcache:999', JSON.stringify({ records: [
  { key: 'youtube:oldvid', service: 'youtube', url: 'https://www.youtube.com/watch?v=oldvid', at: now - 8 * DAY, fields: { title: 'Old Video' } },
  { key: 'youtube:fresh1', service: 'youtube', url: 'https://www.youtube.com/watch?v=fresh1', at: now - 1000, fields: { title: 'Fresh Video' } }
] }));
gm.set('chloe:news:999', JSON.stringify({ byFeed: { feed1: { lastRun: now, seen: ['https://x/1'] } },
  queue: [ { qid: 'qold', at: now - 8 * DAY, items: [] }, { qid: 'qnew', at: now - 1000, items: [] } ],
  sent: [ { feed: 'feed1', at: now - 9 * DAY }, { feed: 'feed1', at: now - 1000 } ] }));
gm.set('chloe:arch:999:u:111', JSON.stringify({ id: '111', name: 'Old Friend', archivedAt: now - 200 * DAY, lastSeen: now - 200 * DAY, recent: [] }));
gm.set('chloe:arch:999:u:222', JSON.stringify({ id: '222', name: 'Recent Friend', archivedAt: now - DAY, lastSeen: now - DAY, recent: [] }));
gm.set('chloe:arch:index:999', JSON.stringify(['111', '222']));
gm.set('chloe:u:456', JSON.stringify({ id: '456', name: 'Test', interactionCount: 3, recent: [] }));
gm.set('chloe:roster:index', JSON.stringify(['456']));
gm.set('chloe:modlog', JSON.stringify([{ action: 'warn', at: now }]));
const make2 = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'gm',
  'var GM_getValue=(key,d)=>gm.has(key)?gm.get(key):(key.includes("token")?"mock-token":d), GM_setValue=(k,v)=>{gm.set(k,v);}, GM_deleteValue=(k)=>{gm.delete(k);}, GM_listValues=()=>[...gm.keys()], GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' +
  code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make2(fakeG, FakeSocket, later, clear, engines, gm);
await settle();

const rep = await api.dispatch('storage.report', {});
await settle();
const v = (rep && rep.value) || {};
const eng0 = (v.engines || [])[0] || {};
check('storage.report lists GM keys grouped with sizes', rep && rep.ok && v.listed === true && v.totalKeys >= 8 && v.totalBytes > 0
  && (v.groups || []).some(g => g.name.indexOf('Link caches') === 0 && g.keys >= 1)
  && (v.groups || []).some(g => g.name.indexOf('Archived') === 0 && g.keys >= 2));
check('storage.report engine diag: roster/archive/link/news/modlog counts', eng0.roster === 1 && eng0.archived === 2 && eng0.linkRecords === 2 && eng0.newsQueue === 2 && eng0.modlog === 1);

const prune = await api.dispatch('storage.gc', { action: 'linkcache-prune' });
await settle();
const storedLink = JSON.parse(gm.get('chloe:linkcache:999') || '{}');
const pruneRes = (((prune || {}).value || {}).results || [{}])[0].result || {};
check('gc linkcache-prune applies 7d/30 rule and persists (2 -> 1, fresh kept)', prune && prune.ok && pruneRes.before === 2 && pruneRes.after === 1
  && (storedLink.records || []).length === 1 && storedLink.records[0].key === 'youtube:fresh1');

const news = await api.dispatch('storage.gc', { action: 'news-prune' });
await settle();
const storedNews = JSON.parse(gm.get('chloe:news:999') || '{}');
const newsRes = (((news || {}).value || {}).results || [{}])[0].result || {};
check('gc news-prune expires >7d queue + sent entries and persists', news && news.ok && newsRes.queueAfter === 1 && newsRes.sentAfter === 1
  && (storedNews.queue || []).length === 1 && storedNews.queue[0].qid === 'qnew' && (storedNews.sent || []).length === 1);

const arch = await api.dispatch('storage.gc', { action: 'archive-drop-old', maxAgeDays: 90 });
await settle();
const archRes = (((arch || {}).value || {}).results || [{}])[0].result || {};
const archIdxAfter = JSON.parse(gm.get('chloe:arch:index:999') || '[]');
check('gc archive-drop-old drops only the 200d-old archived friend', arch && arch.ok && archRes.dropped === 1 && archRes.kept === 1 && archRes.scanned === 2
  && !gm.has('chloe:arch:999:u:111') && gm.has('chloe:arch:999:u:222') && archIdxAfter.join(',') === '222');

const mod = await api.dispatch('storage.gc', { action: 'modlog-clear' });
await settle();
check('gc modlog-clear deletes the modlog key', mod && mod.ok && !gm.has('chloe:modlog'));

const clr = await api.dispatch('storage.gc', { action: 'linkcache-clear' });
await settle();
const storedLink2 = JSON.parse(gm.get('chloe:linkcache:999') || '{}');
check('gc linkcache-clear empties the cache (engine mem + store agree)', clr && clr.ok && (((clr.value || {}).results || [{}])[0].result || {}).after === 0
  && (storedLink2.records || []).length === 0);

const bad = await api.dispatch('storage.gc', { action: 'nope' });
await settle();
check('gc unknown action refused', bad && bad.ok === false);

const rep2 = await api.dispatch('storage.report', {});
await settle();
const eng2 = (((rep2 || {}).value || {}).engines || [])[0] || {};
check('post-GC report reflects the cleanup (link 0, archived 1, modlog 0)', eng2.linkRecords === 0 && eng2.archived === 1 && eng2.modlog === 0);

return { version: api.getVersion(), checks };
