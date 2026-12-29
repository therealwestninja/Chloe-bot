// v187 — empty-after-gates sends refused locally instead of Discord 50035.
// Reported live: "reply error: HTTP 400 {code=50035 Invalid Form Body}" — a
// reply that was only gated tokens (e.g. a bare URL with the Links gate off)
// gated to "" in wiring sendMessage, and Discord rejected the empty content;
// errBrief dropped the field error that would have named it. Now: gatedBody
// returns null for emptied text and the send sites reject with a plain
// reason; errBrief appends field MESSAGES (never values).
// Run: page_eval {path:"src/tests/send-guard-probes.js"}. Returns {pass, checks}.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:SENDGUARD]', id, detail); } catch (e) {} } }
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
// v188: message-POST routing for the transport retry checks (null = old 404-everything)
let msgMode = null; const msgPosts = [];
function xhr(opts) {
  try {
    const url = String(opts.url || '');
    if (msgMode && opts.method === 'POST' && /\/channels\/CH\/messages$/.test(url)) {
      let body = {}; try { body = JSON.parse(opts.data || '{}'); } catch (e) {}
      msgPosts.push(body);
      if (msgMode === 'sysref' && body.message_reference) return opts.onload({ status: 400, responseText: JSON.stringify({ code: 50035, message: 'Invalid Form Body', errors: { message_reference: { _errors: [{ code: 'BASE_TYPE_BAD', message: 'Cannot reply to a system message' }] } } }), responseHeaders: '' });
      if (msgMode === 'other50035') return opts.onload({ status: 400, responseText: JSON.stringify({ code: 50035, message: 'Invalid Form Body', errors: { content: { _errors: [{ code: 'BASE_TYPE_REQUIRED', message: 'Must not be empty' }] } } }), responseHeaders: '' });
      return opts.onload({ status: 200, responseText: JSON.stringify({ id: 'm1', channel_id: 'CH' }), responseHeaders: '' });
    }
    opts.onload({ status: 404, responseText: JSON.stringify({ code: 10003, message: 'Unknown Channel' }), responseHeaders: '' });
  } catch (e) {}
}
const fakeG = {};
class FakeSocket { constructor() {} send() {} close() {} }
const make = new Function('globalThis', 'WebSocket', 'setTimeout', 'clearTimeout', 'testEngines', 'mockXhr',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=mockXhr, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
try { make(fakeG, FakeSocket, later, clear, {}, xhr); } catch (e) { ck('S0-boot', false, 'boot threw: ' + ((e && e.message) || e)); }
try {
  const seam = fakeG.__chloeSend;
  ck('S0-seam', !!(seam && typeof seam.errBrief === 'function' && typeof seam.gatedBody === 'function'), 'seam=' + (seam ? Object.keys(seam).join(',') : 'none'));
  if (seam) {
    // S1 — the reported class: URL-only text with the Links gate off (default) gates to nothing
    ck('S1-url-only-null', seam.gatedBody('https://example.com/only-link') === null, 'gated=' + JSON.stringify(seam.gatedBody('https://example.com/only-link')));
    // S2 — prose survives with the URL stripped by the gate
    const s2 = seam.gatedBody('hello https://example.com world');
    ck('S2-prose-kept', s2 === 'hello world', JSON.stringify(s2));
    // S3 — custom-emoji markup survives under the default-on emoji gate
    ck('S3-emoji-kept', seam.gatedBody('<:wave:123456789012345678>') !== null, 'gated=' + JSON.stringify(seam.gatedBody('<:wave:123456789012345678>')));
    // S4 — whitespace-only is empty too
    ck('S4-whitespace-null', seam.gatedBody('  \n\t ') === null && seam.gatedBody('') === null && seam.gatedBody(null) === null, 'ws=' + JSON.stringify(seam.gatedBody('   ')));
    // S5 — errBrief names the field problem WITHOUT leaking submitted values
    const brief = seam.errBrief({ code: 50035, message: 'Invalid Form Body', errors: { content: { _errors: [{ code: 'BASE_TYPE_REQUIRED', message: 'Must not be empty' }], _value: 'SECRETNAME-value' } } });
    ck('S5-brief-fields', /code=50035/.test(brief) && /content: Must not be empty/.test(brief) && brief.indexOf('SECRETNAME') < 0, brief);
    // S6 — plain bodies keep the old shape (no fields segment when no errors tree)
    const plain = seam.errBrief({ code: 50033, message: 'Invalid Recipient(s)' });
    ck('S6-brief-plain', plain === '{code=50033 msg="Invalid Recipient(s)"}', plain);
    // S7 — nested paths collected (embed field limits)
    const nestedBody = { code: 50035, message: 'Invalid Form Body', errors: { embeds: { '0': { fields: { '0': { value: { _errors: [{ code: 'BASE_TYPE_MAX_LENGTH', message: 'Must be 1024 or fewer in length' }] } } } } } } };
    const nested = seam.errBrief(nestedBody);
    ck('S7-brief-nested', /Must be 1024 or fewer/.test(nested), nested);
    // S8 — v188: system-message reply refusal detector (structured first, text fallback)
    const det = seam.isSystemReplyRefusal;
    const sysErr = new Error('HTTP 400 {code=50035 msg="Invalid Form Body" fields: message_reference: Cannot reply to a system message}');
    sysErr.body = { code: 50035, message: 'Invalid Form Body', errors: { message_reference: { _errors: [{ message: 'Cannot reply to a system message' }] } } };
    const otherErr = new Error('HTTP 400 {code=50035 fields: content: Must not be empty}');
    otherErr.body = { code: 50035, message: 'Invalid Form Body', errors: { content: { _errors: [{ message: 'Must not be empty' }] } } };
    ck('S8-detector', typeof det === 'function' && det(sysErr) === true && det(otherErr) === false && det(new Error('x Cannot reply to a system message y')) === true && det(new Error('HTTP 403')) === false, 'det=' + typeof det);
    // T1 — transport: system-refusal retries ONCE without the reference and posts
    if (typeof seam.sendMessage === 'function') {
      async function callSend(text, opts) {
        let settled = false, out = null, err = null;
        Promise.resolve(seam.sendMessage('CH', text, opts)).then(r => { settled = true; out = r; }, e => { settled = true; err = e; });
        for (let i = 0; i < 40 && !settled; i++) { await advance(1500); await settle(); }
        return { settled, out, err };
      }
      msgMode = 'sysref'; msgPosts.length = 0;
      const t1 = await callSend('hello plain', { replyTo: '4242' });
      ck('T1-sysref-retry', t1.settled && !t1.err && t1.out && t1.out.id === 'm1' && msgPosts.length === 2 && !!(msgPosts[0] && msgPosts[0].message_reference) && !(msgPosts[1] && msgPosts[1].message_reference) && !(msgPosts[1] && msgPosts[1].allowed_mentions && msgPosts[1].allowed_mentions.replied_user != null), 'err=' + (t1.err && t1.err.message) + ' posts=' + JSON.stringify(msgPosts).slice(0, 240));
      // T2 — a DIFFERENT 50035 (content field) does not retry
      msgMode = 'other50035'; msgPosts.length = 0;
      const t2 = await callSend('hello again', { replyTo: '4242' });
      ck('T2-other-no-retry', t2.settled && !!t2.err && msgPosts.length === 1, 'err=' + (t2.err && t2.err.message) + ' posts=' + msgPosts.length);
      // T3 — empty-after-gates still refuses locally, zero POSTs even with a replyTo
      msgMode = 'sysref'; msgPosts.length = 0;
      const t3 = await callSend('https://example.com/only-link', { replyTo: '4242' });
      ck('T3-empty-local', t3.settled && !!t3.err && /empty message after output gates/.test(String(t3.err && t3.err.message || '')) && msgPosts.length === 0, 'err=' + (t3.err && t3.err.message) + ' posts=' + msgPosts.length);
      msgMode = null;
    } else {
      ck('T1-sysref-retry', false, 'seam.sendMessage missing');
    }
  }
} catch (e) { ck('S0-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
