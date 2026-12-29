// Run via page_eval. Real bundle; wiring parsers fixture-tested via the __chloeLinkParsers
// seam; engine behavior tested with a MOCKED cfg.lookupLink (no network, no Discord).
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
const sends = [], logs = [], ctxs = [], imgCtxs = [];
const check = (name, ok) => { if (!ok) throw Error(name + ' || sends=' + JSON.stringify(sends.slice(-4)) + ' || logs=' + JSON.stringify(logs.slice(-8)) + ' || ctxs=' + JSON.stringify(ctxs.slice(-2)).slice(0, 1200)); checks.push(name); };
const fakeG = {};
const engines = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
const { engine, api } = make(fakeG, FakeSocket, later, clear, engines);

// ---------- A. wiring parser seams (pure fixtures) ----------
const P = fakeG.__chloeLinkParsers;
check('parsers seam exposed', !!P && typeof P.parseYouTubeMeta === 'function' && typeof P.parseOgMeta === 'function');
check('youtubeIdFromUrl watch/youtu.be/shorts', P.youtubeIdFromUrl('https://www.youtube.com/watch?v=QhIs1k8yuPU&t=9') === 'QhIs1k8yuPU'
  && P.youtubeIdFromUrl('https://youtu.be/QhIs1k8yuPU?si=x') === 'QhIs1k8yuPU'
  && P.youtubeIdFromUrl('https://www.youtube.com/shorts/QhIs1k8yuPU') === 'QhIs1k8yuPU'
  && P.youtubeIdFromUrl('https://example.com/watch?v=abc123') === 'abc123');
check('isoDurToSec + fmtDurSeconds', P.isoDurToSec('PT1H2M3S') === 3723 && P.isoDurToSec('PT4M33S') === 273 && P.isoDurToSec('PT45S') === 45
  && P.isoDurToSec('95') === 95 && P.isoDurToSec('junk') === null && P.isoDurToSec('') === null
  && P.fmtDurSeconds(3723) === '1:02:03' && P.fmtDurSeconds(273) === '4:33' && P.fmtDurSeconds(45) === '0:45');
check('linkServiceOf routes', P.linkServiceOf('https://www.youtube.com/watch?v=x') === 'youtube' && P.linkServiceOf('https://youtu.be/x') === 'youtube'
  && P.linkServiceOf('https://en.wikipedia.org/wiki/Widget') === 'wikipedia' && P.linkServiceOf('https://starwars.fandom.com/wiki/Luke') === 'fandom'
  && P.linkServiceOf('https://perchance.org/book-maker') === 'perchance' && P.linkServiceOf('https://example.com/x') === 'web');
check('metaContent both attribute orders + entities', P.metaContent('<meta property="og:title" content="A &amp; B">', 'og:title') === 'A & B'
  && P.metaContent("<meta content='Desc here' name='twitter:description'>", 'twitter:description') === 'Desc here'
  && P.metaContent('<meta name="x" content="y">', 'og:title') === '');
const og = P.parseOgMeta('<html><head><title>Fallback T</title><meta property="og:title" content="OG Title"><meta property="og:description" content="OG Desc"><meta property="og:site_name" content="Perchance"><meta property="og:image" content="https://x/img.png"><meta property="og:image:alt" content="A widget diagram"></head></html>');
check('parseOgMeta', og.title === 'OG Title' && og.description === 'OG Desc' && og.siteName === 'Perchance' && og.thumbnail === 'https://x/img.png' && og.imageAlt === 'A widget diagram');
check('firstImgAlt fallback', P.firstImgAlt('<p><img src="a.jpg" alt="A red barn at sunset over fields"></p>') === 'A red barn at sunset over fields' && P.firstImgAlt('<img alt="tiny">') === '');
const ytHtml = '<html><head>'
  + '<meta property="og:title" content="Real Title - YouTube"><meta property="og:description" content="The real description.">'
  + '<meta property="og:image" content="https://i.ytimg.com/vi/x/hq.jpg"><meta name="keywords" content="widgets, explained, test">'
  + '<meta itemprop="duration" content="PT4M33S"><meta itemprop="publishDate" content="2024-01-02T15:04:05-08:00">'
  + '<script>var x={"videoDetails":{"title":"Real Title","lengthSeconds":"273","viewCount":"12345","shortDescription":"json desc","author":"Json Author"}};</script>'
  + '<div>"playerMicroformatRenderer":{"publishDate":"2024-01-02T15:04:05-08:00","ownerChannelName":"Micro Chan"}</div>'
  + '<div>"related":{"viewCount":"999999"}}</div></head></html>';
const ytf = P.parseYouTubeMeta(ytHtml, { title: 'OEmbed Title', author_name: 'OEmbed Author', thumbnail_url: 'https://i.ytimg.com/oe.jpg' });
check('parseYouTubeMeta merges og+oembed+details', ytf.title === 'Real Title' && ytf.creator === 'OEmbed Author' && ytf.description === 'The real description.'
  && ytf.durationSec === 273 && ytf.durationText === '4:33' && ytf.viewCount === '12345' && ytf.uploadDate === '2024-01-02'
  && ytf.tags.join(',') === 'widgets,explained,test');
const ytf2 = P.parseYouTubeMeta('<meta property="og:title" content="Only OG">', null);
check('parseYouTubeMeta og-only fallback', ytf2.title === 'Only OG' && ytf2.durationSec === null && ytf2.creator === null);
const ytf3 = P.parseYouTubeMeta('<meta property="og:title" content="T - YouTube"><meta property="og:description" content="Short."><script>{"videoDetails":{"shortDescription":"LONGDESC full text wins here","lengthSeconds":"61","viewCount":"7"}}</script>', null);
check('parseYouTubeMeta longest description + title suffix strip', ytf3.description.indexOf('LONGDESC') === 0 && ytf3.title === 'T' && ytf3.durationText === '1:01');
// v163 caption parsers (rotated from youtube-transcript-api + YouTubeTLDR)
const capHtml = '<script>{"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":['
  + '{"baseUrl":"https://www.youtube.com/api/timedtext?v=x&lang=en&fmt=srv3","name":{"runs":[{"text":"English"}]},"languageCode":"en","kind":"asr","isTranslatable":true},'
  + '{"baseUrl":"https://www.youtube.com/api/timedtext?v=x&lang=en&variant=punctuated&fmt=srv3","name":{"runs":[{"text":"English (auto)"}]},"languageCode":"en","kind":"asr","isTranslatable":true},'
  + '{"baseUrl":"https://www.youtube.com/api/timedtext?v=x&lang=es&fmt=srv3","name":{"runs":[{"text":"Spanish"}],"simpleText":"Spanish"},"languageCode":"es","isTranslatable":true}'
  + '],"translationLanguages":[{"languageName":{"runs":[{"text":"Spanish"}]},"languageCode":"es"},{"languageName":{"runs":[{"text":"French"}]},"languageCode":"fr"}]}}}</script>';
const caps = P.parseCaptionTracks(capHtml);
check('parseCaptionTracks manual/asr/punctuated + translation languages', caps.tracks.length === 3 && caps.tracks[0].generated === true && caps.tracks[1].punctuated === true && caps.tracks[2].generated === false && caps.tracks[2].name === 'Spanish' && caps.translationLanguages.map(t => t.languageCode).join(',') === 'es,fr');
check('selectCaptionTrack prefs (manual > punctuated > plain ASR)', P.selectCaptionTrack(caps.tracks, ['es']).languageCode === 'es' && P.selectCaptionTrack(caps.tracks, ['en']).punctuated === true && P.selectCaptionTrack(caps.tracks, ['fr']).languageCode === 'es' && P.selectCaptionTrack([], ['en']) === null);
const j3 = P.parseJson3Captions({ events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'one two three four ' }] }, { tStartMs: 2000, dDurationMs: 2000, segs: [{ utf8: 'one two three four five six' }] }, { tStartMs: 4000, segs: [{ utf8: '\n' }] }, { tStartMs: 4000, dDurationMs: 1000, segs: [{ utf8: 'seven eight nine ten' }] }] });
check('parseJson3Captions joins segs + dedupes rolling extension', j3.length === 3 && j3[0].text === 'one two three four' && j3[1].text === 'five six' && j3[1].start === 2 && j3[2].text === 'seven eight nine ten');
const sx = P.parseSrv3Captions('<transcript><text start="0" dur="2">Hello &amp; <font>brave</font></text><text start="2" dur="2">brave new world</text></transcript>');
check('parseSrv3Captions entities + tag strip + timings', sx.length === 2 && sx[0].text === 'Hello & brave' && sx[1].start === 2 && sx[1].dur === 2);

// ---------- B. engine pure helpers + mocked transport ----------
const ch = '999', bot = '123';
const YT = 'https://www.youtube.com/watch?v=QhIs1k8yuPU';
const YTFIELDS = {
  title: 'Test Video: Widgets Explained', creator: 'Widget Works',
  description: 'HANDLEDESC ' + 'word '.repeat(220) + 'LYRICSSTART first line of the song second line here ENDLYRICS ' + 'word '.repeat(220),
  durationSec: 273, durationText: '4:33', viewCount: '12345', uploadDate: '2024-01-02',
  tags: ['widgets', 'explained'], thumbnail: 'https://i.ytimg.com/vi/x/maxres.jpg', videoId: 'QhIs1k8yuPU'
};
let lookupCalls = [], lookupImpl = null;
const mockLookup = (url, opts) => {
  lookupCalls.push({ url: String(url), service: opts && opts.service });
  if (lookupImpl) return lookupImpl(url, opts);
  if (String(url).indexOf('broken') >= 0) return Promise.resolve({ ok: false, reason: 'HTTP 403' });
  if (String(url).indexOf('youtube') >= 0 || String(url).indexOf('youtu.be') >= 0)
    return Promise.resolve({ ok: true, service: 'youtube', url: YT, fields: Object.assign({}, YTFIELDS) });
  if (String(url).indexOf('wikipedia') >= 0)
    return Promise.resolve({ ok: true, service: 'wikipedia', url: 'https://en.wikipedia.org/wiki/Widget', fields: { title: 'Widget', description: 'A widget.', extractText: 'A widget is a small component. WIKITEXT here.', siteName: 'Wikipedia' } });
  if (String(url).indexOf('example.com') >= 0)
    return Promise.resolve({ ok: true, service: 'web', url: String(url), fields: { title: 'Example Page', description: 'Example description.', siteName: 'example.com' } });
  return Promise.resolve({ ok: false, reason: 'mock: unhandled url' });
};
let inbox = [];
const mk = (fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(++msgSeq)), channel_id: ch, author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
const mention = (content, authorId) => mk({ content, mentions: [{ id: bot }], author: { id: authorId || '456', username: 'Test' } });
async function drainForSends(target, tries = 60) {
  for (let i = 0; i < tries && sends.length < target; i++) { await advance(1000); await settle(); }
}
let respondText = 'Mock reply.';
const plainRespond = async (ctx) => { ctxs.push(JSON.parse(JSON.stringify(ctx.toolResults || null))); imgCtxs.push(ctx.linkImages ? ctx.linkImages.map(i => ({ kind: i.kind || null, service: i.service, dataUrl: String(i.dataUrl).slice(0, 24) })) : null); return { ok: true, value: respondText }; };
let imgCalls = [];
const mockFetchImage = (url) => { imgCalls.push(String(url)); if (String(url).indexOf('brokenimg') >= 0) return Promise.resolve(null); return Promise.resolve('data:image/jpeg;base64,QUJD'); };
let attachImgCalls = [];
const mockFetchAttachImage = (url) => { attachImgCalls.push(String(url)); if (String(url).indexOf('broken') >= 0) return Promise.resolve(null); return Promise.resolve('data:image/png;base64,QUJD'); };
let transcriptImpl = null, transcriptCalls = [];
const mockFetchTranscript = (ref, opts) => {
  transcriptCalls.push(String(ref));
  if (transcriptImpl) return transcriptImpl(ref, opts);
  if (String(ref).indexOf('nocap') >= 0) return Promise.resolve({ ok: false, reason: 'no captions found for this video' });
  const snippets = [];
  for (let i = 0; i < 40; i++) snippets.push({ start: i * 30, dur: 28, text: i === 24 ? 'neon river running through the midnight city' : 'spoken word number ' + i + ' about widgets and shipping' });
  return Promise.resolve({ ok: true, videoId: String(ref), language: 'English', languageCode: 'en', isGenerated: true, captionLangs: [{ code: 'en', generated: true }], translationLanguages: ['es', 'fr'], snippets });
};
function makeEngine(chan, extraCfg) {
  const e = engine.createEngine({
    log: (...a) => logs.push(a.join(' ')),
    clock: { now: () => now },
    store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
    transport: { getMessagesAfter: (channel, cursor) => inbox.filter(m => channel === chan && m.channel_id === chan && (!cursor || BigInt(m.id) > BigInt(cursor))) },
    config: Object.assign({
      defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
      respond: plainRespond, send: async (_ch, text, opts) => { sends.push({ text, to: opts && opts.replyTo }); return { id: '777' }; },
      channelId: chan, botUserId: bot, addressMode: 'mention', chanRemember: false,
      pollIntervalMs: 30000, adaptivePolling: false, replyResume: false, backgroundText: true,
      modList: ['456'], lookupLink: mockLookup, fetchLinkImage: mockFetchImage, fetchAttachmentImage: mockFetchAttachImage, fetchTranscript: mockFetchTranscript
    }, extraCfg || {})
  });
  engines[chan] = e;
  return e;
}
const eng = makeEngine(ch, {});
check('engine pure helpers exposed', typeof eng.extractLinks === 'function' && typeof eng.formatLinkBrief === 'function' && typeof eng.classifyLink === 'function');
check('extractLinks trims + normalizes', JSON.stringify(eng.extractLinks('see https://www.youtube.com/watch?v=QhIs1k8yuPU, and (www.example.com/x)'))
  === JSON.stringify([YT, 'https://www.example.com/x']));
check('classifyLink', eng.classifyLink(YT) === 'youtube' && eng.classifyLink('https://en.wikipedia.org/wiki/X') === 'wikipedia'
  && eng.classifyLink('https://a.fandom.com/wiki/B') === 'fandom' && eng.classifyLink('https://perchance.org/epic-dm') === 'perchance'
  && eng.classifyLink('https://example.com/') === 'web' && eng.classifyLink('not a link') === null);
const demoRec = { service: 'youtube', url: YT, fields: Object.assign({}, YTFIELDS) };
const brief0 = eng.formatLinkBrief(demoRec, '');
check('brief default drops duration/views/date/tags/thumbnail', brief0.indexOf('HANDLEDESC') > 0);
check('brief default has no 4:33/12345/2024/ytimg', brief0.indexOf('4:33') < 0 && brief0.indexOf('12345') < 0 && brief0.indexOf('2024-01-02') < 0 && brief0.indexOf('ytimg') < 0 && brief0.indexOf('Tags:') < 0);
check('brief focus surfaces asked fields only', eng.formatLinkBrief(demoRec, 'how long is it?').indexOf('Duration: 4:33') > 0
  && eng.formatLinkBrief(demoRec, 'how many views?').indexOf('Views: 12345') > 0
  && eng.formatLinkBrief(demoRec, 'when was it uploaded?').indexOf('2024-01-02') > 0
  && eng.formatLinkBrief(demoRec, 'what tags?').indexOf('Tags: widgets, explained') > 0);
check('linkFollowupIntent', eng.linkFollowupIntent('how long is that video?') === true
  && eng.linkFollowupIntent('what do the comments say about it?') === true
  && eng.linkFollowupIntent('when was it uploaded') === true
  && eng.linkFollowupIntent('what are the lyrics for that song?') === true
  && eng.linkFollowupIntent('when does the chorus start in that video?') === true
  && eng.linkFollowupIntent('hello everyone') === false
  && eng.linkFollowupIntent('what is this link') === false);
check('brief lyrics ask windows into full text', eng.formatLinkBrief(demoRec, 'what are the lyrics for that song?').indexOf('LYRICSSTART') > 0);
check('brief default excludes deep lyrics marker', eng.formatLinkBrief(demoRec, '').indexOf('LYRICSSTART') < 0);
const tsRec = { service: 'youtube', url: YT, fields: { title: 'T', description: ('Intro stuff here. 0:00 Opening Titles 1:24 Verse One 2:10 Chorus 3:05 Guitar Solo 4:40 Outro ' + 'filler words here '.repeat(80)) } };
const tsBrief = eng.formatLinkBrief(tsRec, 'what are the timestamps in that video?');
check('brief timestamps ask extracts chapter list', tsBrief.indexOf('0:00 Opening Titles') > 0 && tsBrief.indexOf('1:24 Verse One') > 0 && tsBrief.indexOf('3:05 Guitar Solo') > 0);
check('linkTextWindow pure', eng.linkTextWindow('aaa stuff Lyrics: hello world bbb', 'what are the lyrics?').text.indexOf('Lyrics: hello') > 0);
const altRec = { service: 'youtube', url: YT, fields: Object.assign({}, YTFIELDS, { imageAlt: 'A cat sitting on a keyboard' }) };
check('brief ALT only on image asks', eng.formatLinkBrief(altRec, '').indexOf('Image alt text') < 0
  && eng.formatLinkBrief(altRec, 'what is in the thumbnail?').indexOf('Image alt text: A cat sitting on a keyboard') > 0
  && eng.linkImageAsk('describe the poster image please') === true && eng.linkImageAsk('how long is it') === false);
check('selectImageAttachable png/type-only ok, gif+oversize+exe rejected', (() => {
  const sel = eng.selectImageAttachable([{ filename: 'cat.png', size: 100, url: 'https://cdn.discordapp.com/a/cat.png', content_type: 'image/png' }]);
  const selType = eng.selectImageAttachable([{ filename: 'blob', size: 100, url: 'https://cdn.discordapp.com/a/x', content_type: 'image/webp' }]);
  const gif = eng.selectImageAttachable([{ filename: 'dance.gif', size: 100, url: 'https://cdn.discordapp.com/a/d.gif', content_type: 'image/gif' }]);
  const big = eng.selectImageAttachable([{ filename: 'huge.png', size: 9000000, url: 'https://cdn.discordapp.com/a/h.png', content_type: 'image/png' }]);
  const exe = eng.selectImageAttachable([{ filename: 'run.exe', size: 100, url: 'https://cdn.discordapp.com/a/r.exe', content_type: 'application/octet-stream' }]);
  const quoted = eng.quotedImageRef({ referenced_message: { attachments: [{ filename: 'q.jpg', size: 10, url: 'https://cdn.discordapp.com/a/q.jpg' }] } });
  return sel.length === 1 && sel[0].filename === 'cat.png' && selType.length === 1 && gif.length === 0 && big.length === 0 && exe.length === 0 && !!quoted && quoted.filename === 'q.jpg';
})());
check('linkRemakeIntent', eng.linkRemakeIntent('remake this thumbnail for me') === true
  && eng.linkRemakeIntent('can you redraw that poster?') === true
  && eng.linkRemakeIntent('remake this picture in watercolour') === true
  && eng.linkRemakeIntent('make another one like this image') === true
  && eng.linkRemakeIntent('draw this thumbnail art https://www.youtube.com/watch?v=4n6D8lB0A9w') === true   // v164 reported bug phrasing
  && eng.linkRemakeIntent('what is in the thumbnail?') === false
  && eng.linkRemakeIntent('draw a cat') === false);
check('brief visionDesc gated + thumbnail-again follow-up intent', (() => {
  const vdRec = { service: 'youtube', url: YT, fields: Object.assign({}, YTFIELDS, { visionDesc: 'A red barn beside a lake at sunset' }) };
  return eng.formatLinkBrief(vdRec, 'what was in that thumbnail again?').indexOf('already seen') > 0
    && eng.formatLinkBrief(vdRec, 'what was in that thumbnail again?').indexOf('red barn') > 0
    && eng.linkFollowupIntent('what was in that thumbnail again?') === true;
})());
// v163 transcript pure helpers + brief integration
const tlines = [];
for (let i = 0; i < 40; i++) tlines.push('[' + Math.floor(i / 2) + ':' + (i % 2 ? '30' : '00') + '] ' + (i === 24 ? 'neon river tonight' : 'spoken word number ' + i + ' about widgets'));
const ttText = tlines.join('\n');
const trec = { service: 'youtube', url: YT, fields: Object.assign({}, YTFIELDS, { transcriptText: ttText, transcriptLang: 'English', transcriptGenerated: true, captionLangs: ['en (auto)', 'es'], translationLangs: ['fr'], captionsChecked: true }) };
check('isTranscriptAsk + compoundDrawIntent', eng.isTranscriptAsk('what does she say at 12:34?') === true && eng.isTranscriptAsk('how long is it?') === false && eng.isTranscriptAsk('summarize this video') === true
  && eng.compoundDrawIntent('Look up the lyrics for this song ' + YT + ' and draw an image based on its lyrics') === true
  && eng.compoundDrawIntent('draw this thumbnail art https://www.youtube.com/watch?v=4n6D8lB0A9w') === true   // v164
  && eng.compoundDrawIntent('draw a cat') === false && eng.compoundDrawIntent('what is this ' + YT) === false);
check('transcriptWindow timestamp snap + summarize head', eng.transcriptWindow(ttText, 'at 12:00').text.indexOf('neon river') > 0 && eng.transcriptWindow(ttText, 'at 12:00').note.indexOf('12:00') > 0 && eng.transcriptWindow(ttText, 'summarize this video').text.indexOf('number 0') > 0);
check('brief transcript ask shows caption window + ASR caveat', eng.formatLinkBrief(trec, 'what does she say at 12:00?').indexOf('Transcript (English, auto-generated captions') > 0 && eng.formatLinkBrief(trec, 'what does she say at 12:00?').indexOf('neon river') > 0);
check('brief languages ask lists caption tracks', eng.formatLinkBrief(trec, 'what caption languages are available?').indexOf('Caption tracks: en (auto), es') > 0 && eng.formatLinkBrief(trec, 'what caption languages are available?').indexOf('(translatable into: fr)') > 0);
check('brief no-captions honest line', eng.formatLinkBrief({ service: 'youtube', url: YT, fields: Object.assign({}, YTFIELDS, { captionsChecked: true, captionLangs: [] }) }, 'what is the transcript of this song?').indexOf('Captions: none available') > 0);

eng.start(); await settle();
const ytCalls = () => lookupCalls.filter(c => c.service === 'youtube').length;

// 1. natural mention with a YouTube link -> brief seeded into first respond
let m1 = mention('<@' + bot + '> what is this link ' + YT);
inbox.push(m1); await drainForSends(1);
const ctx1 = ctxs[ctxs.length - 1];
check('mention+link replies with seeded lookup brief', sends.length >= 1 && Array.isArray(ctx1) && ctx1[0] && ctx1[0].verb === 'lookup'
  && ctx1[0].result.indexOf('Title: Test Video: Widgets Explained') > 0 && ctx1[0].result.indexOf('HANDLEDESC') > 0
  && ctx1[0].result.indexOf('Channel: Widget Works') > 0);
check('seeded brief drops duration/views/date/thumbnail/deep-lyrics', ctx1[0].result.indexOf('4:33') < 0 && ctx1[0].result.indexOf('12345') < 0 && ctx1[0].result.indexOf('ytimg') < 0 && ctx1[0].result.indexOf('LYRICSSTART') < 0);
check('transport called once for youtube', ytCalls() === 1);
// 2. full record persisted in cache
const cached = data.get('linkcache:' + ch);
check('full record cached (incl. dropped fields)', !!cached && cached.records.length >= 1 && cached.records[0].key.indexOf('youtube:') === 0
  && cached.records[0].fields.durationText === '4:33' && cached.records[0].fields.description.length > 1000);
// 3. same link via youtu.be -> cache hit, no refetch
const baseSends = sends.length, baseCtx = ctxs.length;
inbox.push(mention('<@' + bot + '> and this one? https://youtu.be/QhIs1k8yuPU', '457'));
await drainForSends(baseSends + 1);
check('second mention of same video uses cache (no refetch)', ytCalls() === 1 && ctxs.length > baseCtx && ctxs[ctxs.length - 1] && ctxs[ctxs.length - 1][0].verb === 'lookup');
// 4. follow-up without URL -> cached brief with the asked field
inbox.push(mention('<@' + bot + '> how long is that video?'));
await drainForSends(sends.length + 1);
const ctx4 = ctxs[ctxs.length - 1];
check('follow-up reuses cache + surfaces duration on ask', ytCalls() === 1 && ctx4 && ctx4[0].result.indexOf('Duration: 4:33') > 0);
// 5. comments honesty
inbox.push(mention('<@' + bot + '> what do the comments say about it?'));
await drainForSends(sends.length + 1);
const ctx5 = ctxs[ctxs.length - 1];
check('comments ask answered honestly (never fetched)', !!ctx5 && ctx5[0].result.indexOf('Comments: not fetched') > 0);
// 5b. lyrics follow-up -> cached full-text window seeded, no refetch
inbox.push(mention('<@' + bot + '> what are the lyrics for that song?'));
await drainForSends(sends.length + 1);
const ctxL = ctxs[ctxs.length - 1];
check('lyrics follow-up seeds cached transcript window (no metadata refetch)', ytCalls() === 1 && !!ctxL && ctxL[0].verb === 'transcript' && ctxL[0].result.indexOf('Transcript (') > 0 && ctxL[0].result.indexOf('spoken word number 0') > 0 && transcriptCalls.length === 1);
// 6. generic web link in a mention is NOT auto-prefetched
const callsBefore = lookupCalls.length;
inbox.push(mention('<@' + bot + '> what is https://example.com/page'));
await drainForSends(sends.length + 1);
check('generic web mention does not prefetch', lookupCalls.length === callsBefore);
await advance(6000);
// 7. deterministic command, focus=views (cache hit, no AI)
const aiBefore = ctxs.length;
inbox.push(mk({ content: '!chloe lookup ' + YT + ' views' }));
await drainForSends(sends.length + 1);
const ack7 = sends[sends.length - 1].text;
check('!chloe lookup <url> views is deterministic (no AI)', ack7.indexOf('Views: 12345') > 0 && ack7.indexOf('Title: Test Video') > 0 && ctxs.length === aiBefore && ytCalls() === 1);
// 8. explicit generic web lookup via command DOES fetch
inbox.push(mk({ content: '!chloe lookup https://example.com/page', author: { id: '457', username: 'Other' } }));
await drainForSends(sends.length + 1);
check('!chloe lookup fetches generic web meta', sends[sends.length - 1].text.indexOf('Title: Example Page') > 0
  && lookupCalls.some(c => c.url.indexOf('example.com') >= 0));
await advance(6000);
// 9. failing lookup is fail-open (reply still happens, no seed)
const ctxN = ctxs.length;
inbox.push(mention('<@' + bot + '> what is this https://www.youtube.com/watch?v=broken99'));
await drainForSends(sends.length + 1);
const ctx9 = ctxs[ctxs.length - 1];
check('failed lookup seeds honest failure note (reply still happens)', ctxs.length > ctxN && !!ctx9 && ctx9[0].verb === 'lookup'
  && ctx9[0].result.indexOf('Link lookup failed') === 0 && ctx9[0].result.indexOf('do not guess') > 0
  && logs.some(l => l.indexOf('[chloe.link] prefetch failed') >= 0));
await advance(6000);
// 10. job path (mod) with focus only -> most recent cached record (the wiki one after step 11? use youtube explicitly via do+url+focus)
inbox.push(mk({ content: '!chloe do {"task":"lookup","args":{"url":"' + YT + '","focus":"when was it uploaded"}}' }));
await drainForSends(sends.length + 1);
check('do lookup job surfaces upload date on focus', sends[sends.length - 1].text.indexOf('Uploaded/published: 2024-01-02') > 0);
await advance(6000);
// 11. Wikipedia prefetch
inbox.push(mention('<@' + bot + '> what is this https://en.wikipedia.org/wiki/Widget'));
await drainForSends(sends.length + 1);
const ctx11 = ctxs[ctxs.length - 1];
check('wikipedia mention prefetches summary', !!ctx11 && ctx11[0].verb === 'lookup' && ctx11[0].result.indexOf('Wikipedia article') > 0 && ctx11[0].result.indexOf('WIKITEXT') > 0);
// 12. native reply to someone else's link post: quoted link is scanned
const ytBefore12 = ytCalls();
inbox.push(mk({ content: '<@' + bot + '> what is this?', mentions: [{ id: bot }], referenced_message: { id: '1583100000000000001', content: 'you have to see this https://www.youtube.com/watch?v=QhIs1k8yuPU', author: { id: '457', username: 'Other' } } }));
await drainForSends(sends.length + 1);
const ctxR = ctxs[ctxs.length - 1];
check('native reply to a link post seeds the quoted link', !!ctxR && ctxR[0].verb === 'lookup' && ctxR[0].result.indexOf('Title: Test Video') > 0 && ytCalls() === ytBefore12);
// 13. thumbnail ask -> vision image attached (dataUrl never persisted)
const imgBefore13 = imgCalls.length;
inbox.push(mention('<@' + bot + '> what is in the thumbnail of this ' + YT));
await drainForSends(sends.length + 1);
const img13 = imgCtxs[imgCtxs.length - 1];
check('thumbnail ask attaches vision image', !!img13 && img13.length === 1 && img13[0].dataUrl.indexOf('data:image/jpeg') === 0 && imgCalls.length === imgBefore13 + 1
  && JSON.stringify(data.get('linkcache:' + ch)).indexOf('QUJD') < 0);
// 14. thin description -> auto-vision on a generic ask
lookupImpl = (url) => String(url).indexOf('autoVis1234') >= 0
  ? Promise.resolve({ ok: true, service: 'youtube', url: 'https://www.youtube.com/watch?v=autoVis1234', fields: { title: 'Thin Desc Video', creator: 'TC', description: 'Tiny desc.', thumbnail: 'https://i.ytimg.com/vi/auto/hq.jpg', durationText: '1:00' } })
  : Promise.resolve({ ok: false, reason: 'n/a' });
inbox.push(mention('<@' + bot + '> what is this link https://www.youtube.com/watch?v=autoVis1234'));
await drainForSends(sends.length + 1);
lookupImpl = null;
const img14 = imgCtxs[imgCtxs.length - 1];
check('thin description auto-attaches vision image', !!img14 && img14.length === 1 && img14[0].dataUrl.indexOf('data:image/jpeg') === 0);
// 15. image fetch failure -> reply still happens, no image attached
lookupImpl = (url) => String(url).indexOf('brokenImg12') >= 0
  ? Promise.resolve({ ok: true, service: 'youtube', url: 'https://www.youtube.com/watch?v=brokenImg12', fields: { title: 'Broken Img Video', creator: 'TC', description: 'word '.repeat(60), thumbnail: 'https://i.ytimg.com/vi/brokenimg/hq.jpg' } })
  : Promise.resolve({ ok: false, reason: 'n/a' });
const sendsBefore15 = sends.length;
inbox.push(mention('<@' + bot + '> describe the thumbnail https://www.youtube.com/watch?v=brokenImg12'));
await drainForSends(sendsBefore15 + 1);
lookupImpl = null;
check('image fetch failure fails open (reply, no vision)', sends.length > sendsBefore15 && imgCtxs[imgCtxs.length - 1] === null);
// 16. vision-description caching: her thumbnail reply is stored on the record and reused text-only later
lookupImpl = (url) => String(url).indexOf('visionDesc12') >= 0
  ? Promise.resolve({ ok: true, service: 'youtube', url: 'https://www.youtube.com/watch?v=visionDesc12', fields: { title: 'Vision Desc Video', creator: 'TC', description: 'word '.repeat(60), thumbnail: 'https://i.ytimg.com/vi/vd/hq.jpg', durationText: '1:00' } })
  : Promise.resolve({ ok: false, reason: 'n/a' });
respondText = 'The thumbnail shows a red barn beside a lake at sunset, with snow mountains behind it.';
inbox.push(mention('<@' + bot + '> what is in the thumbnail of this https://www.youtube.com/watch?v=visionDesc12'));
await drainForSends(sends.length + 1);
const vdCache1 = (data.get('linkcache:' + ch) || {}).records.find(r => r.key === 'youtube:visionDesc12');
check('thumbnail description reply cached on the link record', !!vdCache1 && String(vdCache1.fields.visionDesc || '').indexOf('red barn') > 0
  && imgCtxs[imgCtxs.length - 1] && imgCtxs[imgCtxs.length - 1][0].kind === 'link');
respondText = 'Mock reply.';
const imgN16 = imgCalls.length;
inbox.push(mention('<@' + bot + '> what was in that thumbnail again?'));
await drainForSends(sends.length + 1);
const ctx16 = ctxs[ctxs.length - 1];
check('later thumbnail ask reuses cached description (no re-attach, no refetch)', !!ctx16 && ctx16[0].verb === 'lookup' && ctx16[0].result.indexOf('red barn') > 0 && ctx16[0].result.indexOf('already seen') > 0
  && imgCtxs[imgCtxs.length - 1] === null && imgCalls.length === imgN16);
// 16b. a refetch after TTL expiry preserves the cached description
await advance(3700000);
inbox.push(mention('<@' + bot + '> what is this link https://www.youtube.com/watch?v=visionDesc12'));
await drainForSends(sends.length + 1);
lookupImpl = null;
const vdCache2 = (data.get('linkcache:' + ch) || {}).records.find(r => r.key === 'youtube:visionDesc12');
check('refetch preserves cached vision description', !!vdCache2 && String(vdCache2.fields.visionDesc || '').indexOf('red barn') > 0);
await advance(6000);
// 17. Discord image attachment -> vision attached (kind attachment)
const attCallsBefore = attachImgCalls.length;
const mAtt = mention('<@' + bot + '> what is in this picture?');
mAtt.attachments = [{ filename: 'cat.png', size: 12345, url: 'https://cdn.discordapp.com/attachments/1/cat.png', content_type: 'image/png' }];
inbox.push(mAtt); await drainForSends(sends.length + 1);
const img17 = imgCtxs[imgCtxs.length - 1];
check('posted image attachment attaches as vision (attachment kind)', !!img17 && img17.length === 1 && img17[0].kind === 'attachment' && img17[0].dataUrl.indexOf('data:image/png') === 0
  && attachImgCalls.length === attCallsBefore + 1 && attachImgCalls[attachImgCalls.length - 1].indexOf('cat.png') >= 0);
// 18. attachment wins over a link thumbnail when both ride the same message
const mBoth = mention('<@' + bot + '> what is in this picture https://www.youtube.com/watch?v=QhIs1k8yuPU');
mBoth.attachments = [{ filename: 'dog.jpg', size: 999, url: 'https://cdn.discordapp.com/attachments/1/dog.jpg', content_type: 'image/jpeg' }];
inbox.push(mBoth); await drainForSends(sends.length + 1);
const img18 = imgCtxs[imgCtxs.length - 1];
check('user attachment replaces link thumbnail when both present', !!img18 && img18.length === 1 && img18[0].kind === 'attachment');
// 19. native reply to a message carrying an image -> quoted image attaches
const mQ = mk({ content: '<@' + bot + '> describe this please', mentions: [{ id: bot }], referenced_message: { id: '1583100000000000099', content: 'my photo from the trip', author: { id: '457', username: 'Other' }, attachments: [{ filename: 'trip.webp', size: 555, url: 'https://cdn.discordapp.com/attachments/1/trip.webp', content_type: 'image/webp' }] } });
inbox.push(mQ); await drainForSends(sends.length + 1);
const img19 = imgCtxs[imgCtxs.length - 1];
check('native reply to an image post attaches the quoted image', !!img19 && img19.length === 1 && img19[0].kind === 'attachment');
// 20. transcript ask on a YouTube link: captions fetched before first generation, window seeded + cached
const tcBefore20 = transcriptCalls.length;
inbox.push(mention('<@' + bot + '> what does she say at 12:00 in this video ' + YT));
await drainForSends(sends.length + 1);
const ctx20 = ctxs[ctxs.length - 1];
const tcCache = (data.get('linkcache:' + ch) || {}).records.find(r => r.key.indexOf('youtube:') === 0 && r.fields.transcriptText);
check('transcript ask prefetches captions + seeds timestamp window', !!ctx20 && ctx20[0].verb === 'transcript' && ctx20[0].result.indexOf('neon river') > 0 && ctx20[0].result.indexOf('auto-generated captions') > 0
  && transcriptCalls.length === tcBefore20 + 1 && !!tcCache && tcCache.fields.transcriptText.indexOf('[12:00] neon river') > 0 && tcCache.fields.captionLangs.join(',') === 'en (auto)');
// 21. no-URL transcript follow-up reuses the cached captions (no refetch)
inbox.push(mention('<@' + bot + '> what did she say at 12:00?'));
await drainForSends(sends.length + 1);
const ctx21 = ctxs[ctxs.length - 1];
check('transcript follow-up reuses cached captions (no refetch)', !!ctx21 && ctx21[0].verb === 'transcript' && ctx21[0].result.indexOf('neon river') > 0 && transcriptCalls.length === tcBefore20 + 1);
// 22. no captions available: metadata brief + honest transcript failure note seeded, reply still happens
lookupImpl = (url) => String(url).indexOf('nocap12345') >= 0
  ? Promise.resolve({ ok: true, service: 'youtube', url: 'https://www.youtube.com/watch?v=nocap12345', fields: { title: 'No Captions Video', creator: 'TC', description: 'word '.repeat(60), thumbnail: 'https://i.ytimg.com/vi/nc/hq.jpg' } })
  : Promise.resolve({ ok: false, reason: 'n/a' });
const sendsBefore22 = sends.length;
inbox.push(mention('<@' + bot + '> what are the lyrics for that song https://www.youtube.com/watch?v=nocap12345'));
await drainForSends(sendsBefore22 + 1);
lookupImpl = null;
const ctx22 = ctxs[ctxs.length - 1];
check('no-captions seeds description brief + honest failure note', sends.length > sendsBefore22 && Array.isArray(ctx22) && ctx22.some(t => t.verb === 'lookup') && ctx22.some(t => t.verb === 'transcript' && t.result.indexOf('Captions unavailable') === 0 && t.result.indexOf('do not present invented lyrics') > 0 && t.result.indexOf('your own knowledge') > 0));   // v171 wording
await advance(6000);
// 23. deterministic transcript command (no AI), focus window
const aiBefore23 = ctxs.length;
inbox.push(mk({ content: '!chloe transcript ' + YT + ' at 12:00' }));
await drainForSends(sends.length + 1);
check('!chloe transcript <url> at 12:00 is deterministic (no AI)', sends[sends.length - 1].text.indexOf('neon river') > 0 && sends[sends.length - 1].text.indexOf('Transcript (') > 0 && ctxs.length === aiBefore23);
await advance(6000);
// 24. do-job transcript path
inbox.push(mk({ content: '!chloe do {"task":"transcript","args":{"url":"' + YT + '","focus":"summarize this video"}}' }));
await drainForSends(sends.length + 1);
check('do transcript job returns caption opening', sends[sends.length - 1].text.indexOf('Transcript (') > 0 && sends[sends.length - 1].text.indexOf('spoken word number 0') > 0);
await advance(6000);
eng.stop(); await settle();

// ---------- D. model tool-loop path (toolsEnabled) ----------
const ch2 = '998';
let inbox2 = inbox; // transport closure filters by channel
const calls2 = [];
const mockLookup2 = (url, opts) => { calls2.push(String(url)); return Promise.resolve({ ok: true, service: 'youtube', url: YT, fields: Object.assign({}, YTFIELDS) }); };
let respond2Calls = 0;
let phase2 = false;
const respond2 = async (ctx) => {
  respond2Calls++;
  ctxs.push(JSON.parse(JSON.stringify(ctx.toolResults || null)));
  if (ctx.reactRound) return { ok: true, value: phase2 ? 'She mentions a neon river.' : 'It is 4:33 long.' };
  if (phase2) return { ok: true, value: 'Let me check the transcript.', toolCalls: [{ verb: 'transcript', args: { url: YT, focus: 'at 12:00' } }] };
  return { ok: true, value: 'Let me check that link.', toolCalls: [{ verb: 'lookup', args: { url: YT, focus: 'how long is it' } }] };
};
const eng2 = engine.createEngine({
  log: (...a) => logs.push(a.join(' ')), clock: { now: () => now },
  store: { get: async k => data.get(k), set: async (k, v) => data.set(k, v), del: async k => data.delete(k), listIndex: async () => [], setIndex: async () => {} },
  transport: { getMessagesAfter: (channel, cursor) => inbox2.filter(m => channel === ch2 && (!cursor || BigInt(m.id) > BigInt(cursor))) },
  config: {
    defer: later, debounceMs: 10, cooldownMs: 0, adaptivePace: false, globalCooldownMs: 0,
    respond: respond2, send: async (_ch, text, opts) => { sends.push({ text, to: opts && opts.replyTo }); return { id: '778' }; },
    channelId: ch2, botUserId: bot, addressMode: 'mention', chanRemember: false, pollIntervalMs: 30000,
    adaptivePolling: false, replyResume: false, backgroundText: true, modList: ['456'],
    toolsEnabled: true, lookupLink: mockLookup2, fetchTranscript: mockFetchTranscript
  }
});
engines[ch2] = eng2;
eng2.start(); await settle();
const m2 = mk({ channel_id: ch2, content: '<@' + bot + '> how long is this https://www.youtube.com/watch?v=QhIs1k8yuPU', mentions: [{ id: bot }] });
inbox2.push(m2);
const s2base = sends.length;
for (let i = 0; i < 60 && sends.length < s2base + 1; i++) { await advance(1000); await settle(); }
const ctx2last = ctxs[ctxs.length - 1];
check('model lookup tool feeds back and re-responds once', respond2Calls === 2 && !!ctx2last && ctx2last.some(t => t.verb === 'lookup' && t.result.indexOf('Duration: 4:33') > 0)
  && sends[sends.length - 1].text === 'It is 4:33 long.');
check('prefetch + tool share one fetch (cache)', calls2.length === 1);
// v163: model transcript tool feeds back captions and re-responds once
phase2 = true;
const r2base = respond2Calls, s2baseT = sends.length;
inbox2.push(mk({ channel_id: ch2, content: '<@' + bot + '> quote her at 12:00 in https://www.youtube.com/watch?v=QhIs1k8yuPU', mentions: [{ id: bot }] }));
for (let i = 0; i < 60 && sends.length < s2baseT + 1; i++) { await advance(1000); await settle(); }
const ctxT2 = ctxs[ctxs.length - 1];
check('model transcript tool feeds back captions and re-responds once', respond2Calls === r2base + 2 && !!ctxT2 && ctxT2.some(t => t.verb === 'transcript' && t.result.indexOf('neon river') > 0)
  && sends[sends.length - 1].text === 'She mentions a neon river.');
phase2 = false;
eng2.stop(); await settle();

// ---------- E. prefetch OFF: no auto seed, explicit command still works ----------
const ch3 = '997';
const eng3 = makeEngine(ch3, { linkLookupPrefetch: false });
const calls3base = lookupCalls.length;
eng3.start(); await settle();
const ctx3n = ctxs.length;
inbox.push(mk({ channel_id: ch3, content: '<@' + bot + '> what is this link ' + YT, mentions: [{ id: bot }] }));
await drainForSends(sends.length + 1);
const ctxE = ctxs[ctxs.length - 1];
check('prefetch off: mention carries no seed, no fetch', ctxs.length > ctx3n && (ctxE === null || !ctxE.length) && lookupCalls.length === calls3base);
inbox.push(mk({ channel_id: ch3, content: '!chloe lookup ' + YT }));
await drainForSends(sends.length + 1);
check('prefetch off: explicit command still looks up', sends[sends.length - 1].text.indexOf('Title: Test Video') > 0 && lookupCalls.length > calls3base);
eng3.stop(); await settle();

// ---------- F. remake lane (caption-as-prompt -> paint queue) ----------
const ch4 = '996';
const paintCalls = [], imgSent = [], descCalls = [];
let descImpl = null;
const mockPaint = async (args) => { paintCalls.push(args); return { ok: true, value: 'data:image/png;base64,QUJD' }; };
const mockSendImage = async (cid, du, caption) => { imgSent.push({ cid: String(cid), du: String(du).slice(0, 24), caption: String(caption || '') }); return { id: '889' }; };
const mockDescribe = async (du, hint) => { descCalls.push({ du: String(du).slice(0, 30), hint: String(hint || '') }); if (descImpl) return descImpl(du, hint); return { ok: true, value: 'a red barn beside a lake at sunset, snow mountains, warm evening light, painterly style' }; };
const eng4 = makeEngine(ch4, { image: true, paint: mockPaint, sendImage: mockSendImage, describeImage: mockDescribe });
async function drainForImages(target, tries = 90) {
  for (let i = 0; i < tries && imgSent.length < target; i++) { await advance(1000); await settle(); }
}
eng4.start(); await settle();
// F1. "remake this thumbnail" on a posted YouTube link: caption the thumbnail, paint a fresh version, no text reply
const sendsF1 = sends.length;
inbox.push(mk({ channel_id: ch4, content: '<@' + bot + '> remake this thumbnail for me ' + YT, mentions: [{ id: bot }] }));
await drainForImages(1);
check('remake thumbnail: seen image captioned -> painted -> delivered, no text reply', imgSent.length >= 1
  && paintCalls.length >= 1 && String(paintCalls[0].prompt).indexOf('red barn') > 0
  && descCalls.length >= 1 && descCalls[0].du.indexOf('data:image/jpeg') === 0
  && !sends.slice(sendsF1).some(s => s.text === 'Mock reply.'));
await advance(6000);
// F2. remake a posted attachment ("remake this picture in watercolour")
const mF2 = mk({ channel_id: ch4, content: '<@' + bot + '> remake this picture in a watercolour style', mentions: [{ id: bot }], attachments: [{ filename: 'cat.png', size: 4321, url: 'https://cdn.discordapp.com/attachments/1/cat.png', content_type: 'image/png' }] });
inbox.push(mF2);
await drainForImages(2);
check('remake attachment: own image captioned (hint carried) -> painted', imgSent.length >= 2
  && descCalls.length >= 2 && descCalls[1].du.indexOf('data:image/png') === 0 && descCalls[1].hint.indexOf('watercolour') > 0
  && String(paintCalls[1].prompt).indexOf('red barn') > 0);
await advance(6000);
// F3. caption failure fails open to a normal text reply (no paint)
descImpl = async () => ({ ok: false, reason: 'caption unavailable' });
const sendsF3 = sends.length, imgF3 = imgSent.length;
inbox.push(mk({ channel_id: ch4, content: '<@' + bot + '> remake this thumbnail ' + YT, mentions: [{ id: bot }] }));
await drainForSends(sendsF3 + 1);
descImpl = null;
check('remake caption failure falls through to text reply', sends.length > sendsF3 && imgSent.length === imgF3);
await advance(6000);
// F4. compound ask (the v162 question): lyrics lookup AND draw from them — text reply posts AND a paint is queued from retrieved caption text
const sendsF4 = sends.length, imgF4 = imgSent.length, paintF4 = paintCalls.length;
inbox.push(mk({ channel_id: ch4, content: '<@' + bot + '> Look up the lyrics for this song ' + YT + ' and draw an image based on its lyrics', mentions: [{ id: bot }] }));
await drainForSends(sendsF4 + 1);
const textOkF4 = sends.length > sendsF4 && sends[sends.length - 1].text === 'Mock reply.';
await drainForImages(imgF4 + 1);
const lastPaint = paintCalls[paintCalls.length - 1] || {};
check('compound ask: text reply posts AND paint built from retrieved text (not the ask sentence)', textOkF4 && imgSent.length >= imgF4 + 1 && paintCalls.length > paintF4
  && String(lastPaint.prompt).indexOf('Evocative image inspired by') === 0 && String(lastPaint.prompt).indexOf('spoken word number 0') > 0 && String(lastPaint.prompt).indexOf('Look up the lyrics for this song') < 0);
// F5. v164 reported bug: "draw this thumbnail art <link>" must take the remake lane (caption the SEEN thumbnail -> paint), never the poll-lane text paint of the ask's own words
const sendsF5 = sends.length, imgF5 = imgSent.length;
inbox.push(mk({ channel_id: ch4, content: '<@' + bot + '> draw this thumbnail art https://www.youtube.com/watch?v=4n6D8lB0A9w', mentions: [{ id: bot }] }));
await drainForImages(imgF5 + 1);
const lastPaintF5 = paintCalls[paintCalls.length - 1] || {};
check('draw-this-thumbnail-art: remake lane captions seen thumbnail -> paints caption, no ask-words paint, no text reply', imgSent.length >= imgF5 + 1
  && String(lastPaintF5.prompt).indexOf('red barn') > 0 && String(lastPaintF5.prompt).indexOf('thumbnail art') < 0
  && !sends.slice(sendsF5).some(s => s.text === 'Mock reply.'));
// F6. v171 reported bug: exact ask "@chloe-bot what are the lyrics for this song? <youtube> and, what do you think it?"
// on a video with NO caption tracks (real video gcObkJ5upK4: metadata parses, captions genuinely absent).
// Even with captions unavailable the lookup brief must seed (title/description) and the failure note must
// still let her identify the video + answer the opinion part, not report a failed lookup.
const CREEP_URL = 'https://www.youtube.com/watch?v=gcObkJ5upK4';
lookupImpl = (url) => {
  if (String(url).indexOf('slowrace') >= 0) return new Promise(res => later(() => res({ ok: true, service: 'youtube', url: String(url), fields: Object.assign({}, YTFIELDS, { title: 'Slow Video Title' }) }), 15000));
  return Promise.resolve({ ok: true, service: 'youtube', url: CREEP_URL, fields: { title: 'CREEP RADIOHEAD Covered by JunP', creator: 'JunP', description: 'One-man band cover. Japanese version of Creep by Radiohead. ' + 'vocals guitar bass drums performed by one person. '.repeat(14), durationSec: 258, durationText: '4:18', viewCount: '753', thumbnail: 'https://i.ytimg.com/vi/gcObkJ5upK4/hqdefault.jpg', videoId: 'gcObkJ5upK4' } });
};
transcriptImpl = () => Promise.resolve({ ok: false, reason: 'no captions found for this video' });
const sendsF6 = sends.length, tcF6 = transcriptCalls.length;
inbox.push(mk({ channel_id: ch4, content: '<@' + bot + '> what are the lyrics for this song? ' + CREEP_URL + ' and, what do you think it?', mentions: [{ id: bot }] }));
await drainForSends(sendsF6 + 1);
const ctxF6 = ctxs[ctxs.length - 1] || [];
const joinedF6 = ctxF6.map(t => String(t.result || '')).join('\n');
check('v171 reported lyrics ask (no captions): metadata brief seeds (title identified), no failed-lookup seed, note allows own-knowledge + opinion',
  sends.length > sendsF6 && joinedF6.indexOf('CREEP RADIOHEAD') > 0 && joinedF6.indexOf('Link lookup failed') < 0
  && ctxF6.some(t => t.verb === 'transcript' && t.result.indexOf('your own knowledge') > 0));
await advance(6000);
// F7. negative caption cache: the same lyrics ask again must NOT re-run the caption fetch (page+innertube each time)
const sendsF7 = sends.length, tcF7 = transcriptCalls.length;
inbox.push(mk({ channel_id: ch4, content: '<@' + bot + '> what are the lyrics for this song? ' + CREEP_URL, mentions: [{ id: bot }] }));
await drainForSends(sendsF7 + 1);
check('v171: no-captions result is negatively cached (second lyrics ask does not re-fetch captions)', sends.length > sendsF7 && transcriptCalls.length === tcF7);
await advance(6000);
// F8. slow-but-honest lookup: a transport answering at 15s (past the old 12s engine race, inside wiring bounds)
// must seed its brief, not a "lookup failed" note.
const sendsF8 = sends.length;
inbox.push(mk({ channel_id: ch4, content: '<@' + bot + '> what is this video https://www.youtube.com/watch?v=slowrace001', mentions: [{ id: bot }] }));
await drainForSends(sendsF8 + 1, 90);
const ctxF8 = ctxs[ctxs.length - 1] || [];
const joinedF8 = ctxF8.map(t => String(t.result || '')).join('\n');
check('v171: 15s lookup beats the engine race (brief seeds, no timeout failure)', sends.length > sendsF8 && joinedF8.indexOf('Slow Video Title') > 0 && joinedF8.indexOf('Link lookup failed') < 0);
lookupImpl = null; transcriptImpl = null;
eng4.stop(); await settle();

return { version: api.getVersion(), checks };
