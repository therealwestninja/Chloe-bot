// Run via page_eval. Real bundle; wiring OG parser fixture-tested via __chloeLinkParsers;
// engine news/link behavior tested with MOCKED cfg.lookupLink / fetchLinkImage / describeImage.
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
const sends = [], logs = [], ctxs = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-3)) + ' || logs=' + JSON.stringify(logs.slice(-8))); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

// ---------- A. wiring OG parser: v173 fields ----------
const P = fakeG.__chloeLinkParsers;
check('parsers seam exposed', !!P && typeof P.parseOgMeta === 'function');
const og2 = P.parseOgMeta('<html><head><title>Fb</title><meta property="og:title" content="Story Title"><meta property="og:description" content="Story desc here.">'
  + '<meta property="og:image" content="https://img.example/hero.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">'
  + '<meta property="og:site_name" content="Daily Example"><meta property="article:author" content="Ada Reporter"><meta property="article:published_time" content="2026-01-02T03:04:05Z">'
  + '<meta name="keywords" content="widgets, robots, test"><meta name="twitter:card" content="summary_large_image"></head></html>');
check('parseOgMeta v173 author/published/tags/image size', og2.author === 'Ada Reporter' && og2.publishedAt === '2026-01-02T03:04:05Z'
  && og2.tags.join(',') === 'widgets,robots,test' && og2.imageWidth === 1200 && og2.imageHeight === 630 && og2.thumbnail === 'https://img.example/hero.jpg');
const og3 = P.parseOgMeta('<meta name="twitter:title" content="Twt Title"><meta name="twitter:image" content="https://img.example/tw.jpg"><meta name="author" content="Plain Author">');
check('parseOgMeta twitter fallbacks', og3.title === 'Twt Title' && og3.thumbnail === 'https://img.example/tw.jpg' && og3.author === 'Plain Author');
const perch = P.parseOgMeta('<html><head><meta property="og:title" content="Epic DM Generator"><meta property="og:description" content="Make epic DMs."><meta property="og:image" content="https://perchance.org/img.png"><meta property="og:site_name" content="Perchance"></head></html>');
check('parseOgMeta reads a Perchance generator page', perch.title === 'Epic DM Generator' && perch.description === 'Make epic DMs.' && perch.siteName === 'Perchance');

// ---------- B. engine harness (mocked lookup/vision) ----------
const bot = '123';
let lookupCalls = [], lookupImpl = null;
const mockLookup = (url, opts) => {
  lookupCalls.push({ url: String(url), service: opts && opts.service });
  if (lookupImpl) return lookupImpl(url, opts);
  if (String(url).indexOf('broken') >= 0) return Promise.resolve({ ok: false, reason: 'HTTP 403' });
  return Promise.resolve({ ok: true, service: 'web', url: String(url), fields: { title: 'Lookup Title', description: 'Lookup description with plenty of readable detail about the story. '.repeat(3), thumbnail: 'https://img.example/og.jpg', author: 'Ada Reporter', siteName: 'Daily Example', publishedAt: '2026-01-02', tags: ['widgets'] } });
};
let imgCalls = [];
const mockFetchImage = (url) => { imgCalls.push(String(url)); return Promise.resolve('data:image/jpeg;base64,QUJD'); };
let descCalls = [];
const mockDescribe = (dataUrl, hint, mode) => { descCalls.push({ mode: mode || '', hint: String(hint || '').slice(0, 30) }); return Promise.resolve({ ok: true, value: 'A red widget robot standing beside a river at dawn, with the word WIDGET on a sign.' }); };
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: '999', author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
let newsFnCalls = [];
const plainRespond = async (ctx) => { ctxs.push(JSON.parse(JSON.stringify(ctx.toolResults || null))); return { ok: true, value: 'Mock reply.' }; };
function makeEngine(chan, extraCfg) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: plainRespond, send: async (_ch, text) => { sends.push({ text }); return { id: '777' }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456'], lookupLink: mockLookup, fetchLinkImage: mockFetchImage, describeImage: mockDescribe,
      newsFn: async (ctx) => { newsFnCalls.push(JSON.parse(JSON.stringify({ item: ctx.item, itemText: ctx.itemText }))); return { ok: true, value: 'A tidy blurb about this story.' }; }
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
const eng = makeEngine('999', {});
check('engine exposes news enrich + embed seed', typeof eng.newsEnrichItems === 'function' && typeof eng.newsParseFeedItems === 'function' && typeof eng.seedLinksFromEmbeds === 'function' && typeof eng.linkKeyOf === 'function');

// ---------- C. feed parsing: feed-native images (v173) ----------
const RSS = '<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Feed</title>'
  + '<item><title>Widget Hour</title><link>https://news.example/ep1</link><pubDate>Mon, 01 Jan 2026 00:00:00 GMT</pubDate><description>Episode one notes.</description><itunes:duration>32:10</itunes:duration><enclosure url="https://cdn.example/ep1.mp3" type="audio/mpeg"/><media:thumbnail url="https://img.example/ep1.jpg"/></item>'
  + '<item><title>Picture Story</title><link>https://news.example/ep2</link><description>Just a picture.</description><enclosure url="https://img.example/ep2.png" type="image/png"/></item>'
  + '<item><title>Show Notes</title><link>https://news.example/ep3</link><description>Shownotes here.</description><itunes:image href="https://img.example/show.jpg"/><enclosure url="https://cdn.example/ep3.mp3" type="audio/mpeg"/></item>'
  + '<item><title>Video Post</title><link>https://news.example/ep4</link><description>Watch it.</description><media:group><media:title>Watch It Video</media:title><media:thumbnail url="https://i.ytimg.example/vi/x/hq.jpg"/></media:group></item>'
  + '<item><title>Body Image</title><link>https://news.example/ep5</link><description>Read on.</description><content:encoded><![CDATA[<img src="https://img.example/tracker.gif" width="1" height="1"><p>x</p><img src="https://img.example/body.jpg" alt="A busy body image">]]></content:encoded></item>'
  + '</channel></rss>';
const parsed = eng.newsParseFeedItems(RSS);
const byUrl = u => parsed.filter(i => i.url === u)[0] || {};
check('parse: media:thumbnail + audio enclosure split', byUrl('https://news.example/ep1').image === 'https://img.example/ep1.jpg' && byUrl('https://news.example/ep1').audio === 'https://cdn.example/ep1.mp3');
check('parse: image-only enclosure never becomes audio', byUrl('https://news.example/ep2').image === 'https://img.example/ep2.png' && byUrl('https://news.example/ep2').audio === '');
check('parse: itunes:image', byUrl('https://news.example/ep3').image === 'https://img.example/show.jpg' && byUrl('https://news.example/ep3').audio === 'https://cdn.example/ep3.mp3');
check('parse: media:group thumbnail + media:title alt', byUrl('https://news.example/ep4').image === 'https://i.ytimg.example/vi/x/hq.jpg' && byUrl('https://news.example/ep4').imageAlt === 'Watch It Video');
check('parse: content img fallback skips 1x1 tracker + takes alt', byUrl('https://news.example/ep5').image === 'https://img.example/body.jpg' && byUrl('https://news.example/ep5').imageAlt === 'A busy body image');
const ATOM = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom Pic</title><link rel="alternate" href="https://news.example/a1"/><link rel="enclosure" type="image/jpeg" href="https://img.example/atom.jpg"/><summary>Atom story.</summary></entry></feed>';
const atomParsed = eng.newsParseFeedItems(ATOM);
check('parse: Atom enclosure image link', atomParsed.length === 1 && atomParsed[0].image === 'https://img.example/atom.jpg');

// ---------- D. enrichment: lookup merge + vision describe ----------
lookupCalls = []; descCalls = []; imgCalls = [];
const drill = { title: '', url: 'https://news.example/story1', desc: '', image: '', imageAlt: '', audio: '', duration: '' };
await eng.newsEnrichItems([drill], { id: 'f1' });
await settle();
check('enrich: lookup rescues title/desc/image/author/date/tags', drill.title === 'Lookup Title' && drill.desc.length >= 30 && drill.image === 'https://img.example/og.jpg'
  && drill.creator === 'Ada Reporter' && drill.siteName === 'Daily Example' && drill.publishedAt === '2026-01-02' && (drill.tags || [])[0] === 'widgets');
// v191: news lane NEVER vision-describes automatically — image description is by-request
// only (chat link asks via attachLinkVision; cached descriptions still merge, below).
check('enrich: NO automatic vision describe on the news lane (by-request only)', descCalls.length === 0 && imgCalls.length === 0 && !drill.visionDesc);

lookupCalls = []; descCalls = []; imgCalls = [];
const fed = { title: 'Feed Story', url: 'https://news.example/story2', desc: 'Short.', image: 'https://img.example/feed.jpg', imageAlt: 'Feed alt', audio: '', duration: '' };
await eng.newsEnrichItems([fed], { id: 'f1' });
await settle();
check('enrich: feed image wins over og thumbnail, NOT described automatically', fed.image === 'https://img.example/feed.jpg' && descCalls.length === 0 && imgCalls.length === 0 && !fed.visionDesc
  && fed.metaDesc && fed.metaDesc.length > fed.desc.length);

const broken = { title: 'Broken Story', url: 'https://news.example/broken1', desc: 'Keep me.', image: '', audio: '', duration: '' };
const brokenBefore = JSON.stringify(broken);
await eng.newsEnrichItems([broken], { id: 'f1' });
await settle();
check('enrich: lookup failure leaves item untouched, never throws', JSON.stringify(broken) === brokenBefore);

// v191: the old newsDescribeImages cfg is gone — even a legacy stored `true` is inert.
const engNoDesc = makeEngine('997', { newsDescribeImages: true });
descCalls = []; imgCalls = [];
const noDescItem = { title: 'No Vision', url: 'https://news.example/story3', desc: 'Wooden desc here.', image: 'https://img.example/nv.jpg', audio: '', duration: '' };
await engNoDesc.newsEnrichItems([noDescItem], { id: 'f2' });
await settle();
check('enrich: legacy newsDescribeImages=true is inert — no vision call, lookup kept', descCalls.length === 0 && imgCalls.length === 0 && !noDescItem.visionDesc && noDescItem.creator === 'Ada Reporter');

// v191: a description cached from an earlier BY-REQUEST chat ask still rides along
// (merge only — the news lane does not generate it).
lookupImpl = (url) => Promise.resolve({ ok: true, service: 'web', url: String(url), fields: { title: 'Cached Story', description: 'Cached lookup description with enough readable detail for the length comparison to matter here.', thumbnail: 'https://img.example/cached.jpg', visionDesc: 'A cached by-request description of the picture.' } });
descCalls = []; imgCalls = [];
const cachedItem = { title: 'Cached Story', url: 'https://news.example/cached1', desc: 'Short.', image: '', audio: '', duration: '' };
await eng.newsEnrichItems([cachedItem], { id: 'f2b' });
await settle();
lookupImpl = null;
check('enrich: earlier by-request cached visionDesc still merges, zero new describe calls', cachedItem.visionDesc === 'A cached by-request description of the picture.' && descCalls.length === 0 && imgCalls.length === 0);

const engNoLookup = makeEngine('996', { newsEnrichMeta: false });
lookupCalls = []; descCalls = [];
const nlItem = { title: 'Feed Only', url: 'https://news.example/story4', desc: 'Feed desc.', image: 'https://img.example/feedonly.jpg', audio: '', duration: '' };
await engNoLookup.newsEnrichItems([nlItem], { id: 'f3' });
await settle();
check('enrich: newsEnrichMeta=false skips lookup AND never describes the feed image', lookupCalls.length === 0 && descCalls.length === 0 && imgCalls.length === 0 && !nlItem.visionDesc && nlItem.creator === undefined);

// ---------- E. compose context carries enrichment words, never URLs ----------
newsFnCalls = [];
const compItems = [{ title: 'Widget Hour', url: 'https://news.example/ep1', desc: 'Episode one notes.', metaDesc: 'A long lookup description about widgets and rivers.', visionDesc: 'A red widget robot beside a river at dawn.', creator: 'Ada Reporter', siteName: 'Daily Example', image: 'https://img.example/ep1.jpg', audio: 'https://cdn.example/ep1.mp3', duration: '32:10' }];
const comp = await eng.newsComposeText({ id: 'f1', name: 'Daily', kind: 'podcast' }, compItems, 5);
await settle();
const c0 = newsFnCalls[0] || {};
check('compose: itemText carries metaDesc + vision for podcast', (c0.itemText || '').indexOf('32:10') > 0 && (c0.itemText || '').indexOf('lookup description about widgets') > 0 && (c0.itemText || '').indexOf('red widget robot') > 0);
check('compose: newsFn item has vision/creator but no article/image URLs to copy', c0.item && c0.item.visionDesc.indexOf('red widget robot') > 0 && c0.item.creator === 'Ada Reporter'
  && c0.item.url === undefined && JSON.stringify(c0.item).indexOf('ep1.jpg') < 0 && JSON.stringify(c0.item).indexOf('news.example/ep1') < 0);
check('compose: posted item carries enrichment fields', comp.posted.length === 1 && comp.posted[0].image === 'https://img.example/ep1.jpg' && comp.posted[0].visionDesc.indexOf('red widget') > 0 && comp.posted[0].metaDesc.indexOf('lookup description') > 0);
const newsLine = eng.newsItemLine({ title: 'Plain Story', url: 'https://news.example/plain', desc: 'Feed description words here.', visionDesc: 'A pictured thing described well.' }, 'news');
check('itemLine: news kind now carries desc + vision too', newsLine.indexOf('Feed description words here') > 0 && newsLine.indexOf('A pictured thing described well') > 0);

// ---------- F. Discord embed seeding + prefetch gates (chat lane) ----------
const mention = (content, fields) => mk(Object.assign({ content, mentions: [{ id: bot }] }, fields || {}));
async function drainForSends(target, tries = 70) {
  for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); await settle(); }
}
// F1: embed metadata seeds the cache directly (no fetch)
eng.seedLinksFromEmbeds({ content: 'read this https://example.com/embed-story', embeds: [{ url: 'https://example.com/embed-story', title: 'Embed Revealed Title', description: 'Embed description text.', author: { name: 'Embed Author' }, provider: { name: 'Embed Site' }, image: { url: 'https://img.example/embed.jpg' }, type: 'rich' }] });
await settle();
const embRec = await eng.lookupLinkRecord('https://example.com/embed-story', {});
check('embed seed: lookup serves Discord-revealed metadata from cache', embRec.ok && embRec.rec.fields.title === 'Embed Revealed Title' && embRec.rec.fields.creator === 'Embed Author'
  && embRec.rec.fields.thumbnail === 'https://img.example/embed.jpg' && lookupCalls.filter(c => c.url.indexOf('embed-story') >= 0).length === 0);
// F2: a second, poorer embed does not clobber the seeded record
eng.seedLinksFromEmbeds({ content: 'https://example.com/embed-story', embeds: [{ url: 'https://example.com/embed-story', title: 'Poor Echo', description: '', type: 'rich' }] });
await settle();
const embRec2 = await eng.lookupLinkRecord('https://example.com/embed-story', {});
check('embed seed: later echo never clobbers the cached record', embRec2.ok && embRec2.rec.fields.title === 'Embed Revealed Title');

eng.start(); await settle();
// F3: mentioned web link WITH a seeded embed -> brief from cache, zero fetches
lookupCalls = [];
const s3 = sends.length;
inbox.push(mention('<@' + bot + '> what is this https://example.com/embed-story'));
await drainForSends(s3 + 1);
const ctxF3 = ctxs[ctxs.length - 1];
check('prefetch: embed-cached web link briefs without fetching', sends.length > s3 && Array.isArray(ctxF3) && ctxF3[0] && ctxF3[0].result.indexOf('Embed Revealed Title') > 0
  && lookupCalls.filter(c => c.url.indexOf('embed-story') >= 0).length === 0);
// F4: mentioned web link with NO embed and linkPrefetchWeb off -> no auto-fetch, no seed
lookupCalls = [];
const s4 = sends.length;
inbox.push(mention('<@' + bot + '> what is this https://example.com/plain-web'));
await drainForSends(s4 + 1);
const ctxF4 = ctxs[ctxs.length - 1];
check('prefetch: plain web link not auto-fetched by default', sends.length > s4 && lookupCalls.filter(c => c.url.indexOf('plain-web') >= 0).length === 0
  && !(ctxF4 && ctxF4[0] && ctxF4[0].result && ctxF4[0].result.indexOf('Lookup Title') > 0));
// F5: linkPrefetchWeb:true engine auto-fetches the same shape of link
const engWeb = makeEngine('995', { linkPrefetchWeb: true });
engWeb.start(); await settle();
lookupCalls = [];
const s5 = sends.length;
inbox.push(mk({ channel_id: '995', content: '<@' + bot + '> what is this https://example.com/web-optin', mentions: [{ id: bot }] }));
await drainForSends(s5 + 1);
const ctxF5 = ctxs[ctxs.length - 1];
check('prefetch: linkPrefetchWeb=true fetches generic web links', sends.length > s5 && lookupCalls.filter(c => c.url.indexOf('web-optin') >= 0).length === 1
  && Array.isArray(ctxF5) && ctxF5[0] && ctxF5[0].result.indexOf('Lookup Title') > 0);

return { version: api.getVersion(), checks };
