// ===================================================================================
// chloe wiring — engine + control link + GM adapters (SHIPPED IN THE ENGINE BUNDLE).
// Runs inside the shell userscript scope (GM_* globals visible). Installed by the
// shell via __installEngine; Shell = { LINKWIN, engineVersion }.
// This file is the old bridge body with only the seam changed: IIFE -> __chloeWire,
// top-frame guard and LINKWIN come from the shell.
// ===================================================================================
function __chloeWire(Shell) {
  'use strict';
  var LINKWIN = Shell.LINKWIN;
  var RUN_MODE = 'single';
  var NS = 'chloe:';
  var VERSION = Shell.engineVersion;
  var API = 'https://discord.com/api/v10';
  var UA = 'DiscordBot (https://github.com/therealwestninja, 1.0)';
  var helloTimer = null;

  function cfgGet(k, d) { var v = GM_getValue(NS + 'cfg:' + k, null); return v == null ? d : v; }
  // Arbitrary semantic-injection store (DESIGN-semantic-inject.md): a map of id -> {id,text,priority,ttlMs,at}.
  function semInjectMap() { var m = GM_getValue(NS + 'seminject:map', null); return (m && typeof m === 'object') ? m : {}; }
  function semInjectList() { var m = semInjectMap(); return Object.keys(m).map(function (k) { return m[k]; }); }
  function semInjectUpsert(entry) { var m = semInjectMap(); m[entry.id] = entry; GM_setValue(NS + 'seminject:map', m); }
  function semInjectDrop(id) { var m = semInjectMap(); if (m[id]) { delete m[id]; GM_setValue(NS + 'seminject:map', m); } }
  function cfgSet(k, v) { GM_setValue(NS + 'cfg:' + k, v); }
  // v170 treeshake follow-up: the bondLadder/relationshipTrust toggles were removed in
  // v169; delete any operator-stored values so no dead cfg keys linger in GM storage.
  // Idempotent + cheap (two reads per boot); see src/TREESHAKE.md.
  // v178: trustHardening + the deferredIntents lane sunset the same way (user-directed drops).
  // v191: newsDescribeImages — automatic news-lane vision-describe removed (by-request only).
  ['bondLadder', 'relationshipTrust', 'trustHardening', 'deferredIntents', 'newsDescribeImages'].forEach(function (k) { try { if (typeof GM_getValue === 'function' && GM_getValue(NS + 'cfg:' + k, null) != null) GM_deleteValue(NS + 'cfg:' + k); } catch (eDead) {} });
  // Rule S S6/R1: one first-settles-wins factory — eight GM-transport timeouts
  // carried the same `var settled` + settle-guard pair (names differed, bodies identical).
  function settleOnce(resolve) { var done = false; return function (v) { if (done) return; done = true; resolve(v); }; }
  // #17: a small in-memory ring of link/transport/poll events, readable after the fact (the link's
  // failure modes are timing-dependent and easy to miss live). Mirrors to console; capped at 60.
  var traceRing = [], TRACE_MAX = 60;
  function trace(tag, msg) {
    var e = { t: Date.now(), tag: tag, msg: String(msg) };
    traceRing.push(e); if (traceRing.length > TRACE_MAX) traceRing = traceRing.slice(-TRACE_MAX);
    return e;
  }
  // `log(m)` shim: engine-side code says log(...); wiring's ring says
  // trace(tag, msg). Without this, every wiring fetch/search log call throws
  // ReferenceError (found headless by the B1 attachment E2E — webSearch/
  // webFetch carried the same latent bug since v0.90.19, never called before).
  function log(m) { return trace('wire', String(m == null ? '' : m)); }
  // Error ring (v0.90.11): failures ALSO land here (50 slots) so diag.errors can show them
  // without the noise of the 60-slot trace ring. Engine error-tier logs arrive via the log
  // wrapper in buildEngine; userscript failures call traceErr directly; hot paths use warnOnce.
  var errRing = [], ERR_MAX = 50;
  function traceErr(tag, msg) {
    var e = { t: Date.now(), tag: tag, msg: String(msg).slice(0, 500) };
    traceRing.push(e); if (traceRing.length > TRACE_MAX) traceRing = traceRing.slice(-TRACE_MAX);
    errRing.push(e); if (errRing.length > ERR_MAX) errRing = errRing.slice(-ERR_MAX);
    return e;
  }
  var warnedKeys7065 = {};
  function warnOnce(key, tag, msg) {
    if (warnedKeys7065[key]) return null;
    warnedKeys7065[key] = true; return traceErr(tag, msg);
  }
  // v197: errors the code deliberately swallows (fail-open lanes) still deserve a
  // debug-tier trace. noteSwallowed records to the error ring (diag.errors) AND
  // pushes a 'dbg' event the panel paints ONLY when "show debug lines" is on.
  // Deduped per exact message for 60s so a hot failure path cannot flood the feed.
  var swallowSeen = {};
  function noteSwallowed(where, err) {
    try {
      var msg = where + ': ' + scrubPII(String((err && err.message) || err || 'unknown')).slice(0, 220);
      var now = Date.now();
      if (swallowSeen[msg] && now - swallowSeen[msg] < 60000) return;
      if (Object.keys(swallowSeen).length > 1000) swallowSeen = {};
      swallowSeen[msg] = now;
      traceErr('swallow', '[swallowed] ' + msg);
      pushEvent('dbg', '[swallowed] ' + msg);
    } catch (e) {}
  }
  // Diagnostics hygiene: a diag dump may be pasted into a public GitHub issue, so strip PII that is NOT needed to
  // debug the bot — IP addresses, emails, and the user/locale/country/region fields Discord error bodies can carry.
  // Error CODES are deliberately KEPT (see errBrief) — they are what you need, and carry no personal data.
  function scrubPII(s) {
    var t = String(s == null ? '' : s);
    t = t.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]');                                          // IPv4
    t = t.replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, '[ip6]');                            // IPv6 (>=4 groups: never a clock/snowflake)
    t = t.replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[email]');                             // email
    t = t.replace(/("(?:locale|country|region|email|phone|ip|real_name|username_global)"\s*:\s*)"[^"]*"/gi, '$1"[redacted]"');  // known PII JSON fields in an embedded body
    return t;
  }
  // v187: field-level Discord form errors ("content: Must not be empty") — the
  // part of a 50035 that names the actual problem. Messages only, never the
  // submitted values (_value stays unread), capped, PII-scrubbed.
  function errFieldNotes(body) {
    var notes = [];
    (function walk(node, path) {
      if (!node || typeof node !== 'object' || notes.length >= 3) return;
      if (Array.isArray(node._errors)) {
        node._errors.forEach(function (er) { if (notes.length < 3 && er && er.message) notes.push((path || 'body') + ': ' + String(er.message)); });
        return;
      }
      Object.keys(node).forEach(function (k) { if (k !== '_errors') walk(node[k], path ? path + '.' + k : k); });
    })((body && body.errors) || null, '');
    return notes.map(function (n) { return scrubPII(n).slice(0, 120); });
  }
  // A compact, PII-FREE rendering of a Discord error body for diagnostics: keep the error CODE + short message (what
  // surfaces the problem), drop everything else (user objects, field-level `errors` that can carry names/locale/etc.).
  function errBrief(body) {
    if (!body || typeof body !== 'object') return '';
    var parts = [];
    if (body.code != null) parts.push('code=' + body.code);
    if (body.message) parts.push('msg="' + scrubPII(String(body.message)).slice(0, 200) + '"');
    if (body.retry_after != null) parts.push('retry_after=' + body.retry_after);
    var fn = errFieldNotes(body);   // v187: + field messages (e.g. content: Must not be empty) — values never included
    if (fn.length) parts.push('fields: ' + fn.join('; '));
    return parts.length ? '{' + parts.join(' ') + '}' : '';
  }
  // Bootstrap log: console.log + pushEvent so messages appear in both the browser console
  // and the panel activity feed. Use for anything a mod operator needs to see at a glance.
  function bLog(msg) { console.log(msg); pushEvent('log', msg); }
  function tokenShape(t) {
    return { len: t ? t.length : 0, parts: t ? t.split('.').length : 0,
             ws: /\s/.test(t || ''), placeholder: !t || t.indexOf('PASTE_') === 0 };
  }
  function hasToken() { return !tokenShape(cfgGet('token', '')).placeholder; }

  // ---- GM store adapter (KV + maintained roster index) --------------------------------
  // D3: per-channel namespacing. The PRIMARY channel keeps the legacy un-prefixed namespace so an
  // existing install keeps its memory; every additional channel lives under 'ch:{id}:'.
  function makeStore(pfx) {
    var INDEX_GM_KEY = NS + pfx + 'roster:index';
    function readIndex() { var v = GM_getValue(INDEX_GM_KEY, null); if (!v) return []; try { var pa = JSON.parse(v) || []; return Array.isArray(pa) ? pa : []; } catch (e) { warnOnce('store:roster-index:' + pfx, 'store', 'roster index is corrupt, starting empty (' + ((e && e.message) || e) + ')'); return []; } }
    var s = {
      get: function (k) { return Promise.resolve().then(function () { var v = GM_getValue(NS + pfx + k, null); if (v == null) return null; try { return JSON.parse(v); } catch (e) { warnOnce('store:get:' + pfx + ':' + k, 'store', 'stored key is corrupt, treating as missing (' + ((e && e.message) || e) + ')'); return null; } }); },
      set: function (k, v) { return Promise.resolve().then(function () { GM_setValue(NS + pfx + k, JSON.stringify(v)); return true; }); },
      del: function (k) { return Promise.resolve().then(function () { GM_deleteValue(NS + pfx + k); return true; }); },
      listIndex: function () { return Promise.resolve().then(function () { return readIndex(); }); },
      // setIndex: UNION write — merges the supplied array with whatever is currently in GM so
      // concurrent ensureIndexed/addToIndex calls from other paths are never clobbered.
      setIndex: function (arr) {
        return Promise.resolve().then(function () {
          var cur = readIndex(); var merged = cur.slice(); var set = {};
          cur.forEach(function (id) { set[id] = true; });
          (arr || []).forEach(function (id) { if (id && !set[id]) { set[id] = true; merged.push(id); } });
          GM_setValue(INDEX_GM_KEY, JSON.stringify(merged)); return true;
        });
      },
      // addToIndex: targeted add — only appends if not present; safe to call concurrently.
      addToIndex: function (id) {
        return Promise.resolve().then(function () {
          if (!id) return;
          var cur = readIndex();
          if (cur.indexOf(id) >= 0) return;
          cur.push(id); GM_setValue(INDEX_GM_KEY, JSON.stringify(cur)); return true;
        });
      },
      // removeFromIndex: targeted remove — reads live value at call time, drops only the one id.
      removeFromIndex: function (id) {
        return Promise.resolve().then(function () {
          if (!id) return;
          var cur = readIndex(); var next = cur.filter(function (x) { return x !== id; });
          if (next.length === cur.length) return;   // wasn't there
          GM_setValue(INDEX_GM_KEY, JSON.stringify(next)); return true;
        });
      }
    };
    return s;
  }
  var store = makeStore('');
  function primaryChannel() { return String(cfgGet('channelId', '') || '').trim(); }
  // DM sessions: once Chloe opens a DM channel (it gets the channel id back), that channel is
  // pollable like any other — Discord lets a bot read messages in a DM it's part of. We can't
  // DISCOVER a cold inbound DM (no Gateway), but any DM Chloe opens becomes two-way. Stored as
  // { dmChannelId: { user, name, openedAt } }.
  function dmSessions() { return cfgGet('dmSessions', {}) || {}; }
  function dmChannelIds() { return Object.keys(dmSessions()); }
  // Operator-DECLARED DM channels (the "private DMs" box). Discord's REST API gives us no per-message
  // signal of whether a channel is a DM, and with no Gateway we can't discover a cold inbound DM — so
  // the reliable answer is to let the operator list DM channel ids explicitly. A declared DM is polled
  // like any channel AND flagged isDM, which is what lets the public->DM memory merge actually run.
  function declaredDmChannels() { return (cfgGet('dmChannels', []) || []).map(function (c) { return String(c || '').trim(); }).filter(Boolean); }
  function isDMChannel(chId) { return declaredDmChannels().indexOf(chId) >= 0 || !!dmSessions()[chId]; }
  function recordDMSession(dmChannelId, userId, name) {
    if (!dmChannelId || !userId) return;
    var s = dmSessions();
    if (!s[dmChannelId]) { s[dmChannelId] = { user: String(userId), name: name || '', openedAt: Date.now() }; cfgSet('dmSessions', s); }
  }
  function channelList() {
    var seen = {}, out = [];
    // public primary + public extras + declared DMs (always polled — they're explicit) + session DMs (if enabled)
    [primaryChannel()].concat(cfgGet('channels', []) || []).concat(declaredDmChannels()).concat(cfgGet('dmReplies', true) ? dmChannelIds() : []).forEach(function (c) {
      c = String(c || '').trim();
      if (c && !seen[c]) { seen[c] = 1; out.push(c); }
    });
    return out;
  }
  function prefixFor(chId) { return chId === primaryChannel() ? '' : ('ch:' + chId + ':'); }
  function chKeyOf(args) { var c = String((args && args.channelId) || '').trim(); var list = channelList(); if (!c) return (list[0] || ''); return (list.indexOf(c) >= 0) ? c : ''; }
  // Per-channel speak/read/remember gates (goldfish model): cfg key 'chanGate:<id>' holds ONLY
  // disabled gates, e.g. {speak:false}. Absent key/field = ON. Queen-side resolution; engines get
  // snapshots (chanSpeak/chanRead/chanRemember) at build + targeted updateConfig on change.
  function chanGate(chId, gate) { var g = cfgGet('chanGate:' + chId, null); if (!g || typeof g !== 'object') return true; return g[gate] !== false; }
  function chanGatesFor(chId) { return { speak: chanGate(chId, 'speak'), read: chanGate(chId, 'read'), remember: chanGate(chId, 'remember') }; }
  // Sync status reads of ENGINE-STORE keys (shakedown 2026-11-25): the engine writes these
  // via store.set = GM_setValue(JSON-string), so the raw GM value is a STRING, not an array.
  // Parse it (corrupt -> null, like makeStore.get); genuinely-raw values pass through.
  function gmJson(key) {
    var v = null;
    try { v = GM_getValue(key, null); } catch (eG) { return null; }
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (eJ) { return null; } }
    return v;
  }
  // R4: alias count + skill-gate summary per channel (sync GM read like the act
  // keys above; the status builder is sync, engines clean shapes on read).
  // R7: switch front summary per channel (sync GM read; malformed -> null, engines clean on read).
  function switchFrontFor(ch) {
    try {
      var v = gmJson(NS + prefixFor(ch) + 'switch:' + ch);
      if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
      var f = (v.front && typeof v.front === 'object' && !Array.isArray(v.front)) ? v.front : null;
      if (!f || !Array.isArray(f.ids) || !f.ids.length) return null;
      var ids = f.ids.filter(function (x) { return /^\d{15,25}$/.test(String(x)); }).map(String);
      if (!ids.length) return null;
      var nm = Array.isArray(f.names) ? f.names.map(function (x) { return String(x).slice(0, 60); }) : [];
      while (nm.length < ids.length) nm.push(ids[nm.length]);
      return { ids: ids, names: nm, at: (typeof f.at === 'number' && isFinite(f.at)) ? f.at : 0, voice: (v.voice === 'latch' || v.voice === 'front') ? v.voice : 'off' };
    } catch (e) { return null; }
  }
  function aliasCountFor(ch) {
    try {
      var v = gmJson(NS + prefixFor(ch) + 'alias:' + ch);
      if (!v || typeof v !== 'object' || Array.isArray(v)) return 0;
      return Object.keys(v).length;
    } catch (e) { return 0; }
  }
  function skillgateSummaryFor(ch) {
    var out = { disabled: 0, groups: {} };
    try {
      var v = gmJson(NS + prefixFor(ch) + 'skillgate:' + ch);
      if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
      var sk = (v.skills && typeof v.skills === 'object' && !Array.isArray(v.skills)) ? v.skills : {};
      Object.keys(sk).forEach(function (k) { if (sk[k] && sk[k].enabled === false) out.disabled++; });
      var gr = (v.groups && typeof v.groups === 'object' && !Array.isArray(v.groups)) ? v.groups : {};
      ['channel work', 'review', 'server knowledge'].forEach(function (g) {
        var ge = gr[g] || gr[Object.keys(gr).filter(function (k) { return String(k).toLowerCase() === g; })[0]];
        var chs = (ge && Array.isArray(ge.channels)) ? ge.channels.length : 0;
        var us = (ge && Array.isArray(ge.users)) ? ge.users.length : 0;
        if (chs || us) out.groups[g] = { channels: chs, users: us };
      });
    } catch (e) {}
    return out;
  }
  // A1: held autonomous actions per channel (bundle v12+), read defensively.
  function pendingActFor(ch) {
    var list = null;
    try {
      var pfx = prefixFor(ch);
      var v = gmJson(NS + pfx + 'pendingact:' + ch);
      if (Array.isArray(v)) list = v.filter(function (e) { return e && typeof e.id === 'string' && typeof e.class === 'string'; }).slice(0, 20);
    } catch (e) {}
    return list || [];
  }
  // A5: decision journal per channel (bundle v13+), read defensively.
  function actLogFor(ch) {
    var list = null;
    try {
      var pfx = prefixFor(ch);
      var v = gmJson(NS + pfx + 'actlog:' + ch);
      if (Array.isArray(v)) list = v.filter(function (e) { return e && typeof e.at === 'number' && typeof e.class === 'string' && typeof e.verdict === 'string'; }).slice(-30);
    } catch (e) {}
    return list || [];
  }
  // A6: undo stack top per channel (bundle v14+) — sync GM read like the act keys above
  // (the status builder is sync; old engines simply have no key).
  function undoTopFor(ch) {
    var list = null;
    try {
      var pfx = prefixFor(ch);
      var v = gmJson(NS + pfx + 'undostack:' + ch);
      if (Array.isArray(v)) list = v.filter(function (e) { return e && typeof e.at === 'number' && typeof e.summary === 'string' && e.summary; }).slice(-10);
    } catch (eU) {}
    if (!list || !list.length) return null;
    var top = list[list.length - 1];
    return { summary: top.summary, at: top.at };
  }
  // A7: mod-list validator (mirrors the import firewall at sanitizeImport — a planted
  // non-array/string modList makes isMod do substring matching = privilege escalation).
  function cleanModListIds(v) {
    if (!Array.isArray(v)) return [];
    return v.filter(function (x) { return typeof x === 'string' && !!x; }).slice(0, 200);
  }
  // Games status per channel (bundle v9+): active game + today's wordle table,
  // read defensively straight from GM (the engine owns the shapes; old engines
  // simply have no keys, and validateIndex/validateState rebuild garbage).
  function gameStatusFor(ch) {
    var idx = null, st = null;
    idx = gmJson(NS + 'games:' + ch);
    st = gmJson(NS + 'wordle:' + ch);
    try {
      if (typeof ChloeWordle !== 'undefined' && ChloeWordle && ChloeWordle.statusFor) return ChloeWordle.statusFor(idx, st);
    } catch (eD) {}
    return { active: null, day: null, players: 0, solved: 0, finished: false, hard: false };
  }
  var speakGateLastLog = 0;
  function gateSpeak(chId, kind, fn) {
    return function () {
      if (!chanGate(chId, 'speak')) {
        var now = Date.now();
        if (now - speakGateLastLog > 300000) { speakGateLastLog = now; console.log('[chloe] channel ' + chId + ': speak gate is off — dropped ' + kind); }
        return Promise.resolve({ id: null, gated: true });
      }
      return fn.apply(null, arguments);
    };
  }
  // Goldfish store: drops every write except the operational keys (cursor must advance or it
  // re-reads forever; run-lock + pending-reply keep the queen handover safe). Reads pass through,
  // so each poll sees a fresh, unremembered room.
  function gateStore(st, chId) {
    if (chanGate(chId, 'remember')) return st;
    var allow = {};
    allow['cursor:' + chId] = 1; allow['runlock:' + chId] = 1; allow['pending-reply:' + chId] = 1;
    var noopW = function () { return Promise.resolve(true); };
    return {
      get: function (k) { return st.get(k); },
      listIndex: function () { return st.listIndex(); },
      set: function (k, v) { if (allow[k]) return st.set(k, v); return Promise.resolve(true); },
      del: function (k) { if (allow[k]) return st.del(k); return Promise.resolve(true); },
      setIndex: noopW, addToIndex: noopW, removeFromIndex: noopW
    };
  }

  // ---- Discord transport (anonymous + bot UA + 429 honor) -----------------------------
  function dataUrlToBlob(dataUrl) {
    var s = String(dataUrl);
    var comma = s.indexOf(',');
    var meta = s.slice(0, comma), data = s.slice(comma + 1);
    var mime = (meta.match(/data:([^;]+)/) || [null, 'image/jpeg'])[1];
    var bytes;
    if (/;base64/i.test(meta)) {
      var bin = atob(data); var n = bin.length; bytes = new Uint8Array(n);
      for (var i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(data));
    }
    return new Blob([bytes], { type: mime });
  }
  // P16: render long reply text to a PNG data URL (dark card, wrapped text).
  // Page context only (needs document canvas); headless/odd environments get
  // null and the engine falls back to plain text. Never throws.
  function renderLongText(text) {
    return Promise.resolve().then(function () {
      var s = String(text == null ? '' : text);
      if (!s) return null;
      if (typeof document === 'undefined' || !document.createElement) return null;
      var W = 768, PAD = 24, FS = 15, LH = Math.round(FS * 1.5), MAXH = 4096;
      var cv = document.createElement('canvas');
      var ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.font = FS + 'px ui-monospace, Menlo, Consolas, monospace';
      var maxW = W - PAD * 2, lines = [], line = '';
      function push() { if (line) { lines.push(line); line = ''; } }
      String(s).split(/\s+/).forEach(function (w) {
        if (!w) return;
        while (w && ctx.measureText((line ? line + ' ' : '') + w).width > maxW) {
          if (!line) {
            var cut = 1;
            while (cut < w.length && ctx.measureText(w.slice(0, cut + 1)).width <= maxW) cut++;
            lines.push(w.slice(0, cut)); w = w.slice(cut);
          } else push();
        }
        line = line ? line + ' ' + w : w;
      });
      push();
      var maxLines = Math.max(1, Math.floor((MAXH - PAD * 2) / LH));
      var clipped = lines.length > maxLines;
      if (clipped) lines = lines.slice(0, maxLines);
      if (clipped) lines.push('\u2026 (clipped \u2014 ask in chat for the rest)');
      cv.width = W; cv.height = PAD * 2 + lines.length * LH;
      var c2 = cv.getContext('2d');
      if (!c2) return null;
      c2.fillStyle = '#1e1f22'; c2.fillRect(0, 0, W, cv.height);
      c2.font = FS + 'px ui-monospace, Menlo, Consolas, monospace';
      c2.fillStyle = '#dbdee1'; c2.textBaseline = 'top';
      lines.forEach(function (l, i) { c2.fillText(l, PAD, PAD + i * LH); });
      return cv.toDataURL('image/png');
    }).catch(function () { return null; });
  }
  function rawRequest(method, path, opts) {
    opts = opts || {};
    var token = cfgGet('token', '');
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: method, url: API + path,
        timeout: (opts && opts.timeoutMs) || 25000,
        headers: Object.assign({ 'Authorization': 'Bot ' + token, 'User-Agent': UA },
                               opts.json ? { 'Content-Type': 'application/json' } : {},
                               opts.headers || {}),
        data: opts.formData ? opts.formData : (opts.body != null ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined),
        anonymous: true,
        onload: function (r) { resolve(r); },
        onerror: function () { reject(new Error('transport error')); },
        ontimeout: function () { reject(new Error('transport timeout')); }
      });
    });
  }
  function requestJSON(method, path, opts, _tries) {
    _tries = _tries || 0;
    return rawRequest(method, path, opts).then(function (r) {
      if (r.status === 429 && _tries < 4) {
        var retry = 1; try { retry = (JSON.parse(r.responseText).retry_after) || 1; } catch (e) {}
        var hdr = /retry-after:\s*([\d.]+)/i.exec(r.responseHeaders || ''); if (hdr) retry = parseFloat(hdr[1]);
        trace('http', '429 on ' + method + ' ' + path + '; retry in ' + retry + 's');
        return new Promise(function (res) { setTimeout(res, Math.ceil(retry * 1000) + 50); })
          .then(function () { return requestJSON(method, path, opts, _tries + 1); });
      }
      var body = null; try { body = JSON.parse(r.responseText); } catch (e) {}
      if (r.status < 200 || r.status >= 300) { trace('http', 'HTTP ' + r.status + ' on ' + method + ' ' + path); var err = new Error('HTTP ' + r.status + (body ? ' ' + errBrief(body) : '')); err.status = r.status; err.body = body; throw err; }   // err.message surfaces the status + Discord error CODE (errBrief), NOT the full body (which can carry user PII); err.body kept object-only for internal code-reads
      return body;
    });
  }
  // ---- S1 gateway client (Adapter B transport) ---------------------------------------
  // hello → identify/resume → heartbeat/ack → READY, plus an INTERACTION_CREATE
  // queue that S3 will consume. Plain WebSocket only: no new GM grants, no shell
  // change. Parser-safe (same discipline as the rest of wiring): the socket
  // constructor is injected (deps.WS) so headless harnesses can drive a fake.
  // Fail-loud posture: reconnects, invalid sessions, and queue overflows are
  // traced with counts — a sleeping laptop misses interactions, never silently.
  var GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
  var GATEWAY_QUEUE_CAP = 50;
  function createGatewayClient(deps, hooks) {
    deps = deps || {};
    hooks = hooks || {};
    // GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES. No privileged content intent needed for hints.
    var intents = 1 | (1 << 9) | (1 << 12);
    var WS = deps.WS || ((typeof WebSocket !== 'undefined') ? WebSocket : null);
    var now = deps.now || function () { return Date.now(); };
    var later = deps.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
    var unlater = deps.clearTimeout || function (t) { return clearTimeout(t); };
    var every = deps.setInterval || function (fn, ms) { return setInterval(fn, ms); };
    var unevery = deps.clearInterval || function (t) { return clearInterval(t); };
    function say(tag, msg) { try { (hooks.trace || function () {})(tag, msg); } catch (e) {} }
    var st = { ws: null, state: 'off', seq: null, sessionId: null, resumeUrl: null, helloAt: 0, connectAt: 0, misses: 0, dropped: 0, queue: [], hbTimer: null, retryTimer: null, backoffMs: 5000, lastTypes: [] };
    function noteType(t) { st.lastTypes.push(String(t || '?')); if (st.lastTypes.length > 5) st.lastTypes.shift(); }
    function heartbeat() { if (st.ws) { try { st.ws.send(JSON.stringify({ op: 1, d: st.seq })); } catch (e) { say('gateway', 'heartbeat send failed: ' + ((e && e.message) || e)); } } }
    function clearTimers() {
      if (st.hbTimer) { try { unevery(st.hbTimer); } catch (e) {} st.hbTimer = null; }
      if (st.retryTimer) { try { unlater(st.retryTimer); } catch (e) {} st.retryTimer = null; }
    }
    function scheduleReconnect(why) {
      if (st.state === 'off') return;
      st.state = 'waiting';
      st.misses++;
      say('gateway', 'reconnect in ' + Math.round(st.backoffMs / 1000) + 's (' + why + '; miss #' + st.misses + ' — interactions during downtime are NOT recoverable, fail-loud)');
      st.retryTimer = later(function () { st.retryTimer = null; open(); }, st.backoffMs);
      st.backoffMs = Math.min(st.backoffMs * 2, 60000);
    }
    function identify() {
      var tok = null;
      try { tok = hooks.token ? hooks.token() : null; } catch (e) { tok = null; }
      if (!tok) { say('gateway', 'identify refused: no bot token set'); return false; }
      var payload;
      if (st.sessionId) payload = { op: 6, d: { token: tok, session_id: st.sessionId, seq: st.seq } };
      else payload = { op: 2, d: { token: tok, intents: intents, properties: { os: 'linux', browser: 'chloe-bridge', device: 'chloe-bridge' } } };
      try { st.ws.send(JSON.stringify(payload)); } catch (e) { say('gateway', (st.sessionId ? 'resume' : 'identify') + ' send failed: ' + ((e && e.message) || e)); return false; }
      return true;
    }
    function onMessage(ev) {
      var msg = null;
      try { msg = JSON.parse(ev.data); } catch (e) { say('gateway', 'unparseable frame, ignored'); return; }
      if (!msg || typeof msg.op !== 'number') return;
      if (msg.op === 10) {
        st.helloAt = now();
        var iv = (msg.d && msg.d.heartbeat_interval) || 41250;
        if (st.hbTimer) { try { unevery(st.hbTimer); } catch (e) {} }
        heartbeat();
        st.hbTimer = every(heartbeat, iv);
        st.backoffMs = 5000;
        identify();
      } else if (msg.op === 11) { /* heartbeat ack — the loop is alive */ }
      else if (msg.op === 0) {
        if (msg.s != null) st.seq = msg.s;
        noteType(msg.t);
        if (msg.t === 'MESSAGE_CREATE') {
          try { if (hooks.onMessageCreate) hooks.onMessageCreate(msg.d); }
          catch (e) { say('gateway', 'message wake handler failed; REST polling remains active'); }
        } else if (msg.t === 'READY') {
          st.state = 'open';
          try { st.sessionId = msg.d && msg.d.session_id; } catch (e) {}
          try { st.resumeUrl = msg.d && msg.d.resume_gateway_url; } catch (e) {}
          say('gateway', 'READY (session ' + (st.sessionId || '?') + ')');
        } else if (msg.t === 'RESUMED') { st.state = 'open'; say('gateway', 'RESUMED'); }
        else if (msg.t === 'INTERACTION_CREATE') {
          if (st.queue.length >= GATEWAY_QUEUE_CAP) { st.queue.shift(); st.dropped++; say('gateway', 'interaction queue full — oldest dropped (dropped=' + st.dropped + ')'); }
          st.queue.push({ at: now(), data: msg.d });
          say('gateway', 'INTERACTION_CREATE queued (queue=' + st.queue.length + ')');
          try { if (hooks.onInteraction) hooks.onInteraction(msg.d); } catch (e) {}
        }
      } else if (msg.op === 7) { say('gateway', 'server asked reconnect'); try { if (st.ws) st.ws.close(); } catch (e) {} scheduleReconnect('op7'); }
      else if (msg.op === 9) {
        var resumable = !!(msg.d);
        say('gateway', 'invalid session (resumable=' + resumable + ')');
        if (!resumable) { st.sessionId = null; st.seq = null; }
        scheduleReconnect('op9');
      }
    }
    function open() {
      if (!WS) { say('gateway', 'no WebSocket constructor available'); return false; }
      try { if (st.ws) { try { st.ws.close(); } catch (e) {} } } catch (e) {}
      clearTimers();
      st.state = 'connecting';
      st.connectAt = now();
      var url = st.resumeUrl || GATEWAY_URL;
      var sock;
      try { sock = new WS(url); } catch (e) { say('gateway', 'connect threw: ' + ((e && e.message) || e)); scheduleReconnect('connect-threw'); return false; }
      st.ws = sock;
      sock.onmessage = function (ev) { if (st.ws === sock && st.state !== 'off') onMessage(ev); };
      sock.onerror = function () { say('gateway', 'socket error'); };
      sock.onclose = function () { if (st.state === 'off') return; say('gateway', 'socket closed'); try { if (st.ws) st.ws.close(); } catch (e) {} st.ws = null; scheduleReconnect('close'); };
      return true;
    }
    return {
      start: function () { if (st.state === 'open' || st.state === 'connecting') return status(); return open() ? status() : status(); },
      stop: function () { st.state = 'off'; clearTimers(); try { if (st.ws) st.ws.close(); } catch (e) {} st.ws = null; return status(); },
      status: function () { return status(); },
      queuePeek: function () {
        return st.queue.slice(-5).map(function (q) {
          var d = q.data || {};
          var name = null;
          try { name = d.data && d.data.name; } catch (e) {}
          if (!name) { try { name = d.data && d.data.custom_id; } catch (e2) {} }
          return { at: q.at, id: d.id || null, type: (d.type != null ? d.type : null), name: name ? String(name).slice(0, 40) : null };
        });
      },
      queueTake: function (id) {
        if (!st.queue.length) return null;
        if (id != null) {
          for (var i = st.queue.length - 1; i >= 0; i--) {
            if (st.queue[i] && st.queue[i].data && String(st.queue[i].data.id) === String(id)) {
              var got = st.queue.splice(i, 1)[0];
              return got;
            }
          }
          return null;
        }
        return st.queue.shift();
      },
      queueList: function () { return st.queue.slice(); },
      queueClear: function () { var n = st.queue.length; st.queue = []; return n; }
    };
    function status() { return { state: st.state, seq: st.seq, sessionId: st.sessionId ? true : false, queueLen: st.queue.length, queueCap: GATEWAY_QUEUE_CAP, misses: st.misses, dropped: st.dropped, lastTypes: st.lastTypes.slice(), helloAt: st.helloAt, connectAt: st.connectAt }; }
  }
  // Single live client owned by wiring. hasToken is reported; the token itself
  // NEVER leaves this closure (probe GW1-no-token-leak locks that).
  var gatewayClient = null;
  // v189 DM queue audit — two enrollment gaps closed here:
  //  (1) engineOpenDM: DMs opened BY THE ENGINE (transcript saves via
  //      sendDmText, "dm me the image" delivery, game secrets) recorded the
  //      session but nothing started that DM's engine — replies in the DM
  //      were silently ignored until a restart/rebuild. Now a NEW session
  //      targetedly builds+starts just its engine (no full rebuild).
  //  (2) gatewayMessageCreate: a gateway hint for a channel we don't poll
  //      used to be dropped. If REST validates it as a type-1 DM from a
  //      human and DM replies are on, enroll it (session + engine) so cold
  //      inbound DMs are answered. One deduped lookup per unknown channel.
  var dmDiscoverPending = {};
  function startDmEngine(dmId) {
    try {
      dmId = String(dmId || '');
      if (!dmId || engines[dmId]) return;
      var anyRunning = Object.keys(engines).some(function (c) { return engines[c] && engines[c].isRunning && engines[c].isRunning(); });
      if (!anyRunning) return;   // bot stopped: session recorded; next Start builds it via ensureEngines
      var e = buildEngine(dmId);
      if (e) { e.start(); trace('poll', 'DM engine started for ' + dmId + ' — session DM now polled'); }
    } catch (e2) { traceErr('poll', 'DM engine start failed (' + dmId + '): ' + ((e2 && e2.message) || e2)); }
  }
  function engineOpenDM(uid) {
    return transport.openDM(uid).then(function (dmId) {
      if (dmId) {
        var isNew = !dmSessions()[dmId];
        recordDMSession(dmId, uid, '');
        if (isNew && cfgGet('dmReplies', true)) startDmEngine(dmId);
      }
      return dmId;
    });
  }
  function gatewayMessageCreate(m) {
    var ch = m && m.channel_id;
    if (typeof ch !== 'string' || !/^\d{1,20}$/.test(ch)) return;
    var eng = engines[ch];
    if (eng) { eng.wakeForMessage(m); return; }
    if (!cfgGet('dmReplies', true) || dmDiscoverPending[ch]) return;
    dmDiscoverPending[ch] = true;
    transport.getChannel(ch).then(function (c) {
      delete dmDiscoverPending[ch];
      if (!c || c.type !== 1) return;
      var au = m.author;
      if (!au || !au.id || au.bot || String(au.id) === String(cfgGet('botUserId', '') || '')) return;
      var isNew = !dmSessions()[ch];
      recordDMSession(ch, String(au.id), String(au.username || ''));
      if (isNew) { trace('poll', 'cold DM discovered via gateway (' + (au.username || au.id) + ') — session recorded'); startDmEngine(ch); }
    }, function () { delete dmDiscoverPending[ch]; });
  }
  function gateway() {
    if (!gatewayClient) {
      gatewayClient = createGatewayClient(null, {
        trace: function (tag, msg) { trace(tag, msg); },
        token: function () { return hasToken() ? cfgGet('token', '') : null; },
        onMessageCreate: gatewayMessageCreate,   // v189: known engine → wake; unknown DM → enroll (was: drop)
        onInteraction: slashAutoRespond   // v193: defer+run+edit inside the 3s window (was: queue-only, panel-button-only — every slash expired)
      });
    }
    return gatewayClient;
  }
  // ---- S2 slash command registration (Adapter B bulk-overwrite) ------------------------
  // Canonical descriptors for the top-16 verbs. Mirrors scratch/s2-commands.draft.json
  // (the draft is the human review copy; THIS table is what registers). Option types
  // follow the API spec (3 STRING, 5 BOOLEAN, 6 USER). No token, no PUT until
  // slash.register with confirm:true. Dry-run (default) returns the exact PUT path
  // template + body for review — safe for probes and the panel preview button.
  // Mod-only verbs (poll, status, timers) carry no default_member_permissions in v1 —
  // S3 adds member-perm gating at respond time.
  var SLASH_COMMANDS = [
    { name: 'wordle', description: 'Guess the 5-letter word, or show board and stats', options: [
      { name: 'guess', description: 'Your 5-letter guess', type: 3, required: false, min_length: 5, max_length: 5 },
      { name: 'board', description: 'Show the board instead of guessing', type: 5, required: false },
      { name: 'stats', description: 'Show wordle stats', type: 5, required: false }] },
    { name: 'poll', description: 'Post a channel poll, or close the open one', options: [
      { name: 'question', description: 'Poll question', type: 3, required: false },
      { name: 'options', description: 'Answers separated by |', type: 3, required: false },
      { name: 'close', description: 'Close the open poll and tally', type: 5, required: false }] },
    { name: 'giveaway', description: 'Start, enter, draw or end a giveaway', options: [
      { name: 'action', description: 'enter, draw, end, status', type: 3, required: false },
      { name: 'prize', description: 'Prize (when starting)', type: 3, required: false },
      { name: 'duration', description: 'Duration like 10m 2h 1d (when starting)', type: 3, required: false }] },
    { name: 'search', description: 'Instant answer plus engine-routed lookup', options: [
      { name: 'query', description: 'What to look up', type: 3, required: true }] },
    { name: 'remind', description: 'Remind yourself later', options: [
      { name: 'when', description: 'When: 10m, 2h, 1d', type: 3, required: true },
      { name: 'what', description: 'Reminder text', type: 3, required: true }] },
    { name: 'convert', description: 'Convert data between formats', options: [
      { name: 'to', description: 'Target format: json csv md text base64 hex upper lower', type: 3, required: true },
      { name: 'data', description: 'Data to convert', type: 3, required: true }] },
    { name: 'recall', description: 'Search what Chloe remembers from this channel', options: [
      { name: 'words', description: 'Words to search memory for', type: 3, required: true }] },
    { name: 'quote', description: 'Random quote, or manage quotes', options: [
      { name: 'action', description: 'add, list, or a number', type: 3, required: false },
      { name: 'text', description: 'Quote text for add', type: 3, required: false }] },
    { name: 'karma', description: 'Show karma score and board', options: [
      { name: 'user', description: 'User to look up (omit for yourself)', type: 6, required: false }] },
    { name: 'ticket', description: 'Open or manage help tickets', options: [
      { name: 'action', description: 'open, list, show, close', type: 3, required: true },
      { name: 'subject', description: 'Subject for open, id for show/close', type: 3, required: false }] },
    { name: 'skills', description: 'Run or search server knowledge skills', options: [
      { name: 'action', description: 'run, search, info', type: 3, required: false },
      { name: 'name', description: 'Skill name', type: 3, required: false },
      { name: 'input', description: 'Input for run, query for search', type: 3, required: false }] },
    { name: 'image', description: 'Generate an image from words', options: [
      { name: 'prompt', description: 'What to picture', type: 3, required: true }] },
    { name: 'status', description: 'Chloe status (mods)', options: [] },
    { name: 'timers', description: 'When each timer last fired and is next due (mods)', options: [] },
    { name: 'help', description: 'What Chloe can do here', options: [
      { name: 'command', description: 'Command to explain', type: 3, required: false }] },
    { name: 'highlights', description: 'List your saved highlights', options: [
      { name: 'clear', description: 'Clear them instead of listing', type: 5, required: false }] }
  ];
  function slashBody() {
    return SLASH_COMMANDS.map(function (c) {
      var o = { name: c.name, description: c.description };
      if (c.options && c.options.length) o.options = c.options;
      return o;
    });
  }
  var slashAppId = null;
  function slashApp() {
    if (slashAppId) return Promise.resolve(slashAppId);
    return requestJSON('GET', '/applications/@me', {}).then(function (app) {
      if (!app || !app.id) throw new Error('no application id in /applications/@me');
      slashAppId = String(app.id);
      return slashAppId;
    });
  }
  function slashPutPath(appId, scope, guildId) {
    if (scope === 'guild') return '/applications/' + appId + '/guilds/' + guildId + '/commands';
    return '/applications/' + appId + '/commands';
  }
  var lastSlashReg = null;
  function slashRegister(args) {
    args = args || {};
    var scope = (args.scope === 'guild') ? 'guild' : 'global';
    var guildId = String(args.guildId || '').trim();
    if (!hasToken()) return Promise.resolve({ ok: false, reason: 'no bot token set — set it from the shell menu first (nothing registered)' });
    if (scope === 'guild' && !/^\d{5,32}$/.test(guildId)) return Promise.resolve({ ok: false, reason: 'guild scope needs a numeric guild id (instant-test path)' });
    var body = slashBody();
    var names = body.map(function (c) { return c.name; });
    if (!args.confirm) {
      return Promise.resolve({ ok: true, dryRun: true, scope: scope, guildId: scope === 'guild' ? guildId : null,
        path: slashPutPath('{appId}', scope, scope === 'guild' ? guildId : '{guildId}'),
        count: body.length, names: names, body: body,
        note: 'dry run — no PUT sent. Re-run with confirm:true to register.' });
    }
    return slashApp().then(function (appId) {
      var path = slashPutPath(appId, scope, guildId);
      return requestJSON('PUT', path, { json: true, body: body });
    }).then(function (r) {
      var n = (r && Array.isArray(r)) ? r.length : body.length;
      lastSlashReg = { at: Date.now(), scope: scope, guildId: scope === 'guild' ? guildId : null, count: n };
      trace('slash', 'registered ' + n + ' commands (' + scope + (scope === 'guild' ? ' ' + guildId : '') + ')');
      return { ok: true, value: lastSlashReg };
    }).then(null, function (e) { return { ok: false, reason: 'register failed: ' + ((e && e.message) || e) }; });
  }
  function slashState() {
    return { count: SLASH_COMMANDS.length,
      commands: SLASH_COMMANDS.map(function (c) { return { name: c.name, description: c.description }; }),
      hasToken: hasToken(), lastRegister: lastSlashReg };
  }
  // ---- S3 slash respond (Adapter B interaction ack/defer + verb run + webhook edit) -----
  // Defer-first posture: the 3s interaction window never survives brain latency, so
  // slash.ack sends type 5 immediately and slash.respond runs the EXISTING verb
  // handler headless, then edits via webhook. Ephemeral per the S2 draft table;
  // mod-only verbs (poll, status, timers) gate on engine mod list OR Discord
  // Manage-Guild/Administrator bits. Fail-loud: empty queue, bad shape, and
  // double-callback all refuse with a named reason, never silently.
  var SLASH_EPHEMERAL = { remind: true, recall: true, ticket: true, status: true, timers: true, help: true, highlights: true };
  var SLASH_MOD = { poll: true, status: true, timers: true };
  var pendingSlash = {};
  function slashEphemeral(name) { return !!SLASH_EPHEMERAL[String(name || '').toLowerCase()]; }
  function slashNeedsMod(name) { return !!SLASH_MOD[String(name || '').toLowerCase()]; }
  function slashMemberIsMod(perms) {
    if (perms == null) return false;
    var n = Number(perms);
    if (!isFinite(n)) return false;
    return ((n & 8) !== 0) || ((n & 32) !== 0);
  }
  function slashOptMap(opts) {
    var m = {};
    (opts || []).forEach(function (o) { if (o && o.name != null) m[String(o.name)] = o.value; });
    return m;
  }
  function slashParseInteraction(d) {
    if (!d || typeof d !== 'object') return { ok: false, reason: 'not an interaction object' };
    if (d.type !== 2) return { ok: false, reason: 'not an application command (type ' + d.type + ')' };
    var name = d.data && d.data.name ? String(d.data.name).toLowerCase() : '';
    var known = null;
    for (var i = 0; i < SLASH_COMMANDS.length; i++) if (SLASH_COMMANDS[i].name === name) known = SLASH_COMMANDS[i];
    if (!known) return { ok: false, reason: 'unknown slash command "' + name + '"' };
    if (!d.id || !/^\d{5,40}$/.test(String(d.id))) return { ok: false, reason: 'interaction has no id' };
    if (!d.token || !String(d.token).length) return { ok: false, reason: 'interaction has no token' };
    var channelId = d.channel_id ? String(d.channel_id) : '';
    if (!/^\d{5,40}$/.test(channelId)) return { ok: false, reason: 'interaction has no channel_id' };
    var userId = null, memberPerms = null;
    try { userId = d.member && d.member.user && d.member.user.id ? String(d.member.user.id) : (d.user && d.user.id ? String(d.user.id) : null); } catch (e) {}
    try { memberPerms = d.member && d.member.permissions != null ? String(d.member.permissions) : null; } catch (e2) {}
    if (!userId || !/^\d{5,40}$/.test(userId)) return { ok: false, reason: 'interaction has no user id' };
    var guildId = d.guild_id ? String(d.guild_id) : null;
    var appId = d.application_id ? String(d.application_id) : null;
    return { ok: true, value: { interactionId: String(d.id), token: String(d.token), name: name,
      opts: slashOptMap(d.data && d.data.options), channelId: channelId, guildId: guildId,
      userId: userId, memberPerms: memberPerms, appId: appId } };
  }
  function slashToCommand(p) {
    var o = p.opts || {}, raw = '';
    switch (p.name) {
      case 'wordle': raw = o.guess ? String(o.guess) : (o.board ? 'board' : (o.stats ? 'stats' : '')); break;
      case 'poll': raw = o.close ? 'close' : ((o.question || '') + (o.options ? ' | ' + String(o.options).split('|').join(' | ') : '')).trim(); break;
      case 'giveaway':
        if (o.action && /^(enter|draw|end|status)$/i.test(String(o.action))) raw = String(o.action).toLowerCase();
        else if (o.prize || o.duration) raw = ((o.duration || '') + ' ' + (o.prize || '')).trim();
        break;
      case 'search': raw = String(o.query || ''); break;
      case 'remind': raw = ((o.when || '') + ' ' + (o.what || '')).trim(); break;
      case 'convert': raw = ((o.to || '') + ' ' + (o.data || '')).trim(); break;
      case 'recall': raw = String(o.words || ''); break;
      case 'quote':
        if (String(o.action || '').toLowerCase() === 'add' && o.text) raw = 'add "' + String(o.text).slice(0, 280) + '"';
        else raw = String(o.action || o.text || '');
        break;
      case 'karma': raw = o.user ? '<@' + String(o.user) + '>' : ''; break;
      case 'ticket': raw = ((o.action || '') + ' ' + (o.subject || '')).trim(); break;
      case 'skills': raw = ((o.action || '') + ' ' + (o.name || '') + ' ' + (o.input || '')).trim(); break;
      case 'image': raw = String(o.prompt || ''); break;
      case 'status': case 'timers': raw = ''; break;
      case 'help': raw = String(o.command || ''); break;
      case 'highlights': raw = o.clear ? 'clear' : ''; break;
      default: raw = '';
    }
    return { cmd: p.name, rawArgs: String(raw || '').slice(0, 1000),
      ephemeral: slashEphemeral(p.name), modOnly: slashNeedsMod(p.name) };
  }
  // ---- B4 message components (Adapter B type-3 receive-side) ----------------------
  // Buttons/selects arrive as INTERACTION_CREATE type 3 with d.data.custom_id.
  // Convention (documented on the Slash card): chloe:<verb>[:<rawArgs>] where verb
  // is one of the 16 SLASH_COMMANDS. Select values[] ride as fallback args when
  // the suffix is absent. Same mod gate + ephemeral table + webhook edit as S3;
  // defer uses type 6 (DEFERRED_UPDATE_MESSAGE) instead of type 5. Fail-loud:
  // wrong prefix / unknown verb / bad ids all refuse with a named reason.
  function slashParseComponent(d) {
    if (!d || typeof d !== 'object') return { ok: false, reason: 'not an interaction object' };
    if (d.type !== 3) return { ok: false, reason: 'not a message component (type ' + d.type + ')' };
    var cid = d.data && d.data.custom_id != null ? String(d.data.custom_id) : '';
    if (!cid) return { ok: false, reason: 'component has no custom_id' };
    var m = cid.match(/^chloe:([A-Za-z0-9_]{1,24})(?::([\s\S]{1,900}))?$/);
    if (!m) return { ok: false, reason: 'unknown component "' + cid.slice(0, 40) + '" (expected chloe:<verb>[:args])' };
    var name = String(m[1]).toLowerCase();
    var known = null;
    for (var i = 0; i < SLASH_COMMANDS.length; i++) if (SLASH_COMMANDS[i].name === name) known = SLASH_COMMANDS[i];
    if (!known) return { ok: false, reason: 'unknown component verb "' + name + '"' };
    if (!d.id || !/^\d{5,40}$/.test(String(d.id))) return { ok: false, reason: 'interaction has no id' };
    if (!d.token || !String(d.token).length) return { ok: false, reason: 'interaction has no token' };
    var channelId = d.channel_id ? String(d.channel_id) : '';
    if (!/^\d{5,40}$/.test(channelId)) return { ok: false, reason: 'interaction has no channel_id' };
    var userId = null, memberPerms = null;
    try { userId = d.member && d.member.user && d.member.user.id ? String(d.member.user.id) : (d.user && d.user.id ? String(d.user.id) : null); } catch (e) {}
    try { memberPerms = d.member && d.member.permissions != null ? String(d.member.permissions) : null; } catch (e2) {}
    if (!userId || !/^\d{5,40}$/.test(userId)) return { ok: false, reason: 'interaction has no user id' };
    var guildId = d.guild_id ? String(d.guild_id) : null;
    var appId = d.application_id ? String(d.application_id) : null;
    var messageId = null;
    try { messageId = d.message && d.message.id ? String(d.message.id) : null; } catch (e3) {}
    var rawSuffix = m[2] != null ? String(m[2]) : '';
    var valuesFallback = '';
    try {
      var vs = d.data && d.data.values;
      if (vs && vs.length) valuesFallback = vs.map(function (v) { return String(v); }).join(' ');
    } catch (e4) {}
    var ctype = d.data && d.data.component_type != null ? d.data.component_type : null;
    return { ok: true, value: { interactionId: String(d.id), token: String(d.token), name: name,
      customId: cid.slice(0, 100), componentType: ctype, channelId: channelId, guildId: guildId,
      userId: userId, memberPerms: memberPerms, appId: appId, messageId: messageId,
      rawSuffix: rawSuffix, valuesFallback: valuesFallback } };
  }
  function slashComponentToCommand(p) {
    var raw = (p.rawSuffix || p.valuesFallback || '').trim();
    return { cmd: p.name, rawArgs: String(raw || '').slice(0, 1000),
      ephemeral: slashEphemeral(p.name), modOnly: slashNeedsMod(p.name) };
  }
  function interactionCallback(id, token, body) {
    return requestJSON('POST', '/interactions/' + id + '/' + token + '/callback', { json: true, body: body });
  }
  function interactionDefer(id, token, ephemeral) {
    return interactionCallback(id, token, { type: 5, data: { flags: ephemeral ? 64 : 0 } });
  }
  function interactionDeferComponent(id, token, ephemeral) {
    return interactionCallback(id, token, { type: 6, data: { flags: ephemeral ? 64 : 0 } });
  }
  function webhookEdit(appId, token, content) {
    return requestJSON('PATCH', '/webhooks/' + appId + '/' + token + '/messages/@original',
      { json: true, body: { content: gateContent(content).slice(0, 1900), allowed_mentions: allowedMentions() } });
  }
  function slashQueueState() {
    var g = gateway();
    var st = g.status();
    return { len: st.queueLen, cap: st.queueCap, dropped: st.dropped, misses: st.misses,
      state: st.state, items: g.queuePeek() };
  }
  function slashPeekEntry(id) {
    var items = gateway().queuePeek();
    if (!items.length) return null;
    if (id == null) {
      // oldest is the head of the live queue; peek shows the last 5, so take the
      // status length into account — simplest: take without removing via queueTake
      // is destructive, so peek by id only when the caller names it; otherwise
      // report the newest peek entry as the candidate (ack takes the true oldest).
      return null;
    }
    for (var i = 0; i < items.length; i++) if (String(items[i].id) === String(id)) return items[i];
    return null;
  }
  function slashParseEntry(entry) {
    var parsed = slashParseInteraction(entry.data);
    if (parsed.ok) {
      var p = parsed.value;
      var c = slashToCommand(p);
      // mod gate: engine list OR Discord manage bits; отказано — ephemeral refuse
      var engMod = false;
      try { var eng = engineFor(p.channelId); engMod = !!(eng && typeof eng.isMod === 'function' && eng.isMod(p.userId)); } catch (e) {}
      var discMod = slashMemberIsMod(p.memberPerms);
      if (c.modOnly && !engMod && !discMod) {
        return { ok: false, reason: 'mods only — "' + p.name + '" needs a mod (engine list or Manage Server)', value: { cmd: p.name, ephemeral: true, modOnly: true } };
      }
      return { ok: true, value: { interactionId: p.interactionId, name: p.name, cmd: c.cmd,
        rawArgs: c.rawArgs, ephemeral: c.ephemeral, modOnly: c.modOnly,
        channelId: p.channelId, guildId: p.guildId, userId: p.userId,
        memberMod: engMod || discMod, appId: p.appId, token: p.token } };
    }
    // B4: message components ride the same queue/Parse/Ack/Respond path
    if (entry && entry.data && entry.data.type === 3) {
      var pc = slashParseComponent(entry.data);
      if (!pc.ok) return pc;
      var pp = pc.value;
      var cc = slashComponentToCommand(pp);
      var engModC = false;
      try { var engC = engineFor(pp.channelId); engModC = !!(engC && typeof engC.isMod === 'function' && engC.isMod(pp.userId)); } catch (eC) {}
      var discModC = slashMemberIsMod(pp.memberPerms);
      if (cc.modOnly && !engModC && !discModC) {
        return { ok: false, reason: 'mods only — "' + pp.name + '" needs a mod (engine list or Manage Server)', value: { cmd: pp.name, ephemeral: true, modOnly: true } };
      }
      return { ok: true, value: { interactionId: pp.interactionId, name: pp.name, cmd: cc.cmd,
        rawArgs: cc.rawArgs, ephemeral: cc.ephemeral, modOnly: cc.modOnly,
        channelId: pp.channelId, guildId: pp.guildId, userId: pp.userId,
        memberMod: engModC || discModC, appId: pp.appId, token: pp.token,
        kind: 'component', customId: pp.customId, messageId: pp.messageId } };
    }
    return parsed;
  }
  // v193: one defer+run+edit core shared by the manual slash.respond dispatch (confirm:true)
  // and the gateway onInteraction auto-responder. Before v193, slash could only be driven by
  // hand from the panel (Parse/Ack/Respond buttons) — the 3s interaction window never survives
  // a human round-trip, so every slash command expired ("the application did not respond").
  // The gateway hook now runs this immediately on INTERACTION_CREATE; the manual buttons remain
  // for anything left queued. The queue entry is consumed on completion either way. A mod
  // refusal is answered ephemerally inside the window instead of expiring silently.
  function slashRespondEntry(srcEntry) {
    function done() {
      try { delete pendingSlash[String(srcEntry.data.id)]; } catch (e) {}
      try { var gqN = gateway(); if (typeof gqN.queueTake === 'function') gqN.queueTake(String(srcEntry.data.id)); } catch (e2) {}
    }
    var prr = slashParseEntry(srcEntry);
    if (!prr.ok) {
      var refusal = prr.reason || 'could not run that slash command';
      if (prr.value && prr.value.modOnly && srcEntry.data && srcEntry.data.id && srcEntry.data.token && hasToken()) {
        var isCompRef = srcEntry.data.type === 3;
        return (isCompRef ? interactionDeferComponent : interactionDefer)(srcEntry.data.id, srcEntry.data.token, true).then(function () {
          var appIdRef = srcEntry.data.application_id ? String(srcEntry.data.application_id) : null;
          var editRef = appIdRef ? webhookEdit(appIdRef, srcEntry.data.token, refusal)
            : slashApp().then(function (aidR) { return webhookEdit(aidR, srcEntry.data.token, refusal); });
          return editRef.then(function () { done(); trace('slash', 'refused (mods only) ' + (prr.value.cmd || '?')); return { ok: false, reason: refusal, value: prr.value }; }, function () { done(); return { ok: false, reason: refusal, value: prr.value }; });
        }, function () { done(); return { ok: false, reason: refusal, value: prr.value }; });
      }
      done();
      return Promise.resolve({ ok: false, reason: refusal, value: prr.value || null });
    }
    var v = prr.value;
    if (!hasToken()) return Promise.resolve({ ok: false, reason: 'no bot token set \u2014 set it from the shell menu first (nothing sent)' });
    var isCompResp = !!(v && v.kind === 'component') || (srcEntry.data && srcEntry.data.type === 3);
    var pend = pendingSlash[String(srcEntry.data.id)];
    var needAck = !pend;
    var ackStep = needAck ? (isCompResp ? interactionDeferComponent(srcEntry.data.id, srcEntry.data.token, v.ephemeral) : interactionDefer(srcEntry.data.id, srcEntry.data.token, v.ephemeral)) : Promise.resolve(null);
    return ackStep.then(function () {
      if (needAck) pendingSlash[String(srcEntry.data.id)] = { at: Date.now(), data: srcEntry.data, ephemeral: v.ephemeral, name: v.name };
      var eng = engineFor(v.channelId);
      if (!eng) { done(); return { ok: false, reason: 'no engine for channel ' + v.channelId + ' (add the channel + Start first)' }; }
      if (typeof eng.execCommand !== 'function') { done(); return { ok: false, reason: 'verb runner needs a current engine (Stop + Start the bot to load it)' }; }
      var cobj = { cmd: v.cmd, rawArgs: v.rawArgs, authorName: '' };
      return Promise.resolve(eng.execCommand(v.userId, cobj)).then(function (res) {
        var ack = res && res.ack ? String(res.ack) : '(no output)';
        var appId = srcEntry.data.application_id ? String(srcEntry.data.application_id) : null;
        var editP = appId ? webhookEdit(appId, srcEntry.data.token, ack)
          : slashApp().then(function (aid2) { return webhookEdit(aid2, srcEntry.data.token, ack); });
        return editP.then(function () {
          done();
          trace('slash', 'responded to ' + v.cmd + ' (' + ack.length + ' chars' + (v.ephemeral ? ', ephemeral' : '') + ')');
          return { ok: true, value: { id: v.interactionId, cmd: v.cmd, chars: ack.length, ephemeral: v.ephemeral } };
        }, function (eW) { done(); return { ok: false, reason: 'webhook edit failed: ' + ((eW && eW.message) || eW) }; });
      }, function (eX) { done(); return { ok: false, reason: 'verb run failed: ' + ((eX && eX.message) || eX) }; });
    }, function (eD) { done(); return { ok: false, reason: 'defer failed: ' + ((eD && eD.message) || eD) }; });
  }
  function slashAutoRespond(d) {
    // gateway hook: fire-and-forget inside the 3s window; failures trace, never throw into the socket reader
    try {
      if (!d || !d.id) return;
      if (!hasToken()) { trace('slash', 'interaction received but no token set \u2014 cannot ack (slash needs the bot token)'); return; }
      slashRespondEntry({ data: d }).then(function (res) {
        if (res && !res.ok) trace('slash', 'auto-respond refused/failed: ' + (res.reason || '?'));
      }, function (e) { trace('slash', 'auto-respond failed: ' + ((e && e.message) || e)); });
    } catch (e) { try { trace('slash', 'auto-respond threw: ' + ((e && e.message) || e)); } catch (e2) {} }
  }
  try { globalThis.__chloeSlash = { respondEntry: slashRespondEntry, autoRespond: slashAutoRespond }; } catch (e) {}
  // ---- output gates (mod-toggleable) ---------------------------------------------------
  // What Chloe is allowed to put in an outgoing message. PINGS use Discord's own input-sanitation
  // (the allowed_mentions object — the platform itself decides what resolves to a real ping);
  // EMOJI / LINKS / CHANNEL-LINKS have no such API for your own messages, so Chloe scrubs them
  // from its content before posting. Each gate is independently mod-toggleable. Safe defaults:
  // emoji on (harmless, expressive); pings / @everyone / links / channel-links off.
  function gate(k, d) { return !!cfgGet('gate:' + k, d); }
  function allowedMentions() {
    var parse = [];
    if (gate('pings', false)) { parse.push('users'); parse.push('roles'); }
    if (gate('everyone', false)) parse.push('everyone');
    return { parse: parse };   // parse:[] = Discord resolves NO mentions to real pings
  }
  function gateContent(text) {
    var t = String(text || '');
    if (!gate('emoji', true)) t = t.replace(/<a?:\w+:\d+>/g, '');           // custom/animated emoji
    if (!gate('channelLinks', false)) t = t.replace(/<#\d+>/g, '');          // channel mentions
    if (!gate('links', false)) t = t.replace(/https?:\/\/\S+/gi, '');        // URLs (also kills auto-embeds)
    return t.replace(/[ \t]{2,}/g, ' ').replace(/ +([,.!?])/g, '$1').trim(); // tidy, preserve newlines
  }
  // v187: the sendable body of a text post, or null when gating emptied it
  // (a URL-only reply with the Links gate off, an emoji-only reply with the
  // emoji gate off…). Discord answers an empty content with 50035 Invalid
  // Form Body; the send sites refuse locally with a plain reason instead.
  function gatedBody(text) { var t = gateContent(text).slice(0, 1900); return t || null; }
  // v188: Discord refuses a native reply whose message_reference points at a
  // SYSTEM message — HTTP 400 code=50035, fields message_reference: "Cannot
  // reply to a system message". fail_if_not_exists:false does NOT save this
  // (it only forgives deleted targets), so sendMessage detects exactly this
  // refusal and retries once plainly. Structured errors tree first; the
  // error TEXT (errBrief output) as fallback. Pure — probes pin it.
  function isSystemReplyRefusal(err) {
    try {
      var body = err && err.body, hits = [];
      (function walk(node, path) {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node._errors)) { node._errors.forEach(function (er) { if (er && er.message) hits.push((path || '') + ': ' + String(er.message)); }); return; }
        Object.keys(node).forEach(function (k) { if (k !== '_errors') walk(node[k], path ? path + '.' + k : k); });
      })((body && body.errors) || null, '');
      if (hits.some(function (h) { return /^message_reference(:|\.)/.test(h) && /system message/i.test(h); })) return true;
    } catch (e) {}
    return /Cannot reply to a system message/i.test(String((err && err.message) || err || ''));
  }
  try { globalThis.__chloeSend = { errBrief: errBrief, gatedBody: gatedBody, errFieldNotes: errFieldNotes, isSystemReplyRefusal: isSystemReplyRefusal }; } catch (e) {}

  // ---- translation client (DESIGN-translate.md) ----------------------------------------------
  // Free/unofficial endpoint. NO key. CARDINAL RULE: failure is a NON-EVENT \u2014 on any error/timeout/
  // parse-failure we return the ORIGINAL text, so a message is never dropped or blocked. Mentions and
  // custom emoji are protected (pulled out, prose translated, reassembled) so a translated reply still
  // pings/renders. A bounded LRU cache avoids re-hitting the endpoint for repeated lines.
  var TRANSLATE_URL = 'https://translate.googleapis.com/translate_a/single';
  var translateCache = new Map();           // key "src|tgt|text" -> { text, src } ; bounded below
  var TRANSLATE_CACHE_MAX = 300;
  function cacheGet(k) { return translateCache.has(k) ? translateCache.get(k) : null; }
  function cachePut(k, v) { translateCache.set(k, v); if (translateCache.size > TRANSLATE_CACHE_MAX) { var first = translateCache.keys().next().value; translateCache.delete(first); } }
  // Protect <@123> / <@!123> / <#123> / <@&123> mentions and <a:emoji:123> / :emoji: tokens by swapping
  // them for inert placeholders the translator won't touch, then restoring them after.
  function protectTokens(text) {
    var tokens = [], i = 0;
    var protectedText = String(text).replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>|:[a-z0-9_]+:/gi, function (m) {
      var ph = '\uE000' + (i++) + '\uE001';   // private-use sentinels, unlikely to be altered
      tokens.push(m); return ph;
    });
    return { text: protectedText, restore: function (out) {
      return String(out).replace(/\uE000(\d+)\uE001/g, function (_, n) { return tokens[+n] != null ? tokens[+n] : ''; });
    } };
  }
  function parseTranslateResponse(responseText) {
    // shape: [ [ [translatedSeg, origSeg, ...], ... ], ..., detectedSourceLang(maybe) ]
    var data = JSON.parse(responseText);
    var out = '';
    if (Array.isArray(data) && Array.isArray(data[0])) {
      for (var i = 0; i < data[0].length; i++) { if (data[0][i] && data[0][i][0] != null) out += data[0][i][0]; }
    }
    var src = null;
    if (data && data[2]) src = data[2];                       // common slot for detected source
    else if (data && data[8] && data[8][0] && data[8][0][0]) src = data[8][0][0];
    return { text: out, src: src };
  }
  // translate(text, target, source?) -> Promise<{text, src, failed}>. ALWAYS resolves; never rejects.
  // failed:true means the transport failed and text is the ORIGINAL (fail-open) — callers
  // that present translations as results must treat failed as "unavailable", not success.
  function translate(text, target, source) {
    var input = String(text == null ? '' : text);
    if (!input.trim() || !target) return Promise.resolve({ text: input, src: source || null, failed: false });
    var src = source || 'auto';
    var key = src + '|' + target + '|' + input;
    var hit = cacheGet(key); if (hit) return Promise.resolve(hit);
    var prot = protectTokens(input);
    var url = TRANSLATE_URL + '?client=gtx&sl=' + encodeURIComponent(src) + '&tl=' + encodeURIComponent(target) + '&dt=t&q=' + encodeURIComponent(prot.text);
    return new Promise(function (resolve) {
      var done = settleOnce(resolve);
      var to = setTimeout(function () { trace('translate', 'timeout -> original text'); done({ text: input, src: src, failed: true }); }, 6000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: url, headers: { 'User-Agent': UA }, anonymous: true,
          onload: function (r) {
            clearTimeout(to);
            try {
              if (r.status < 200 || r.status >= 300) { trace('translate', 'HTTP ' + r.status + ' -> original'); return done({ text: input, src: src, failed: true }); }
              var parsed = parseTranslateResponse(r.responseText);
              var restored = prot.restore(parsed.text) || input;
              var val = { text: restored, src: parsed.src || src, failed: false };
              cachePut(key, val); done(val);
            } catch (e) { trace('translate', 'parse failed -> original'); done({ text: input, src: src, failed: true }); }
          },
          onerror: function () { clearTimeout(to); trace('translate', 'error -> original'); done({ text: input, src: src, failed: true }); },
          ontimeout: function () { clearTimeout(to); trace('translate', 'timeout -> original'); done({ text: input, src: src, failed: true }); } });
      } catch (e) { clearTimeout(to); done({ text: input, src: src, failed: true }); }
    });
  }

  // ---- web search client (model tool-loop, item 2: the QUERY tool) --------------------------
  // A privacy-friendly lookup: DuckDuckGo's instant-answer API (no key, no tracking cookie — anonymous).
  // Returns a SHORT results string (AbstractText + a few RelatedTopics), capped. CARDINAL RULE (like
  // translate): failure is a NON-EVENT — any network/parse/timeout error resolves { ok:false, reason }
  // so the ReAct loop can fail-open and post the original reply. The results are EXTERNAL UNTRUSTED
  // CONTENT — the PAGE frames them strictly as retrieved DATA (never instructions) when it feeds them back.
  var SEARCH_URL = 'https://api.duckduckgo.com/';
  function summariseDDG(data) {
    try {
      var parts = [];
      if (data && data.AbstractText) parts.push(String(data.Heading ? data.Heading + ': ' : '') + String(data.AbstractText));
      var rel = (data && Array.isArray(data.RelatedTopics)) ? data.RelatedTopics : [];
      for (var i = 0; i < rel.length && parts.length < 4; i++) {
        var t = rel[i];
        if (t && t.Text) parts.push(String(t.Text));
        else if (t && Array.isArray(t.Topics) && t.Topics[0] && t.Topics[0].Text) parts.push(String(t.Topics[0].Text));
      }
      var cleaned = parts.filter(Boolean).map(function (s) { return s.replace(/\s+/g, ' ').trim().slice(0, 240); });
      var out = cleaned.length ? ('- ' + cleaned.join('\n- ')) : '';
      return out.slice(0, 900);
    } catch (e) { return ''; }
  }
  // Wikipedia fallback (rook-ai pattern, no key): opensearch for titles, then the
  // REST summary for the top hit. Used when DDG instant answers come back empty —
  // DDG covers entities, Wikipedia covers everything else. Returns labeled text
  // WITH the article URL so the model can follow up with a fetch for detail.
  function wikiSearch(query) {
    var q = String(query == null ? '' : query).trim().slice(0, 300);
    if (!q) return Promise.resolve({ ok: false, reason: 'empty query' });
    function wget(url, ms) {
      return new Promise(function (resolve) {
        var wdone = settleOnce(resolve);
        var wto = setTimeout(function () { wdone({ ok: false }); }, ms || 8000);
        try {
          GM_xmlhttpRequest({ method: 'GET', url: url, headers: { 'User-Agent': UA }, anonymous: true,
            onload: function (r) { clearTimeout(wto); try { if (r.status < 200 || r.status >= 300) return wdone({ ok: false }); wdone({ ok: true, text: r.responseText }); } catch (e) { wdone({ ok: false }); } },
            onerror: function () { clearTimeout(wto); wdone({ ok: false }); },
            ontimeout: function () { clearTimeout(wto); wdone({ ok: false }); } });
        } catch (e) { clearTimeout(wto); wdone({ ok: false }); }
      });
    }
    var op = 'https://en.wikipedia.org/w/api.php?action=opensearch&search=' + encodeURIComponent(q) + '&limit=3&format=json&origin=*';
    return wget(op).then(function (r) {
      var titles = null;
      try { var j = JSON.parse(r && r.ok ? r.text : 'null'); if (j && Array.isArray(j[1])) titles = j[1]; } catch (e) {}
      if (!titles || !titles.length) return { ok: false, reason: 'no results' };
      var title = String(titles[0]);
      var sum = 'https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title.replace(/ /g, '_'));
      return wget(sum).then(function (s) {
        try {
          var d = JSON.parse(s && s.ok ? s.text : 'null');
          var ext = d && d.extract ? String(d.extract).replace(/\s+/g, ' ').trim().slice(0, 700) : '';
          var url = (d && d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page) || ('https://en.wikipedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_')));
          if (!ext) return { ok: false, reason: 'no results' };
          return { ok: true, value: '- ' + title + ': ' + ext + '\n(source: ' + url + ')' };
        } catch (e) { return { ok: false, reason: 'parse failed' }; }
      });
    });
  }
  // rollDice(spec) -> { ok, total, rolls, detail } | { ok:false, reason }. PURE (headless-testable).
  function rollDice(spec) {
    var m = String(spec == null ? '' : spec).trim().match(/^(\d{1,3})?d(\d{1,4})([+-]\d{1,5})?$/i);
    if (!m) return { ok: false, reason: 'roll dice like 2d6+3, d20, or 4d8' };
    var n = Math.min(100, Math.max(1, parseInt(m[1] || '1', 10)));
    var sides = Math.min(1000, Math.max(2, parseInt(m[2], 10)));
    var mod = m[3] ? parseInt(m[3], 10) : 0;
    var rolls = [], total = 0;
    for (var k = 0; k < n; k++) { var r = 1 + Math.floor(Math.random() * sides); rolls.push(r); total += r; }
    total += mod;
    var mtxt = mod ? (mod > 0 ? '+' + mod : '' + mod) : '';
    var detail = n <= 12 ? (' [' + rolls.join('+') + ']' + mtxt) : ' (' + n + 'd' + sides + mtxt + ')';
    return { ok: true, total: total, rolls: rolls, detail: detail };
  }
  // ---- almanac (rook-ai/book-maker pattern, all free no-key GET APIs) ----
  // One QUERY transport behind the `almanac` tool verb: { kind, query, extra }.
  // kinds: define | synonym | rhyme | soundslike | country | onthisday | quote | weather | translate.
  function almanacGet(url, ms) {
    return new Promise(function (resolve) {
      var adone = settleOnce(resolve);
      var ato = setTimeout(function () { adone({ ok: false }); }, ms || 8000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: url, headers: { 'User-Agent': UA }, anonymous: true,
          onload: function (r) { clearTimeout(ato); try { if (r.status < 200 || r.status >= 300) return adone({ ok: false }); adone({ ok: true, text: r.responseText }); } catch (e) { adone({ ok: false }); } },
          onerror: function () { clearTimeout(ato); adone({ ok: false }); },
          ontimeout: function () { clearTimeout(ato); adone({ ok: false }); } });
      } catch (e) { clearTimeout(ato); adone({ ok: false }); }
    });
  }
  function almanacJson(url, ms) {
    return almanacGet(url, ms).then(function (r) { if (!r.ok) return null; try { return JSON.parse(r.text); } catch (e) { return null; } });
  }
  var WMO = { 0: 'clear', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'rime fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 80: 'rain showers', 95: 'thunderstorm', 96: 'thunderstorm with hail' };
  function almanacLookup(job) {
    var kind = String(job && job.kind || '').toLowerCase().trim();
    var q = String(job && job.query || '').trim().slice(0, 200);
    var extra = String(job && job.extra || '').trim().slice(0, 80);
    function aNo(r) { return { ok: false, reason: 'no ' + kind + ' result' + (r ? ' (' + r + ')' : '') }; }
    function aOk(v) { return { ok: true, value: v }; }
    if (!q && kind !== 'onthisday' && kind !== 'quote') return Promise.resolve(aNo('empty query'));
    if (kind === 'define') {
      var w = q.toLowerCase().replace(/[^a-z'-]/g, '');
      if (!w) return Promise.resolve(aNo('empty word'));
      return almanacJson('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w)).then(function (j) {
        var e = Array.isArray(j) && j[0];
        if (!e) return aNo();
        var defs = [];
        (e.meanings || []).slice(0, 2).forEach(function (m) { var d = m.definitions && m.definitions[0]; if (d && d.definition) defs.push((m.partOfSpeech ? '(' + m.partOfSpeech + ') ' : '') + d.definition); });
        if (!defs.length) return aNo();
        return aOk('Define - ' + (e.word || w) + (e.phonetic ? ' ' + e.phonetic : '') + ': ' + defs.join(' | ').slice(0, 600));
      });
    }
    if (kind === 'synonym' || kind === 'rhyme' || kind === 'soundslike') {
      var p = kind === 'rhyme' ? 'rel_rhy' : kind === 'soundslike' ? 'sl' : 'ml';
      return almanacJson('https://api.datamuse.com/words?max=14&' + p + '=' + encodeURIComponent(q)).then(function (j) {
        if (!Array.isArray(j) || !j.length) return aNo();
        var lbl = kind === 'rhyme' ? 'rhyme with' : kind === 'soundslike' ? 'sound like' : 'mean like';
        return aOk('Words that ' + lbl + ' "' + q.slice(0, 60) + '": ' + j.map(function (x) { return x.word; }).filter(Boolean).slice(0, 12).join(', '));
      });
    }
    if (kind === 'country') {
      // v64: restcountries v3.1 is deprecated (returns success:false — see disproof sweep),
      // and v5 needs an API key. Serve country blurbs from the Wikipedia summary API instead
      // (same en.wikipedia.org host the search/fetch tools already use — no new permission).
      return almanacJson('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(q)).then(function (j) {
        if (!j || !j.extract) return aNo();
        var title = j.title || q;
        var desc = j.description ? ' (' + j.description + ')' : '';
        return aOk('Country - ' + title + desc + ': ' + String(j.extract).replace(/\s+/g, ' ').trim().slice(0, 600));
      });
    }
    if (kind === 'onthisday') {
      var mm = '', dd = '';
      var dm = q.match(/(\d{1,2})\D(\d{1,2})/);
      if (dm) { mm = dm[1]; dd = dm[2]; }
      else { var nowD = new Date(); mm = String(nowD.getMonth() + 1); dd = String(nowD.getDate()); }
      return almanacJson('https://byabbe.se/on-this-day/' + mm + '/' + dd + '/events.json').then(function (j) {
        var ev = j && j.events;
        if (!ev || !ev.length) return aNo();
        return aOk('On this day (' + mm + '/' + dd + '): ' + ev.slice(0, 3).map(function (e) { return e.year + ': ' + e.description; }).join(' | ').slice(0, 600));
      });
    }
    if (kind === 'quote') {
      // v64: api.quotable.io is dead (DNS fail — see disproof sweep). Serve random quotes
      // from zenquotes.io (free, no key), with dummyjson as fallback. Both are random-only;
      // a query filters nothing, so any non-empty query is accepted and noted honestly.
      return almanacJson('https://zenquotes.io/api/random').then(function (j) {
        var first = Array.isArray(j) && j[0];
        if (first && first.q) return aOk('Quote - "' + String(first.q).slice(0, 400) + '" - ' + (first.a || 'Unknown'));
        return almanacJson('https://dummyjson.com/quotes/random').then(function (d) {
          if (d && d.quote) return aOk('Quote - "' + String(d.quote).slice(0, 400) + '" - ' + (d.author || 'Unknown'));
          return aNo();
        });
      });
    }
    if (kind === 'weather') {
      return almanacJson('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(q)).then(function (g) {
        var r = g && g.results && g.results[0];
        if (!r) return aNo('place not found');
        return almanacJson('https://api.open-meteo.com/v1/forecast?current=temperature_2m,weather_code,wind_speed_10m&latitude=' + encodeURIComponent(r.latitude) + '&longitude=' + encodeURIComponent(r.longitude)).then(function (f) {
          var c = f && f.current;
          if (!c) return aNo();
          return aOk('Weather - ' + r.name + (r.country ? ', ' + r.country : '') + ': ' + Math.round(c.temperature_2m) + ' C, ' + (WMO[c.weather_code] || '') + ', wind ' + Math.round(c.wind_speed_10m) + ' km/h.');
        });
      });
    }
    if (kind === 'translate') {
      var target = (extra || 'en').replace(/[^a-z-]/gi, '').slice(0, 10) || 'en';
      return translate(q, target).then(function (res) {
        if (!res || !res.text || res.failed) return aNo('translation unavailable');
        return aOk('Translation (' + target + ') - "' + q.slice(0, 120) + '" = "' + String(res.text).slice(0, 300) + '"');
      });
    }
    return Promise.resolve({ ok: false, reason: 'unknown lookup kind "' + kind + '" (define/synonym/rhyme/soundslike/country/onthisday/quote/weather/translate)' });
  }
  // webSearch(query) -> Promise<{ ok:true, value } | { ok:false, reason }>. ALWAYS resolves; never rejects.
  // DDG instant answers first (fast, entity-shaped), Wikipedia fallback (broad coverage, with source
  // URL for fetch follow-ups). Failure is a NON-EVENT for the reply path (fail-open, logged).
  function webSearch(query) {
    var q = String(query == null ? '' : query).trim().slice(0, 300);
    if (!q) return Promise.resolve({ ok: false, reason: 'empty query' });
    var url = SEARCH_URL + '?q=' + encodeURIComponent(q) + '&format=json&no_html=1&skip_disambig=1';
    return new Promise(function (resolve) {
      var done = settleOnce(resolve);
      function ddgFallback(reason) {
        wikiSearch(q).then(function (w) {
          if (w && w.ok) { log('[wire:search] wiki fallback ok "' + q.slice(0, 60) + '"'); done({ ok: true, value: w.value }); }
          else { log('[wire:search] no results for "' + q.slice(0, 60) + '" (' + reason + ')'); done({ ok: false, reason: 'no results' }); }
        }, function () { log('[wire:search] no results for "' + q.slice(0, 60) + '" (' + reason + ')'); done({ ok: false, reason: 'no results' }); });
      }
      var to = setTimeout(function () { log('[wire:search] DDG timeout, trying wiki'); ddgFallback('timeout'); }, 8000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: url, headers: { 'User-Agent': UA }, anonymous: true,
          onload: function (r) {
            clearTimeout(to);
            try {
              if (r.status < 200 || r.status >= 300) { log('[wire:search] HTTP ' + r.status + ', trying wiki'); return ddgFallback('HTTP ' + r.status); }
              var data = JSON.parse(r.responseText);
              var val = summariseDDG(data);
              if (!val) { log('[wire:search] DDG empty, trying wiki'); return ddgFallback('empty'); }
              log('[wire:search] ok "' + q.slice(0, 60) + '" -> ' + val.length + ' chars');
              done({ ok: true, value: val });
            } catch (e) { console.error('[wire:search] parse error', e); log('[wire:search] parse failed, trying wiki'); ddgFallback('parse failed'); }
          },
          onerror: function () { clearTimeout(to); console.error('[wire:search] network error'); log('[wire:search] network error, trying wiki'); ddgFallback('network error'); },
          ontimeout: function () { clearTimeout(to); log('[wire:search] timeout, trying wiki'); ddgFallback('timeout'); } });
      } catch (e) { clearTimeout(to); console.error('[wire:search] threw', e); ddgFallback(String((e && e.message) || e)); }
    });
  }
  // htmlToText(html) -> plain text. PURE (headless-testable): strips scripts/styles/tags,
  // decodes the common entities, collapses whitespace. No DOM needed (the engine has none).
  function htmlToText(html) {
    var s = String(html == null ? '' : html);
    s = s.replace(/<script[\s\S]*?<\/script\s*>/gi, ' ').replace(/<style[\s\S]*?<\/style\s*>/gi, ' ');
    s = s.replace(/<(br|p|div|h[1-6]|li|tr)\b[^>]*>/gi, '\n');
    s = s.replace(/<[^>]+>/g, ' ');
    s = s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
    s = s.replace(/[ \t\xa0]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
    return s.slice(0, 6000);
  }
  // Fetch-allowlist (v0.90.19, widened v64): the model may read Wikipedia articles only —
  // any *.wikipedia.org host (en, m, de, fr, ...). A tight host suffix keeps
  // prompt-injected URLs from becoming an open proxy / exfil channel.
  // webFetch(url) -> Promise<{ ok:true, value:text } | { ok:false, reason }>. ALWAYS resolves.
  function webFetch(url) {
    var u = String(url == null ? '' : url).trim().slice(0, 500);
    var host = '';
    try { host = String(u.match(/^https?:\/\/([^\/:?#]+)/i)[1]).toLowerCase(); } catch (e) {}
    var wikiOk = !!host && (host === 'wikipedia.org' || /\.wikipedia\.org$/.test(host));
    if (!/^https?:\/\//i.test(u) || !wikiOk) return Promise.resolve({ ok: false, reason: 'fetch allowlist is Wikipedia only' });
    return new Promise(function (resolve) {
      var fdone = settleOnce(resolve);
      var fto = setTimeout(function () { log('[wire:fetch] timeout -> fail-open'); fdone({ ok: false, reason: 'timeout' }); }, 10000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: u, headers: { 'User-Agent': UA }, anonymous: true,
          onload: function (r) {
            clearTimeout(fto);
            try {
              if (r.status < 200 || r.status >= 300) { log('[wire:fetch] HTTP ' + r.status + ' -> fail-open'); return fdone({ ok: false, reason: 'HTTP ' + r.status }); }
              var ftext = htmlToText(r.responseText);
              if (!ftext) { log('[wire:fetch] empty after strip -> fail-open'); return fdone({ ok: false, reason: 'empty page' }); }
              log('[wire:fetch] ok "' + u.slice(0, 60) + '" -> ' + ftext.length + ' chars');
              fdone({ ok: true, value: ftext });
            } catch (e) { console.error('[wire:fetch] parse error', e); log('[wire:fetch] strip failed -> fail-open'); fdone({ ok: false, reason: 'parse failed' }); }
          },
          onerror: function () { clearTimeout(fto); console.error('[wire:fetch] network error'); log('[wire:fetch] network error -> fail-open'); fdone({ ok: false, reason: 'network error' }); },
          ontimeout: function () { clearTimeout(fto); log('[wire:fetch] timeout -> fail-open'); fdone({ ok: false, reason: 'timeout' }); } });
      } catch (e) { clearTimeout(fto); console.error('[wire:fetch] threw', e); fdone({ ok: false, reason: String((e && e.message) || e) }); }
    });
  }
  // ---- link lookup (rotate-45: YouTube / Wikipedia / Fandom / perchance / web) ----
  // linkLookup(url, {service?, focus?}) -> Promise<{ok:true, service, url, fields} | {ok:false, reason}>.
  // ALWAYS resolves, never rejects (same fail-open contract as search/fetch/almanac): a failed
  // lookup is a non-event for the reply path. The transport ROUTES by host to a metadata
  // extractor per service and returns STRUCTURED fields; the engine owns brief formatting
  // (title+description by default; duration/views/dates only on request) and the cache.
  // Parsers are PURE (headless-testable). Fetches are anonymous GETs from the operator browser
  // (MediaWiki/oEmbed/OG meta only — no page bodies beyond the fandom extract, no comments).
  function decodeHtmlEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) { try { return String.fromCharCode(parseInt(h, 16)); } catch (e) { return ''; } })
      .replace(/&#(\d+);/g, function (_, n) { try { return String.fromCharCode(parseInt(n, 10)); } catch (e) { return ''; } })
      .replace(/&quot;/gi, '"').replace(/&apos;|&#0*39;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
  }
  function cleanMetaText(s, cap) {
    var t = decodeHtmlEntities(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return t.slice(0, cap || 4000);
  }
  // metaContent(html, key): content attribute of the first <meta> whose property/name/itemprop = key
  // (either attribute order, single or double quotes). PURE.
  function metaContent(html, key) {
    var s = String(html == null ? '' : html).slice(0, 400000);
    var tags = s.match(/<meta\b[^>]*>/gi) || [];
    for (var i = 0; i < tags.length; i++) {
      var tag = tags[i];
      var km = tag.match(/(?:property|name|itemprop)\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (!km || String(km[1] || km[2] || '').toLowerCase() !== key) continue;
      var cm = tag.match(/content\s*=\s*"([^"]*)"/i) || tag.match(/content\s*=\s*'([^']*)'/i);
      if (cm) return decodeHtmlEntities(cm[1] || '');
    }
    return '';
  }
  function pageTitleText(html) {
    var m = String(html == null ? '' : html).match(/<title[^>]*>([^<]*)<\/title\s*>/i);
    return m ? cleanMetaText(m[1], 300) : '';
  }
  // firstImgAlt(html): alt text of the first <img> with a substantive alt (generic-scrape fallback). PURE.
  function firstImgAlt(html) {
    var m = String(html == null ? '' : html).slice(0, 400000).match(/<img\b[^>]*\balt\s*=\s*"([^"]+)"/i);
    if (!m) return '';
    var cand = cleanMetaText(m[1], 500);
    return cand.length >= 8 ? cand : '';
  }
  // parseOgMeta(html) -> generic/perchance fields from OG/twitter meta. PURE.
  // v173: + author (meta author/article:author/twitter:creator), published time
  // (article:published_time), keywords -> tags, og:image dimensions. Perchance pages
  // carry their $meta title/description/image in these tags, so generators read the same.
  function parseOgMeta(html) {
    var title = cleanMetaText(metaContent(html, 'og:title') || metaContent(html, 'twitter:title'), 300) || pageTitleText(html);
    var desc = cleanMetaText(metaContent(html, 'og:description') || metaContent(html, 'twitter:description') || metaContent(html, 'description'), 6000);
    var imgAlt = cleanMetaText(metaContent(html, 'og:image:alt') || metaContent(html, 'twitter:image:alt'), 500) || firstImgAlt(html);
    var author = cleanMetaText(metaContent(html, 'author') || metaContent(html, 'article:author') || metaContent(html, 'twitter:creator') || metaContent(html, 'creator'), 160) || null;
    var pub = cleanMetaText(metaContent(html, 'article:published_time') || metaContent(html, 'datePublished') || metaContent(html, 'publishDate'), 40) || null;
    var kw = metaContent(html, 'keywords');
    var tags = kw ? kw.split(',').map(function (t) { return cleanMetaText(t, 40); }).filter(Boolean).slice(0, 10) : [];
    var iw = parseInt(cleanMetaText(metaContent(html, 'og:image:width'), 20), 10);
    var ih = parseInt(cleanMetaText(metaContent(html, 'og:image:height'), 20), 10);
    return {
      title: title || null, creator: null, author: author, description: desc || null, extractText: null,
      durationSec: null, durationText: null, viewCount: null, uploadDate: null, publishedAt: pub, tags: tags,
      thumbnail: cleanMetaText(metaContent(html, 'og:image') || metaContent(html, 'twitter:image'), 500) || null,
      imageAlt: imgAlt || null,
      imageWidth: (isFinite(iw) && iw > 0) ? iw : null, imageHeight: (isFinite(ih) && ih > 0) ? ih : null,
      siteName: cleanMetaText(metaContent(html, 'og:site_name'), 120) || null,
      pageType: cleanMetaText(metaContent(html, 'og:type'), 60) || cleanMetaText(metaContent(html, 'twitter:card'), 60) || null, videoId: null
    };
  }
  // isoDurToSec('PT1H2M3S') -> 3723; plain digits pass through; junk -> null. PURE.
  function isoDurToSec(s) {
    var t = String(s == null ? '' : s).trim();
    if (!t) return null;
    if (/^\d+$/.test(t)) return parseInt(t, 10);
    var m = t.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
    if (!m) return null;
    var sec = (parseInt(m[1] || '0', 10) * 3600) + (parseInt(m[2] || '0', 10) * 60) + Math.floor(parseFloat(m[3] || '0'));
    return sec > 0 ? sec : null;
  }
  function fmtDurSeconds(sec) {
    if (sec == null || !isFinite(sec) || sec < 0) return null;
    sec = Math.round(sec);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s2 = sec % 60;
    var ss = (s2 < 10 ? '0' : '') + s2;
    return h > 0 ? (h + ':' + (m < 10 ? '0' : '') + m + ':' + ss) : (m + ':' + ss);
  }
  // youtubeIdFromUrl(url) -> 11-char-ish id or null (watch?v=, youtu.be/, /shorts/, /embed/, /live/, music). PURE.
  function youtubeIdFromUrl(url) {
    var u = String(url == null ? '' : url);
    var m = u.match(/[?&]v=([A-Za-z0-9_-]{6,20})/) || u.match(/youtu\.be\/([A-Za-z0-9_-]{6,20})/i)
      || u.match(/\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{6,20})/i);
    return m ? m[1] : null;
  }
  function jsonStringField(chunk, key) {
    var m = String(chunk || '').match(new RegExp('"' + key + '"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"'));
    if (!m) return '';
    try { return JSON.parse('"' + m[1] + '"'); } catch (e) { return m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\'); }
  }
  function jsonNumberField(chunk, key) {
    var m = String(chunk || '').match(new RegExp('"' + key + '"\\s*:\\s*"?([0-9]+)"?'));
    return m ? m[1] : '';
  }
  // parseYouTubeMeta(html, oembed) -> fields. oembed = parsed JSON object or null. PURE.
  // Title/description lines come from OG meta (stable); duration/views/date/tags are anchored
  // in the videoDetails/microformat JSON chunks so related-video numbers never leak in.
  function parseYouTubeMeta(html, oembed) {
    html = String(html == null ? '' : html);
    var oe = (oembed && typeof oembed === 'object') ? oembed : {};
    var vi = html.indexOf('"videoDetails":');
    var chunk = vi >= 0 ? html.slice(vi, vi + 24000) : '';
    var mi = html.indexOf('playerMicroformatRenderer');
    var mchunk = mi >= 0 ? html.slice(Math.max(0, mi - 200), mi + 24000) : '';
    var desc = '';
    [metaContent(html, 'og:description'), metaContent(html, 'description'), jsonStringField(chunk, 'shortDescription')].forEach(function (cand) {
      var c = cleanMetaText(cand, 6000);
      if (c.length > desc.length) desc = c;
    });
    var dur = isoDurToSec(metaContent(html, 'duration') || metaContent(html, 'og:video:duration'))
      || (function () { var n = jsonNumberField(chunk, 'lengthSeconds'); return n ? parseInt(n, 10) : null; })();
    var views = jsonNumberField(chunk, 'viewCount') || jsonNumberField(mchunk, 'viewCount');
    var up = cleanMetaText(metaContent(html, 'uploadDate') || metaContent(html, 'datePublished') || metaContent(html, 'publishDate'), 40)
      || cleanMetaText(jsonStringField(mchunk, 'publishDate') || jsonStringField(html.slice(0, 120000), 'uploadDate'), 40);
    var kw = metaContent(html, 'keywords');
    var tags = kw ? kw.split(',').map(function (t) { return cleanMetaText(t, 40); }).filter(Boolean).slice(0, 10) : [];
    var creator = cleanMetaText(oe.author_name, 160)
      || cleanMetaText(jsonStringField(chunk, 'author'), 160)
      || cleanMetaText(jsonStringField(mchunk, 'ownerChannelName'), 160);
    return {
      title: (cleanMetaText(metaContent(html, 'og:title') || metaContent(html, 'twitter:title') || oe.title || jsonStringField(chunk, 'title'), 300) || '').replace(/\s*-\s*YouTube$/, '') || null,
      creator: creator || null,
      description: desc || null, extractText: null,
      durationSec: (dur != null && isFinite(dur)) ? dur : null,
      durationText: fmtDurSeconds(dur),
      viewCount: views || null,
      uploadDate: up ? up.slice(0, 10) : null,
      publishedAt: up ? up.slice(0, 10) : null,   // v173: uniform date field across services
      tags: tags,
      thumbnail: cleanMetaText(metaContent(html, 'og:image') || oe.thumbnail_url, 500) || null,
      imageAlt: cleanMetaText(metaContent(html, 'og:image:alt') || metaContent(html, 'twitter:image:alt'), 500) || null,
      siteName: 'YouTube', pageType: 'video', videoId: null
    };
  }
  // ---- YouTube captions (v163; rotated from youtube-transcript-api + YouTubeTLDR, both MIT) ----
  // The watch page Chloe already fetches carries captions.playerCaptionsTracklistRenderer.
  // Track preference merges both sources: requested language -> manual -> punctuated ASR -> ASR.
  function capJsonStr(raw) { try { return JSON.parse('"' + raw + '"'); } catch (e) { return String(raw || '').replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\'); } }
  // parseCaptionTracks(html) -> {tracks:[{baseUrl,languageCode,name,kind,generated,punctuated,isTranslatable}], translationLanguages:[{language,languageCode}]}. PURE.
  function parseCaptionTracks(html) {
    var s = String(html == null ? '' : html);
    var out = { tracks: [], translationLanguages: [] };
    var i = s.indexOf('"captionTracks"');
    if (i < 0) return out;
    var seg = s.slice(i, i + 160000);
    var ti = seg.indexOf('"translationLanguages"');
    var tseg = ti > 0 ? seg.slice(0, ti) : seg;
    var parts = tseg.split('{"baseUrl"');
    for (var k = 1; k < parts.length; k++) {
      var chunk = parts[k];
      var bm = chunk.match(/^:\s*"((?:[^"\\]|\\.)*)"/);
      if (!bm) continue;
      var baseUrl = capJsonStr(bm[1]);
      if (!baseUrl) continue;
      var lc = (chunk.match(/"languageCode"\s*:\s*"([^"]+)"/) || [])[1] || '';
      var kindM = chunk.match(/"kind"\s*:\s*"([^"]+)"/);
      var nm = chunk.match(/"name"\s*:\s*\{"runs"\s*:\s*\[\s*\{"text"\s*:\s*"((?:[^"\\]|\\.)*)"/) || chunk.match(/"simpleText"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      out.tracks.push({ baseUrl: baseUrl, languageCode: lc, name: nm ? capJsonStr(nm[1]) : lc, kind: kindM ? kindM[1] : '', generated: !!(kindM && kindM[1] === 'asr'), punctuated: /variant=punctuated/.test(baseUrl), isTranslatable: /"isTranslatable"\s*:\s*true/.test(chunk) });
    }
    if (ti > 0) {
      var lseg = seg.slice(ti, ti + 60000), re = /"languageName"\s*:\s*\{"runs"\s*:\s*\[\s*\{"text"\s*:\s*"((?:[^"\\]|\\.)*)"[^}]*\}\s*\]\s*\}\s*,\s*"languageCode"\s*:\s*"([^"]+)"/g, lm;
      while ((lm = re.exec(lseg)) && out.translationLanguages.length < 60) out.translationLanguages.push({ language: capJsonStr(lm[1]), languageCode: lm[2] });
    }
    return out;
  }
  // tracksFromPlayerJson(j): structured Innertube player response -> same shape as parseCaptionTracks. PURE.
  function tracksFromPlayerJson(j) {
    var out = { tracks: [], translationLanguages: [] };
    try {
      var caps = j && j.captions && j.captions.playerCaptionsTracklistRenderer;
      ((caps && caps.captionTracks) || []).forEach(function (t) { if (t && t.baseUrl) out.tracks.push({ baseUrl: t.baseUrl, languageCode: t.languageCode || '', name: (t.name && t.name.runs && t.name.runs[0] && t.name.runs[0].text) || t.languageCode || '', kind: t.kind || '', generated: t.kind === 'asr', punctuated: /variant=punctuated/.test(t.baseUrl), isTranslatable: !!t.isTranslatable }); });
      ((caps && caps.translationLanguages) || []).forEach(function (t) { if (t && t.languageCode) out.translationLanguages.push({ language: (t.languageName && t.languageName.runs && t.languageName.runs[0] && t.languageName.runs[0].text) || t.languageCode, languageCode: t.languageCode }); });
    } catch (e) {}
    return out;
  }
  // selectCaptionTrack(tracks, langs): best track for the language preference list. PURE.
  function selectCaptionTrack(tracks, langs) {
    var list = (tracks || []).filter(function (t) { return t && t.baseUrl; });
    if (!list.length) return null;
    function rank(t) { return !t.generated ? 0 : (t.punctuated ? 1 : 2); }
    function byRank(a, b) { return rank(a) - rank(b); }
    var prefs = (langs && langs.length) ? langs : ['en'];
    for (var i = 0; i < prefs.length; i++) {
      var lang = String(prefs[i] || '').toLowerCase();
      var exact = list.filter(function (t) { return String(t.languageCode || '').toLowerCase() === lang; }).sort(byRank);
      if (exact.length) return exact[0];
      var base = list.filter(function (t) { return String(t.languageCode || '').toLowerCase().split('-')[0] === lang.split('-')[0]; }).sort(byRank);
      if (base.length) return base[0];
    }
    return list.slice().sort(byRank)[0];
  }
  // ASR tracks are rolling windows — each snippet repeats the tail of the previous one. Strip the overlap.
  function dedupeCaptionSnippets(list) {
    var out = [];
    (list || []).forEach(function (sn) {
      var text = String((sn && sn.text) || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      var prev = out.length ? out[out.length - 1] : null;
      if (prev) {
        if (text === prev.text) return;
        if (text.length > prev.text.length && text.indexOf(prev.text) === 0) { text = text.slice(prev.text.length).replace(/^\s+/, ''); if (!text) return; }   // json3 window repeated + extended
        else {
        var pw = prev.text.split(' '), cw = text.split(' '), maxK = Math.min(pw.length, cw.length) - 1, cut = 0;
        for (var k = maxK; k >= 3; k--) { if (cw.slice(0, k).join(' ') === pw.slice(-k).join(' ')) { cut = k; break; } }
        if (cut) text = cw.slice(cut).join(' ');
        if (!text) return;
        }
      }
      out.push({ start: sn.start || 0, dur: sn.dur || 0, text: text });
    });
    return out;
  }
  // parseJson3Captions(j): timedtext json3 ({events:[{tStartMs,dDurationMs,segs:[{utf8}]}]}) -> snippets. PURE.
  function parseJson3Captions(j) {
    var out = [];
    ((j && j.events) || []).forEach(function (ev) {
      if (!ev || !ev.segs) return;
      var text = ev.segs.map(function (sg) { return (sg && sg.utf8) || ''; }).join('').replace(/\s+/g, ' ').trim();
      if (text) out.push({ start: (ev.tStartMs || 0) / 1000, dur: (ev.dDurationMs || 0) / 1000, text: text });
    });
    return dedupeCaptionSnippets(out);
  }
  // parseSrv3Captions(xml): timedtext SRV3 XML -> snippets. PURE.
  function parseSrv3Captions(xml) {
    var out = [], re = /<text start="([\d.]+)"(?: dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g, m, s = String(xml || '');
    while ((m = re.exec(s))) {
      var text = decodeHtmlEntities(m[3]).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      if (text) out.push({ start: parseFloat(m[1]) || 0, dur: parseFloat(m[2] || 0) || 0, text: text });
    }
    return dedupeCaptionSnippets(out);
  }
  function gmPostJson(url, obj, ms) {
    return new Promise(function (resolve) {
      var done = settleOnce(resolve), to = setTimeout(function () { done(null); }, ms || 12000);
      try {
        GM_xmlhttpRequest({ method: 'POST', url: url, headers: { 'User-Agent': UA, 'Content-Type': 'application/json' }, anonymous: true, data: JSON.stringify(obj),
          onload: function (r) { clearTimeout(to); try { if (r.status < 200 || r.status >= 300) return done(null); done(JSON.parse(r.responseText)); } catch (e) { done(null); } },
          onerror: function () { clearTimeout(to); done(null); }, ontimeout: function () { clearTimeout(to); done(null); } });
      } catch (e) { clearTimeout(to); done(null); }
    });
  }
  function captionResult(id, track, tlang, capLangs, transLangs, snippets) {
    log('[wire:captions] ' + id + ' transcript ' + track.languageCode + (track.generated ? ' (auto)' : '') + (tlang ? ' -> ' + tlang : '') + ', ' + snippets.length + ' snippets');
    return { ok: true, videoId: id, language: track.name || track.languageCode, languageCode: tlang || track.languageCode, sourceLanguageCode: track.languageCode, isGenerated: !!track.generated, translatedTo: tlang || null, captionLangs: capLangs, translationLanguages: transLangs.map(function (t) { return t.languageCode; }), snippets: snippets };
  }
  // fetchYouTubeTranscript(ref, {lang, languages}) -> Promise<{ok, snippets:[{start,dur,text}], ...} | {ok:false, reason}>. Never rejects.
  function fetchYouTubeTranscript(ref, opts) {
    opts = opts || {};
    var id = youtubeIdFromUrl(String(ref || '')) || String(ref || '').trim();
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return Promise.resolve({ ok: false, reason: 'could not find a video id in that YouTube link' });
    var canon = 'https://www.youtube.com/watch?v=' + id;
    var langs = (opts.languages && opts.languages.length) ? opts.languages.map(String) : [String(opts.lang || 'en')];
    function noTracks(why) { log('[wire:captions] ' + id + ' unavailable (' + why + ')'); return { ok: false, reason: why }; }
    return almanacGet(canon, 12000).then(function (page) {
      var html = (page && page.ok) ? String(page.text || '') : '';
      if (!html) return noTracks('YouTube page did not answer');
      var parsed = parseCaptionTracks(html);
      var tracks = parsed.tracks, transLangs = parsed.translationLanguages;
      function afterTracks() {
        if (!tracks.length) return noTracks('no captions found for this video');
        var track = selectCaptionTrack(tracks, langs);
        if (!track) return noTracks('no captions found for this video');
        var wantLang = String(opts.lang || langs[0] || '').toLowerCase(), tlang = '';
        if (wantLang && String(track.languageCode || '').toLowerCase() !== wantLang && track.isTranslatable && transLangs.some(function (t) { return t.languageCode === wantLang; })) tlang = wantLang;   // yta translate(): &tlang=
        if (track.baseUrl.indexOf('&exp=xpe') >= 0) return noTracks('captions for this video need a PO token right now (YouTube blocked the caption request)');
        var capLangs = tracks.map(function (t) { return { code: t.languageCode, generated: !!t.generated }; });
        var base = track.baseUrl + (tlang ? '&tlang=' + encodeURIComponent(tlang) : '');
        var jsonUrl = base + (base.indexOf('fmt=') >= 0 ? '' : '&fmt=json3');   // YouTubeTLDR path: json3 events parse without an XML parser
        return almanacGet(jsonUrl, 12000).then(function (r) {
          var snippets = null;
          if (r && r.ok) { try { snippets = parseJson3Captions(JSON.parse(r.text)); } catch (e) { snippets = null; } }
          if (snippets && snippets.length) return captionResult(id, track, tlang, capLangs, transLangs, snippets);
          return almanacGet(base, 12000).then(function (r2) {
            var sn2 = (r2 && r2.ok) ? parseSrv3Captions(r2.text) : [];
            if (sn2.length) return captionResult(id, track, tlang, capLangs, transLangs, sn2);
            return noTracks('caption track did not answer (YouTube may have blocked it)');
          });
        });
      }
      if (tracks.length) return afterTracks();
      // Fallback when the watch page carries no inline tracks: Innertube player (ANDROID client), the youtube-transcript-api path.
      var km = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([A-Za-z0-9_-]+)"/);
      if (!km) return afterTracks();
      return gmPostJson('https://www.youtube.com/youtubei/v1/player?key=' + km[1], { context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38' } }, videoId: id }, 8000).then(function (j) {
        var pj = tracksFromPlayerJson(j);
        tracks = pj.tracks; transLangs = pj.translationLanguages;
        return afterTracks();
      }, function () { return afterTracks(); });
    }, function () { return { ok: false, reason: 'YouTube page did not answer' }; });
  }
  // linkServiceOf(url) -> 'youtube'|'wikipedia'|'fandom'|'perchance'|'web' (host route). PURE.
  function linkServiceOf(url) {
    var host = '';
    try { host = String(String(url).match(/^https?:\/\/([^\/:?#]+)/i)[1]).toLowerCase(); } catch (e) { return 'web'; }
    if (host === 'youtu.be' || host === 'youtube.com' || /\.youtube\.com$/.test(host) || /\.youtube-nocookie\.com$/.test(host)) return 'youtube';
    if (host === 'wikipedia.org' || /\.wikipedia\.org$/.test(host)) return 'wikipedia';
    if (/\.fandom\.com$/.test(host)) return 'fandom';
    if (host === 'perchance.org' || host === 'www.perchance.org') return 'perchance';
    return 'web';
  }
  function linkFields(base) {
    var f = { title: null, creator: null, author: null, description: null, extractText: null, durationSec: null, durationText: null, viewCount: null, uploadDate: null, publishedAt: null, tags: [], thumbnail: null, imageAlt: null, imageWidth: null, imageHeight: null, siteName: null, pageType: null, videoId: null };   // v173: +author/publishedAt/image size
    if (base) for (var k in f) if (Object.prototype.hasOwnProperty.call(base, k) && base[k] != null && base[k] !== '') f[k] = base[k];
    return f;
  }
  function linkOgScrape(u, service) {
    return almanacGet(u, 12000).then(function (r) {
      if (!r.ok) { log('[wire:lookup] ' + service + ' page fetch failed'); return { ok: false, reason: service + ' page did not answer' }; }
      var f = linkFields(parseOgMeta(String(r.text || '').slice(0, 400000)));
      if (!f.title && !f.description) { log('[wire:lookup] ' + service + ' no title/description meta'); return { ok: false, reason: 'no readable title/description on that page' }; }
      log('[wire:lookup] ' + service + ' ok "' + String(f.title || '').slice(0, 60) + '"');
      return { ok: true, service: service, url: u, fields: f };
    });
  }
  function linkLookup(url, opts) {
    opts = opts || {};
    var u = String(url == null ? '' : url).trim().slice(0, 600);
    if (!/^https?:\/\//i.test(u)) return Promise.resolve({ ok: false, reason: 'not a link (needs http/https)' });
    var service = String(opts.service || '').toLowerCase().trim();
    if (['youtube', 'wikipedia', 'fandom', 'perchance', 'web'].indexOf(service) < 0) service = linkServiceOf(u);
    try {
      if (service === 'youtube') {
        var id = youtubeIdFromUrl(u);
        if (!id) return Promise.resolve({ ok: false, reason: 'could not find a video id in that YouTube link' });
        var canon = 'https://www.youtube.com/watch?v=' + id;
        var oeUrl = 'https://www.youtube.com/oembed?url=' + encodeURIComponent(canon) + '&format=json';
        return Promise.all([
          almanacGet(oeUrl, 8000).then(function (r) { if (!r.ok) return null; try { return JSON.parse(r.text); } catch (e) { return null; } }),
          almanacGet(canon, 10000)   // v171: bounded under the engine's 20s lookup race (was 12s = the race itself)
        ]).then(function (parts) {
          var oe = parts[0], page = parts[1] || {};
          var f = linkFields(parseYouTubeMeta(page.ok ? page.text : '', oe));
          f.videoId = id;
          if (!f.title && !f.description) { log('[wire:lookup] youtube ' + id + ' no metadata (private/removed?)'); return { ok: false, reason: 'YouTube metadata unavailable (private, removed, or YouTube did not answer)' }; }
          log('[wire:lookup] youtube ok ' + id + ' "' + String(f.title || '').slice(0, 60) + '"');
          return { ok: true, service: 'youtube', url: canon, fields: f };
        }, function () { return { ok: false, reason: 'YouTube lookup failed' }; });
      }
      if (service === 'wikipedia') {
        var wm = u.match(/\/wiki\/([^?#]+)/);
        if (!wm) return Promise.resolve({ ok: false, reason: 'could not find the article title in that Wikipedia link' });
        var wtitle = decodeURIComponent(wm[1]).replace(/_/g, ' ');
        return almanacJson('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(wtitle.replace(/ /g, '_'))).then(function (d) {
          if (!d || (!d.extract && !d.title)) { log('[wire:lookup] wikipedia no summary for "' + wtitle.slice(0, 60) + '"'); return { ok: false, reason: 'no Wikipedia summary for that article' }; }
          var ext = cleanMetaText(d.extract, 6000);
          var f = linkFields({
            title: cleanMetaText(d.title, 300) || null,
            description: cleanMetaText(d.description, 600) || null,
            extractText: ext || null,
            thumbnail: (d.thumbnail && d.thumbnail.source) || null,
            siteName: 'Wikipedia', pageType: 'article'
          });
          log('[wire:lookup] wikipedia ok "' + String(f.title || '').slice(0, 60) + '"');
          return { ok: true, service: 'wikipedia', url: (d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page) || u, fields: f };
        });
      }
      if (service === 'fandom') {
        var hm = u.match(/^https?:\/\/([^\/]+)/i), fm = u.match(/\/wiki\/([^?#]+)/);
        if (!hm || !fm) return linkOgScrape(u, 'fandom');
        var ftitle = decodeURIComponent(fm[1]).replace(/_/g, ' ');
        var api = 'https://' + hm[1] + '/api.php?action=query&prop=extracts|info&explaintext=1&exintro=1&redirects=1&titles=' + encodeURIComponent(ftitle) + '&format=json&formatversion=2&origin=*';
        return almanacJson(api).then(function (j) {
          var pg = j && j.query && j.query.pages && j.query.pages[0];
          var ext = pg ? cleanMetaText(pg.extract, 6000) : '';
          if (!ext) return linkOgScrape(u, 'fandom');
          var f = linkFields({
            title: cleanMetaText(pg.title, 300) || null, extractText: ext,
            thumbnail: (pg.thumbnail && pg.thumbnail.source) || null,
            siteName: hm[1], pageType: 'wiki article', description: cleanMetaText(pg.description, 600) || null
          });
          log('[wire:lookup] fandom ok "' + String(f.title || '').slice(0, 60) + '"');
          return { ok: true, service: 'fandom', url: pg.canonicalurl || u, fields: f };
        }, function () { return linkOgScrape(u, 'fandom'); });
      }
      return linkOgScrape(u, service);   // perchance + generic web: OG/twitter meta only
    } catch (e) { return Promise.resolve({ ok: false, reason: 'lookup failed (' + String((e && e.message) || e).slice(0, 80) + ')' }); }
  }
  // fetchLinkImage(url) -> Promise<dataUrl string | null>. Fetches the thumbnail (or article
  // hero image) bytes via GM (anonymous, https only, 2MB cap, mime header-or-sniff) and returns
  // a base64 dataUrl for the panel's vision call. NEVER rejects, never returns non-image types.
  function fetchLinkImage(url) { return gmFetchImageDataUrl(url); }
  // v162: same byte fetch for a Discord CDN attachment image — exact host allowlist only
  // (cdn.discordapp.com / media.discordapp.net, no auth header), https only, fail-open null.
  var ATTACH_IMG_HOSTS = { 'cdn.discordapp.com': 1, 'media.discordapp.net': 1 };
  function fetchAttachmentImage(url) {
    var u = String(url == null ? '' : url).trim().slice(0, 600);
    var hm = u.match(/^https:\/\/([^\/:?#]+)/i);
    if (!hm || !ATTACH_IMG_HOSTS[hm[1].toLowerCase()]) { log('[wire:attach] image fetch rejected (host off the Discord CDN allowlist)'); return Promise.resolve(null); }
    return gmFetchImageDataUrl(u);
  }
  function gmFetchImageDataUrl(url) {
    var u = String(url == null ? '' : url).trim().slice(0, 600);
    if (!/^https:\/\//i.test(u)) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var idone = settleOnce(resolve);
      var ito = setTimeout(function () { idone(null); }, 10000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: u, anonymous: true, responseType: 'arraybuffer', headers: { 'User-Agent': UA },
          onload: function (r) {
            clearTimeout(ito);
            try {
              if (r.status < 200 || r.status >= 300 || !r.response) return idone(null);
              var bytes = new Uint8Array(r.response);
              if (!bytes.length || bytes.length > 2000000) { log('[wire:lookup] image rejected (' + bytes.length + ' bytes)'); return idone(null); }
              var mime = '';
              var hm = String(r.responseHeaders || '').match(/content-type:\s*([^\r\n]+)/i);
              if (hm) mime = hm[1].trim().toLowerCase().split(';')[0];
              if (!/^image\/(png|jpeg|webp)$/.test(mime)) {
                mime = (bytes[0] === 0x89 && bytes[1] === 0x50) ? 'image/png'
                  : (bytes.length > 11 && bytes[8] === 0x57 && bytes[9] === 0x45) ? 'image/webp' : 'image/jpeg';
              }
              var bin = '';
              for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
              log('[wire:lookup] image fetched ' + bytes.length + 'b ' + mime);
              idone('data:' + mime + ';base64,' + btoa(bin));
            } catch (e) { idone(null); }
          },
          onerror: function () { clearTimeout(ito); idone(null); },
          ontimeout: function () { clearTimeout(ito); idone(null); } });
      } catch (e) { clearTimeout(ito); idone(null); }
    });
  }
  try { globalThis.__chloeLinkParsers = { decodeHtmlEntities: decodeHtmlEntities, cleanMetaText: cleanMetaText, metaContent: metaContent, parseOgMeta: parseOgMeta, parseYouTubeMeta: parseYouTubeMeta, isoDurToSec: isoDurToSec, fmtDurSeconds: fmtDurSeconds, youtubeIdFromUrl: youtubeIdFromUrl, jsonStringField: jsonStringField, linkServiceOf: linkServiceOf, firstImgAlt: firstImgAlt, parseCaptionTracks: parseCaptionTracks, tracksFromPlayerJson: tracksFromPlayerJson, selectCaptionTrack: selectCaptionTrack, parseJson3Captions: parseJson3Captions, parseSrv3Captions: parseSrv3Captions, dedupeCaptionSnippets: dedupeCaptionSnippets }; } catch (e) {}
  // F2 feed validation (pure — shared by setNewsFeeds + import firewall).
  // Returns {ok, feeds} or {ok:false, reason}. Never throws.
  function validateNewsFeeds(raw, knownChannels) {
    if (!Array.isArray(raw)) return { ok: false, reason: 'feeds must be an array' };
    if (raw.length > 20) return { ok: false, reason: 'at most 20 feeds' };
    var chans = null;
    if (Array.isArray(knownChannels)) { chans = {}; knownChannels.forEach(function (c) { chans[String(c)] = true; }); }
    function words(arr, cap, what) {
      if (arr == null) return [];
      if (!Array.isArray(arr)) return null;
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        var w = String(arr[i] == null ? '' : arr[i]).trim().toLowerCase();
        if (!w) continue;
        if (w.length > 40) return null;
        out.push(w);
      }
      if (out.length > cap) return null;
      return out;
    }
    var clean = [], seen = {};
    for (var i = 0; i < raw.length; i++) {
      var f = raw[i];
      if (!f || typeof f !== 'object' || Array.isArray(f)) return { ok: false, reason: 'feed #' + i + ' must be an object' };
      var id = String(f.id || '').trim().toLowerCase();
      if (!/^[a-z0-9-]{1,32}$/.test(id)) return { ok: false, reason: 'feed #' + i + ': id must be [a-z0-9-] (max 32)' };
      if (seen[id]) return { ok: false, reason: 'duplicate feed id "' + id + '"' };
      seen[id] = true;
      var site = String(f.site || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\/[^\s\/:?#]+(\.[^\s\/:?#]+)+(\/\S*)?$/.test(site)) return { ok: false, reason: 'feed "' + id + '": site must be an https root URL or feed URL (e.g. https://kotaku.com or https://example.com/feed.xml)' };
      var ch = String(f.channelId || '').trim();
      if (ch && !/^\d{15,25}$/.test(ch)) return { ok: false, reason: 'feed "' + id + '": channelId must be a channel id (or empty: dormant, posts nowhere)' };
      if (ch && chans && !chans[ch]) return { ok: false, reason: 'feed "' + id + '": unknown channel ' + ch };
      var kind = (f.kind === 'podcast') ? 'podcast' : 'news';
      var iv = (f.intervalMs == null) ? ((kind === 'podcast') ? 43200000 : 3600000) : Number(f.intervalMs);
      if (!isFinite(iv)) return { ok: false, reason: 'feed "' + id + '": bad intervalMs' };
      iv = Math.max(600000, Math.min(86400000, Math.round(iv)));
      var mx = (f.maxItems == null) ? 5 : Number(f.maxItems);
      if (!isFinite(mx)) return { ok: false, reason: 'feed "' + id + '": bad maxItems' };
      mx = Math.max(1, Math.min(10, Math.round(mx)));
      var bw = words(f.banWords, 50); if (bw === null) return { ok: false, reason: 'feed "' + id + '": banWords must be ≤50 strings (≤40 chars)' };
      var ac = words(f.allowCats, 30); if (ac === null) return { ok: false, reason: 'feed "' + id + '": allowCats must be ≤30 strings (≤40 chars)' };
      var bc = words(f.blockCats, 30); if (bc === null) return { ok: false, reason: 'feed "' + id + '": blockCats must be ≤30 strings (≤40 chars)' };
      clean.push({ id: id, name: String(f.name || id).slice(0, 60), site: site, kind: kind, channelId: ch, intervalMs: iv, maxItems: mx, banWords: bw, allowCats: ac, blockCats: bc });
    }
    return { ok: true, feeds: clean };
  }
  // F2 news fetch: GM GET as text, fail-open {ok:false}. Host allowlist is
  // CONFIG-DERIVED ONLY (never user input): feed site hosts + hosts harvested
  // from <loc>/Sitemap lines of docs already fetched through this function
  // (chain-of-trust rooted at a configured feed). Session-local.
  var newsDiscoveredHosts = {};
  function newsSiteHosts() {
    var out = {};
    (cfgGet('newsFeeds', []) || []).forEach(function (f) {
      if (!f || !f.site) return;
      var m = String(f.site).match(/^https?:\/\/([^\/:?#]+)/i);
      if (m) out[m[1].toLowerCase()] = true;
    });
    return out;
  }
  function newsHostOk(host) {
    host = String(host || '').toLowerCase();
    return !!(newsSiteHosts()[host] || newsDiscoveredHosts[host]);
  }
  function newsHarvestHosts(text) {
    var re = /<loc\s*>([\s\S]*?)<\/loc\s*>/gi, m;
    var re2 = /^\s*Sitemap\s*:\s*(\S+)\s*$/gim, m2;
    var re3 = /<link[^>]*href\s*=\s*["']([^"']+)["']/gi, m3;   // Atom/RSS feed links
    var re4 = /<link\s*>([\s\S]*?)<\/link\s*>/gi, m4;           // bare RSS <link>url</link>
    function add(u) { var h = String(u || '').match(/^https?:\/\/([^\/:?#]+)/i); if (h) newsDiscoveredHosts[h[1].toLowerCase()] = true; }
    while ((m = re.exec(String(text || ''))) && Object.keys(newsDiscoveredHosts).length < 200) add(m[1]);
    while ((m2 = re2.exec(String(text || ''))) && Object.keys(newsDiscoveredHosts).length < 200) add(m2[1]);
    while ((m3 = re3.exec(String(text || ''))) && Object.keys(newsDiscoveredHosts).length < 200) add(m3[1]);
    while ((m4 = re4.exec(String(text || ''))) && Object.keys(newsDiscoveredHosts).length < 200) add(m4[1]);
  }
  function fetchText(url) {
    var u = String(url == null ? '' : url).trim().slice(0, 1000);
    var host = '';
    try { host = String(u.match(/^https?:\/\/([^\/:?#]+)/i)[1]).toLowerCase(); } catch (e) {}
    if (!/^https?:\/\//i.test(u)) return Promise.resolve({ ok: false, reason: 'http(s) only' });
    if (/\.(gz|zip|tgz|br)(\?|$)/i.test(u)) return Promise.resolve({ ok: false, reason: 'compressed sitemap skipped' });
    if (!newsHostOk(host)) { trace('news', 'fetch blocked (off-allowlist host): ' + host); return Promise.resolve({ ok: false, reason: 'host not allowed' }); }
    return new Promise(function (resolve) {
      var done = settleOnce(resolve);
      var fto = setTimeout(function () { trace('news', 'fetch timeout -> fail-open'); done({ ok: false, reason: 'timeout' }); }, 12000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: u, headers: { 'User-Agent': UA }, anonymous: true,
          onload: function (r) {
            clearTimeout(fto);
            try {
              if (r.status < 200 || r.status >= 300) { trace('news', 'HTTP ' + r.status + ' -> fail-open'); return done({ ok: false, reason: 'HTTP ' + r.status }); }
              var t = String(r.responseText || '');
              if (!t) { trace('news', 'empty -> fail-open'); return done({ ok: false, reason: 'empty' }); }
              trace('news', 'fetched "' + u.slice(0, 80) + '" -> ' + t.length + ' chars');
              newsHarvestHosts(t);
              done({ ok: true, value: t.slice(0, 500000) });
            } catch (e) { trace('news', 'read failed -> fail-open'); done({ ok: false, reason: 'read failed' }); }
          },
          onerror: function () { clearTimeout(fto); trace('news', 'network error -> fail-open'); done({ ok: false, reason: 'network error' }); },
          ontimeout: function () { clearTimeout(fto); trace('news', 'timeout -> fail-open'); done({ ok: false, reason: 'timeout' }); } });
      } catch (e) { clearTimeout(fto); trace('news', 'threw -> fail-open'); done({ ok: false, reason: String((e && e.message) || e) }); }
    });
  }
  // B2 PDF text extraction (zero-dependency, in-wiring: no pdf.js vendoring, no
  // text endpoint — private documents never leave the browser). Input accepts
  // Uint8Array | ArrayBuffer | latin-1 string (GM managers differ on
  // responseType support). Best-effort by design: WinAnsi/UTF-16BE literals,
  // FlateDecode via DecompressionStream (uncompressed streams still parse
  // when the API is absent), global ToUnicode bfchar/bfrange for the common
  // single-font subset-embedded case. Encrypted / image-only / non-PDF bytes
  // all fail OPEN with a PII-free reason (never content).
  function pdfExtractText(input) {
    function toBytes(x) {
      if (!x) return null;
      if (typeof x === 'string') { var bb = new Uint8Array(x.length); for (var i = 0; i < x.length; i++) bb[i] = x.charCodeAt(i) & 255; return bb; }
      if (typeof Uint8Array !== 'undefined' && x instanceof Uint8Array) return x;
      if (typeof ArrayBuffer !== 'undefined' && x instanceof ArrayBuffer) return new Uint8Array(x);
      if (x && typeof x.length === 'number' && x.buffer instanceof ArrayBuffer) { try { return new Uint8Array(x.buffer, x.byteOffset || 0, x.length); } catch (e) {} }
      return null;
    }
    var bytes = toBytes(input);
    if (!bytes || !bytes.length) return Promise.resolve({ ok: false, reason: 'empty file' });
    function latin(u8, s, e) { var o = ''; for (var i = s; i < e; i++) o += String.fromCharCode(u8[i]); return o; }
    if (latin(bytes, 0, Math.min(8, bytes.length)).indexOf('%PDF-') !== 0) return Promise.resolve({ ok: false, reason: 'not a pdf' });
    var src = latin(bytes, 0, bytes.length);
    if (/\/Encrypt[\s\[/]/.test(src)) return Promise.resolve({ ok: false, reason: 'encrypted pdf' });
    // Global ToUnicode harvest (bfchar + bfrange; single map, best-effort).
    var uniMap = {}, uniCount = 0;
    function hexVal(h) { try { return parseInt(h, 16); } catch (e) { return NaN; } }
    function dstToStr(dst) {
      var clean = String(dst || '').replace(/\s+/g, '').replace(/^<|>$/g, '');
      if (clean.length >= 4 && clean.slice(0, 4).toUpperCase() === 'FEFF') {
        var o = ''; for (var i = 4; i + 3 < clean.length + 1; i += 4) o += String.fromCharCode(hexVal(clean.slice(i, i + 4)));
        return o;
      }
      if (clean.length <= 4) return String.fromCharCode(hexVal(clean) || 0);
      var o2 = ''; for (var j = 0; j + 3 < clean.length + 1; j += 4) o2 += String.fromCharCode(hexVal(clean.slice(j, j + 4)));
      return o2;
    }
    var cm, cr;
    var bfRe = /beginbfchar([\s\S]*?)endbfchar/g;
    while ((cm = bfRe.exec(src))) {
      var lr = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F\s]+)>/g, lm;
      while ((lm = lr.exec(cm[1]))) { var sc = hexVal(lm[1]); if (!isNaN(sc)) { uniMap[sc] = dstToStr(lm[2]); uniCount++; } }
    }
    var brRe = /beginbfrange([\s\S]*?)endbfrange/g;
    while ((cr = brRe.exec(src))) {
      var rr = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F\s]+)>|\[([^\]]*)\])/g, rm;
      while ((rm = rr.exec(cr[1]))) {
        var lo = hexVal(rm[1]), hi = hexVal(rm[2]);
        if (isNaN(lo) || isNaN(hi) || hi - lo > 5000) continue;
        if (rm[4]) {
          var base = (function (d) { var c = String(d).replace(/\s+/g, '').replace(/^<|>$/g, ''); return c.length > 4 ? NaN : hexVal(c); })(rm[4]);
          if (isNaN(base)) continue;
          for (var c = lo; c <= hi; c++) { uniMap[c] = String.fromCharCode(base + (c - lo)); uniCount++; }
        } else if (rm[5]) {
          var arr = [], ar = /<([0-9a-fA-F\s]+)>/g, am;
          while ((am = ar.exec(rm[5]))) arr.push(dstToStr(am[1]));
          for (var k = 0; k < arr.length && lo + k <= hi; k++) { uniMap[lo + k] = arr[k]; uniCount++; }
        }
      }
    }
    // Stream harvest: exact /Length slice when sane, else endstream search.
    var jobs = [], sre = /stream\r?\n/g, sm;
    while ((sm = sre.exec(src))) {
      var st = sm.index + sm[0].length;
      var dict = src.slice(Math.max(0, sm.index - 800), sm.index);
      var flate = /\/FlateDecode/.test(dict);
      var end = -1, lm2 = /\/Length\s+(\d+)/.exec(dict);
      if (lm2) { var ln = parseInt(lm2[1], 10); if (ln > 0 && ln < 10000000 && st + ln <= bytes.length) end = st + ln; }
      if (end < 0) { end = src.indexOf('endstream', st); if (end < 0) break; }
      jobs.push({ flate: flate, raw: bytes.subarray(st, Math.min(end, bytes.length)) });
      sre.lastIndex = end + 9;   // step past the endstream marker itself ('endstream' contains 'stream')
    }
    function inflate(u8) {
      if (typeof DecompressionStream === 'undefined') return Promise.resolve(null);
      try {
        var ds = new DecompressionStream('deflate');
        var wr = ds.writable.getWriter();
        var rd = ds.readable.getReader();
        var chunks = [];
        function pump() { return rd.read().then(function (r) { if (r.done) return chunks; chunks.push(r.value); return pump(); }); }
        var draining = pump();   // drain FIRST: close() can't resolve until the readable side is consumed
        return Promise.resolve(wr.write(u8)).then(function () { return wr.close(); }).then(function () { return draining; }).then(function (ch) {
          var n = 0, i; for (i = 0; i < ch.length; i++) n += ch[i].length;
          var out = new Uint8Array(n), p = 0;
          for (i = 0; i < ch.length; i++) { out.set(ch[i], p); p += ch[i].length; }
          return out;
        }, function () { return null; });
      } catch (e) { return Promise.resolve(null); }
    }
    function unescapeLit(s) {
      return s.replace(/\\(\\|\(|\)|n|r|t|b|f|\r\n|\r|\n|[0-7]{1,3})/g, function (m, g) {
        if (g === 'n') return '\n'; if (g === 'r') return '\r'; if (g === 't') return '\t';
        if (g === 'b') return '\b'; if (g === 'f') return '\f';
        if (g === '\\' || g === '(' || g === ')') return g;
        if (/^[0-7]/.test(g)) return String.fromCharCode(parseInt(g, 8) & 255);
        return '';
      });
    }
    function litToText(inner) {
      var t = unescapeLit(inner);
      if (t.length >= 2 && t.charCodeAt(0) === 254 && t.charCodeAt(1) === 255) {
        var o = ''; for (var i = 2; i + 1 < t.length; i += 2) o += String.fromCharCode((t.charCodeAt(i) << 8) | t.charCodeAt(i + 1));
        return o;
      }
      return t;
    }
    function hexToText(hex) {
      var clean = String(hex || '').replace(/\s+/g, '');
      if (!clean.length) return '';
      if (clean.length >= 4 && clean.slice(0, 4).toUpperCase() === 'FEFF') {
        var o = ''; for (var i = 4; i + 3 < clean.length + 1; i += 4) { var v = hexVal(clean.slice(i, i + 4)); if (!isNaN(v)) o += String.fromCharCode(v); }
        return o;
      }
      if (uniCount) {
        var o2 = '', p = 0;
        while (p < clean.length) {
          var two = (p + 3 < clean.length + 1) ? hexVal(clean.slice(p, p + 4)) : NaN;
          if (!isNaN(two) && Object.prototype.hasOwnProperty.call(uniMap, two)) { o2 += uniMap[two]; p += 4; continue; }
          var one = (p + 1 < clean.length + 1) ? hexVal(clean.slice(p, p + 2)) : NaN;
          if (!isNaN(one) && Object.prototype.hasOwnProperty.call(uniMap, one)) { o2 += uniMap[one]; p += 2; continue; }
          o2 += String.fromCharCode(isNaN(one) ? 0 : one); p += 2;
        }
        return o2;
      }
      var o3 = ''; for (var j = 0; j + 1 < clean.length + 1; j += 2) { var b = hexVal(clean.slice(j, j + 2)); o3 += String.fromCharCode(isNaN(b) ? 0 : b); }
      return o3;
    }
    function contentText(content) {
      var parts = [], bm, btRe = /BT([\s\S]*?)ET/g;
      var scope = [];
      while ((bm = btRe.exec(content))) scope.push(bm[1]);
      if (!scope.length && /Tj|TJ|'|"/.test(content)) scope = [content];
      scope.forEach(function (blk) {
        var tj = /(\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]+>)\s*(Tj|'|")/g, tm;
        while ((tm = tj.exec(blk))) {
          var tok = tm[1];
          parts.push(tok.charAt(0) === '(' ? litToText(tok.slice(1, -1)) : hexToText(tok.slice(1, -1)));
        }
        var ta = /\[((?:\([^()\\]*(?:\\.[^()\\]*)*\)|<[0-9a-fA-F\s]+>|-?\d+(?:\.\d+)?|\s)*)\]TJ/g, am2;
        while ((am2 = ta.exec(blk))) {
          var inner = am2[1], im = /(\([^()\\]*(?:\\.[^()\\]*)*\)|<[0-9a-fA-F\s]+>)/g, im2;
          while ((im2 = im.exec(inner))) {
            var t2 = im2[1];
            parts.push(t2.charAt(0) === '(' ? litToText(t2.slice(1, -1)) : hexToText(t2.slice(1, -1)));
          }
        }
      });
      return parts.join('');
    }
    var chain = Promise.resolve(), texts = [];
    jobs.forEach(function (j) {
      chain = chain.then(function () {
        if (!j.flate) { var t = contentText(latin(j.raw, 0, j.raw.length)); if (t) texts.push(t); return; }
        return inflate(j.raw).then(function (dec) {
          if (!dec) return;
          var t2 = contentText(latin(dec, 0, dec.length));
          if (t2) texts.push(t2);
        });
      });
    });
    return chain.then(function () {
      var joined = texts.join('\n').replace(/[ \t\x0b\f\r]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
      if (!joined) return { ok: false, reason: 'no text in pdf' };
      return { ok: true, value: joined };
    });
  }
  // B2 PDF fetch: same allowlist + no-auth + fail-open contract as the text
  // path, but arraybuffer (latin-1 fallback) + 15s + 3MB raw cap, then
  // pdfExtractText. PII-free logs: filename + chars/reason, never content.
  function fetchAttachmentPdf(job) {
    var u = String((job && job.url) == null ? '' : job.url).trim().slice(0, 500);
    var name = String((job && job.filename) == null ? 'attachment.pdf' : job.filename).slice(0, 80);
    var host = '';
    try { host = String(u.match(/^https:\/\/([^\/:?#]+)/i)[1]).toLowerCase(); } catch (e) {}
    if (!/^https:\/\//i.test(u) || !ATTACH_HOSTS[host]) return Promise.resolve({ ok: false, reason: 'attachment host not allowed' });
    return new Promise(function (resolve) {
      var adone = settleOnce(resolve);
      var ato = setTimeout(function () { log('[wire:attach] timeout "' + name + '" -> fail-open'); adone({ ok: false, reason: 'timeout' }); }, 15000);
      function byteLen(x) {
        if (!x) return 0;
        if (typeof x === 'string') return x.length;
        if (typeof ArrayBuffer !== 'undefined' && x instanceof ArrayBuffer) return x.byteLength;
        if (typeof x.length === 'number') return x.length;
        return 0;
      }
      try {
        GM_xmlhttpRequest({ method: 'GET', url: u, anonymous: true, responseType: 'arraybuffer',
          onload: function (r) {
            clearTimeout(ato);
            try {
              if (r.status < 200 || r.status >= 300) { log('[wire:attach] HTTP ' + r.status + ' "' + name + '" -> fail-open'); return adone({ ok: false, reason: 'HTTP ' + r.status }); }
              var body = (r && ('response' in r) && r.response) ? r.response : r.responseText;
              if (!body || !byteLen(body)) { log('[wire:attach] empty "' + name + '" -> fail-open'); return adone({ ok: false, reason: 'empty file' }); }
              if (byteLen(body) > 3000000) { log('[wire:attach] "' + name + '" (' + byteLen(body) + ' bytes > 3MB raw cap) -> fail-open'); return adone({ ok: false, reason: 'pdf too large' }); }
              pdfExtractText(body).then(function (t) {
                if (t && t.ok && t.value) {
                  var txt = String(t.value).slice(0, 6000);
                  log('[wire:attach] ok "' + name + '" (pdf) -> ' + txt.length + ' chars');
                  adone({ ok: true, value: txt });
                } else { log('[wire:attach] unreadable pdf "' + name + '" (' + ((t && t.reason) || 'no text') + ') -> fail-open'); adone({ ok: false, reason: (t && t.reason) || 'no text' }); }
              }, function () { log('[wire:attach] pdf parse threw "' + name + '" -> fail-open'); adone({ ok: false, reason: 'parse failed' }); });
            } catch (e) { log('[wire:attach] read failed "' + name + '" -> fail-open'); adone({ ok: false, reason: 'read failed' }); }
          },
          onerror: function () { clearTimeout(ato); log('[wire:attach] network error "' + name + '" -> fail-open'); adone({ ok: false, reason: 'network error' }); },
          ontimeout: function () { clearTimeout(ato); log('[wire:attach] timeout "' + name + '" -> fail-open'); adone({ ok: false, reason: 'timeout' }); } });
      } catch (e) { clearTimeout(ato); adone({ ok: false, reason: String((e && e.message) || e) }); }
    });
  }
  // B1 text-attachment ingestion + B2 PDF routing. Host allowlist is EXACT
  // (forged attachment URLs are the red-team vector); NEVER sends the bot
  // Authorization header (CDN URLs are public); fail-open {ok:false}.
  // PII-free logs: filename + chars/reason, never content.
  var ATTACH_HOSTS = { 'cdn.discordapp.com': 1, 'media.discordapp.net': 1 };
  function fetchAttachmentText(job) {
    var u = String((job && job.url) == null ? '' : job.url).trim().slice(0, 500);
    var name = String((job && job.filename) == null ? 'attachment.txt' : job.filename).slice(0, 80);
    var host = '';
    try { host = String(u.match(/^https:\/\/([^\/:?#]+)/i)[1]).toLowerCase(); } catch (e) {}
    if (!/^https:\/\//i.test(u) || !ATTACH_HOSTS[host]) return Promise.resolve({ ok: false, reason: 'attachment host not allowed' });
    var fn = String((job && job.filename) == null ? '' : job.filename).toLowerCase();
    var ct = String((job && (job.content_type || job.contentType)) == null ? '' : (job.content_type || job.contentType)).toLowerCase().split(';')[0].trim();
    if ((job && job.pdf) || /\.pdf$/.test(fn) || ct === 'application/pdf') return fetchAttachmentPdf(job);   // B2: binary body needs the pdf path, not responseText
    return new Promise(function (resolve) {
      var adone = settleOnce(resolve);
      var ato = setTimeout(function () { log('[wire:attach] timeout "' + name + '" -> fail-open'); adone({ ok: false, reason: 'timeout' }); }, 10000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: u, anonymous: true,
          onload: function (r) {
            clearTimeout(ato);
            try {
              if (r.status < 200 || r.status >= 300) { log('[wire:attach] HTTP ' + r.status + ' "' + name + '" -> fail-open'); return adone({ ok: false, reason: 'HTTP ' + r.status }); }
              var t = String(r.responseText || '');
              if (!t) { log('[wire:attach] empty "' + name + '" -> fail-open'); return adone({ ok: false, reason: 'empty file' }); }
              t = t.slice(0, 6000);
              log('[wire:attach] ok "' + name + '" -> ' + t.length + ' chars');
              adone({ ok: true, value: t });
            } catch (e) { log('[wire:attach] read failed "' + name + '" -> fail-open'); adone({ ok: false, reason: 'read failed' }); }
          },
          onerror: function () { clearTimeout(ato); log('[wire:attach] network error "' + name + '" -> fail-open'); adone({ ok: false, reason: 'network error' }); },
          ontimeout: function () { clearTimeout(ato); log('[wire:attach] timeout "' + name + '" -> fail-open'); adone({ ok: false, reason: 'timeout' }); } });
      } catch (e) { clearTimeout(ato); adone({ ok: false, reason: String((e && e.message) || e) }); }
    });
  }
  // Translate inbound messages from a non-English-preference author into English for the engine. Only
  // touches messages whose author has a set lang != 'en'; everyone else passes through untouched and
  // free. Failure (per translate()) leaves the original text. Replaces content in place.
  function translateInbound(channelId, msgs) {
    if (!cfgGet('translate', true) || !Array.isArray(msgs) || !msgs.length) return Promise.resolve(msgs);
    var eng = engineFor(channelId);
    if (!eng || typeof eng.getUserLang !== 'function') return Promise.resolve(msgs);
    var chDef = cfgGet('channelLang:' + channelId, null);   // v0.90.21: read once per batch, not per message
    var langCache = {};
    function langOf(uid) { if (uid in langCache) return Promise.resolve(langCache[uid]); return Promise.resolve(eng.getUserLang(uid)).then(function (l) { langCache[uid] = l || chDef || null; return langCache[uid]; }); }
    var chain = Promise.resolve();
    msgs.forEach(function (m) {
      if (!m || !m.author || !m.content) return;
      chain = chain.then(function () {
        return langOf(m.author.id).then(function (lang) {
          if (!lang || lang === 'en') return;
          return translate(m.content, 'en', lang).then(function (res) { if (res && res.text) m.content = res.text; });
        });
      });
    });
    return chain.then(function () { return msgs; });
  }

  // v186: plain-language DM-open failures. Discord's raw answers (50033
  // Invalid Recipient(s) etc.) name no cause; the preflight in openDM catches
  // bot/self/not-found definitively, and this maps whatever still fails.
  // Pure (message in -> reason out) so probes can pin every mapping.
  function dmOpenErrReason(msg, uid) {
    msg = String((msg && msg.message) || msg || '');
    if (/bot account|no Discord user with ID|Chloe herself/.test(msg)) return msg;   // preflight verdicts pass through untouched
    if (/50033/.test(msg)) return 'Discord refused that recipient (Invalid Recipient(s)): the ID may not exist, may be a bot account, or Chloe may share no server with them — re-copy the USER id (right-click the person → Copy User ID; a channel/server ID will not work) and confirm Chloe is in a server with them';
    if (/50007|50013/.test(msg)) return 'Discord refused: that user cannot receive messages from Chloe (their DMs are closed to server members, or they blocked the bot) — ask them to allow DMs from server members, then retry';
    if (/HTTP 403/.test(msg)) return 'Discord forbade it (403): Chloe lacks access — check the bot token/validate, and that the recipient has not blocked the bot';
    return msg || 'open DM failed (unknown error)';
  }
  try { globalThis.__chloeDm = { dmOpenErrReason: dmOpenErrReason, engineOpenDM: engineOpenDM, startDmEngine: startDmEngine, gatewayMessageCreate: gatewayMessageCreate }; } catch (e) {}   // v189: + enrollment seams (probes)
  var transport = {
    getMe: function () { return requestJSON('GET', '/users/@me'); },
    getMessagesAfter: function (channelId, afterId, limit) {
      postStage(channelId, 'read', 'requesting');
      return requestJSON('GET', '/channels/' + channelId + '/messages?limit=' + (limit || 50) + (afterId ? '&after=' + afterId : ''))
        .then(function (msgs) {
          postStage(channelId, 'read', 'processing', null, Array.isArray(msgs) ? msgs.length : 0);
          return translateInbound(channelId, msgs);
        }, function (err) { postStage(channelId, 'read', 'failed', err && err.status); throw err; });
    },
    getRecentMessages: function (channelId, limit) {
      return requestJSON('GET', '/channels/' + channelId + '/messages?limit=' + (limit || 30));   // newest window, no cursor — catches reactions added after a message scrolled past
    },
    sendMessage: function (channelId, text, opts) {
      var gated = gatedBody(text);   // v187: never post an empty content (Discord 50035) — refuse plainly instead
      if (!gated) return Promise.reject(new Error('empty message after output gates — nothing sent (the text was only gated content: links/emoji/channel-links)'));
      var body = { content: gated, allowed_mentions: allowedMentions() };
      var hadRef = false;
      if (opts && opts.replyTo) {
        // Native reply threading: visually attaches its answer to the message it answers.
        // fail_if_not_exists:false -> if the target was deleted, the send still goes through plain.
        // v188: but a SYSTEM-message target is refused outright (50035) — retry plain below.
        body.message_reference = { message_id: String(opts.replyTo), fail_if_not_exists: false };
        body.allowed_mentions = Object.assign({}, body.allowed_mentions, { replied_user: false });   // never ping via the reply itself
        hadRef = true;
      }
      function attempt(b) {
        return requestJSON('POST', '/channels/' + channelId + '/messages', { json: true, body: b }).then(function (res) {
          postStage(channelId, 'post', 'accepted'); return res;
        }, function (err) { postStage(channelId, 'post', 'failed', err && err.status); throw err; });
      }
      postStage(channelId, 'post', 'requesting');
      return attempt(body).then(null, function (err) {
        if (!hadRef || !isSystemReplyRefusal(err)) throw err;   // v188: only the system-target refusal retries — everything else surfaces as before
        var plain = { content: body.content, allowed_mentions: Object.assign({}, body.allowed_mentions) };
        delete plain.allowed_mentions.replied_user;   // no reference → no replied_user key either
        postStage(channelId, 'post', 'requesting');
        return attempt(plain);
      });
    },
    getMessage: function (channelId, messageId) {
      return requestJSON('GET', '/channels/' + channelId + '/messages/' + messageId, {});
    },
    sendEmbed: function (channelId, embed) {
      // v0.58 gate parity: embed text gets the same scrub as plain content. Pings already can't
      // fire (allowed_mentions rides every send), but the link/channel-link/emoji gates only ran
      // on .content — an AI-written URL inside an embed description walked straight past them.
      var g = Object.assign({}, embed);
      if (g.title) g.title = gateContent(String(g.title)).slice(0, 256);
      if (g.description) g.description = gateContent(String(g.description)).slice(0, 4000);
      if (Array.isArray(g.fields)) g.fields = g.fields.map(function (f) { return Object.assign({}, f, { name: gateContent(String(f.name || '')).slice(0, 256), value: gateContent(String(f.value || '')).slice(0, 1024) }); });
      if (!g.title && !g.description && !(g.fields && g.fields.some(function (f) { return f.name || f.value; }))) return Promise.reject(new Error('empty embed after output gates — nothing sent'));   // v187
      return requestJSON('POST', '/channels/' + channelId + '/messages', { json: true, body: { embeds: [g], allowed_mentions: allowedMentions() } });
    },
    addReaction: function (channelId, messageId, emoji) {
      return requestJSON('PUT', '/channels/' + channelId + '/messages/' + messageId + '/reactions/' + encodeURIComponent(emoji) + '/@me', {});
    },
    removeReaction: function (channelId, messageId, emoji) {
      return requestJSON('DELETE', '/channels/' + channelId + '/messages/' + messageId + '/reactions/' + encodeURIComponent(emoji) + '/@me', {});
    },
    editMessage: function (channelId, messageId, text) {
      var gatedE = gatedBody(text);   // v187: same empty-content guard as sendMessage
      if (!gatedE) return Promise.reject(new Error('empty message after output gates — nothing sent (the text was only gated content: links/emoji/channel-links)'));
      return requestJSON('PATCH', '/channels/' + channelId + '/messages/' + messageId, { json: true, body: { content: gatedE, allowed_mentions: allowedMentions() } });
    },
    editEmbed: function (channelId, messageId, embed) {   // thoughts-card rotation: same gates as sendEmbed
      var g = Object.assign({}, embed);
      if (g.title) g.title = gateContent(String(g.title)).slice(0, 256);
      if (g.description) g.description = gateContent(String(g.description)).slice(0, 4000);
      if (Array.isArray(g.fields)) g.fields = g.fields.map(function (f) { return Object.assign({}, f, { name: gateContent(String(f.name || '')).slice(0, 256), value: gateContent(String(f.value || '')).slice(0, 1024) }); });
      if (!g.title && !g.description && !(g.fields && g.fields.some(function (f) { return f.name || f.value; }))) return Promise.reject(new Error('empty embed after output gates — nothing sent'));   // v187
      return requestJSON('PATCH', '/channels/' + channelId + '/messages/' + messageId, { json: true, body: { embeds: [g], allowed_mentions: allowedMentions() } });
    },
    deleteMessage: function (channelId, messageId) {   // thoughts-card rotation fallback (204 on success)
      return requestJSON('DELETE', '/channels/' + channelId + '/messages/' + messageId, {});
    },
    pinMessage: function (channelId, messageId) {
      return requestJSON('PUT', '/channels/' + channelId + '/pins/' + messageId, {});   // needs Manage Messages; 204 on success
    },
    startTyping: function (channelId) { return requestJSON('POST', '/channels/' + channelId + '/typing', { json: true, body: {} }); },
    getChannel: function (channelId) { return requestJSON('GET', '/channels/' + channelId, {}); },
    getGuildMemberCount: function (guildId) {
      return requestJSON('GET', '/guilds/' + guildId + '?with_counts=true').then(function (g) {
        return (g && (g.approximate_member_count || g.member_count)) || 0;
      });
    },
    getReactions: function (channelId, messageId, emoji) { return requestJSON('GET', '/channels/' + channelId + '/messages/' + messageId + '/reactions/' + encodeURIComponent(emoji) + '?limit=100', {}); },   // v190: was limit=10 — author/mod reactors past the first page were invisible to summon/proc/anchor checks
    getMember: function (guildId, userId) { return requestJSON('GET', '/guilds/' + guildId + '/members/' + userId, {}); },
    // P9: guild audit-log read-back (needs VIEW_AUDIT_LOG; 403 otherwise — the sweep treats that as deny-and-remember).
    getAuditLog: function (guildId, actionType, limit) {
      return requestJSON('GET', '/guilds/' + guildId + '/audit-logs?action_type=' + Number(actionType) + '&limit=' + Math.max(1, Math.min(20, Number(limit) || 10)), {});
    },
    // R5 native QUERY verbs (rotate-45): Discord REST-only subset, exact hosts,
    // bot-token auth like every other transport here, 15s timeout, fail-open
    // {ok:false} at the engine boundary (the engine turns rejections into
    // honest acks — red-room fix precedent: never reject runSkill).
    pollPost: function (channelId, draft) {
      var body = { question: { text: draft.question }, answers: draft.options.map(function (o) { return { poll_media: { text: o } }; }), duration: draft.duration, allow_multiselect: false, layout_type: 1 };
      return requestJSON('POST', '/channels/' + channelId + '/messages', { json: true, body: { poll: body }, timeoutMs: 15000 });
    },
    pollExpire: function (channelId, messageId) {
      return requestJSON('POST', '/channels/' + channelId + '/polls/' + messageId + '/expire', { json: true, body: {}, timeoutMs: 15000 });
    },
    threadOpen: function (channelId, opts) {
      var body = { name: opts.name, auto_archive_duration: 1440, type: 11 };
      if (opts.slowmode) body.rate_limit_per_user = opts.slowmode;
      return requestJSON('POST', '/channels/' + channelId + '/threads', { json: true, body: body, timeoutMs: 15000 });
    },
    threadArchive: function (channelId, archived) {
      return requestJSON('PATCH', '/channels/' + channelId, { json: true, body: { archived: !!archived }, timeoutMs: 15000 });
    },
    guildEvents: function (guildId, limit) {
      return requestJSON('GET', '/guilds/' + guildId + '/scheduled-events?with_user_count=true', { timeoutMs: 15000 }).then(function (list) {
        return Array.isArray(list) ? list.slice(0, Math.max(1, Math.min(10, limit || 5))) : [];
      });
    },
    guildEmotes: function (guildId) {
      return requestJSON('GET', '/guilds/' + guildId + '/emojis', { timeoutMs: 15000 }).then(function (em) {
        return requestJSON('GET', '/guilds/' + guildId + '/stickers', { timeoutMs: 15000 }).then(function (st) {
          return { emojis: Array.isArray(em) ? em : [], stickers: Array.isArray(st) ? st : [] };
        }, function () { return { emojis: Array.isArray(em) ? em : [], stickers: [] }; });
      });
    },
    getMessagesBefore: function (channelId, beforeId, limit) {
      return requestJSON('GET', '/channels/' + channelId + '/messages?limit=' + (limit || 100) + (beforeId ? '&before=' + beforeId : ''));
    },
    banUser: function (guildId, userId, reason) {
      var h = reason ? { 'X-Audit-Log-Reason': encodeURIComponent(String(reason)).slice(0, 480) } : {};
      return requestJSON('PUT', '/guilds/' + guildId + '/bans/' + userId, { json: true, body: {}, headers: h });
    },
    // post an image as a native file attachment (multipart). content-type/boundary are set by
    // the request layer from the FormData, so we must NOT set Content-Type ourselves.
    sendImage: function (channelId, dataUrl, caption) {
      var blob = dataUrlToBlob(dataUrl);
      var ext = blob.type.indexOf('png') >= 0 ? 'png' : 'jpg';
      var fd = new FormData();
      fd.append('payload_json', JSON.stringify({ content: gateContent(caption).slice(0, 1900), allowed_mentions: allowedMentions() }));
      fd.append('files[0]', blob, 'chloe.' + ext);
      return requestJSON('POST', '/channels/' + channelId + '/messages', { formData: fd });
    },
    // v174: post an arbitrary file as a native attachment (multipart). file = {filename, bytes
    // (Uint8Array/ArrayBuffer) or text content via bytes-as-string, contentType, caption}.
    // Background-task reports arrive as stored zips renamed .zip.txt (Discord carries the
    // bytes as a text file; the reader renames to .zip to unpack). Same request layer as
    // sendImage — boundary headers are set there, never here.
    sendFile: function (channelId, file) {
      var f = file || {};
      var name = String(f.filename || 'chloe-file.txt').slice(0, 100);
      var data = f.bytes;
      var blob = (data instanceof Uint8Array || data instanceof ArrayBuffer)
        ? new Blob([data], { type: f.contentType || 'application/octet-stream' })
        : new Blob([String(data == null ? '' : data)], { type: f.contentType || 'text/plain' });
      var fd = new FormData();
      fd.append('payload_json', JSON.stringify({ content: gateContent(f.caption || '').slice(0, 1900), allowed_mentions: allowedMentions() }));
      fd.append('files[0]', blob, name);
      return requestJSON('POST', '/channels/' + channelId + '/messages', { formData: fd });
    },
    openDM: function (userId) {
      var uid = String(userId || '').trim();
      var create = function () { return requestJSON('POST', '/users/@me/channels', { json: true, body: { recipient_id: uid } }); };
      // v186 preflight: name the recipient problem BEFORE the opaque 50033.
      // Definite verdicts (not found / bot / self) throw plain reasons; any
      // other preflight failure (network, 401…) falls through to the POST.
      return requestJSON('GET', '/users/' + uid).then(function (u) {
        if (u && String(u.id) === String(cfgGet('botUserId', '') || '')) throw new Error('that ID is Chloe herself (@' + (u.username || uid) + ') — she cannot DM herself');
        if (u && u.bot) throw new Error('that ID is a bot account (@' + (u.username || uid) + ') — Discord will not let Chloe open a DM with another bot; talk to it in a server channel instead (if it ever DMs Chloe first, that session appears automatically)');
        return create();
      }, function (e) {
        if (e && (e.status === 404 || /10013/.test(String(e.message || '')))) throw new Error('no Discord user with ID ' + uid + ' — check you copied the USER id (right-click the person → Copy User ID), not a channel or server ID');
        return create();
      }).then(function (ch) { return ch && ch.id; })
        .catch(function (e) { throw new Error(dmOpenErrReason(e)); });
    }
  };
  // #3: outbound send cap. The engine already spaces text sends, but greet/reply/image/beat lanes and
  // multi-ack batches can still bunch up; this serializes ALL outbound posts through one queue with a
  // minimum gap, a hard floor that keeps bursts under Discord's per-channel rate (429s stay the backstop).
  var SEND_MIN_GAP = cfgGet('sendMinGapMs', 1100), sendQueue = Promise.resolve(), lastSendAt = 0;
  function paced(fn) {
    return function () {
      var args = arguments;
      var run = function () {
        var wait = Math.max(0, SEND_MIN_GAP - (Date.now() - lastSendAt));
        return new Promise(function (res) { setTimeout(res, wait); }).then(function () { lastSendAt = Date.now(); return fn.apply(transport, args); });
      };
      var ret = sendQueue.then(run, run);   // run regardless of the previous send's outcome
      sendQueue = ret.catch(function (e) { noteSwallowed('paced-send', e); }); // keep the chain alive for the next caller (ret itself still rejects to the caller)
      return ret;
    };
  }
  ['sendMessage', 'sendEmbed', 'sendImage', 'sendFile'].forEach(function (k) { var orig = transport[k]; transport[k] = paced(orig); });   // v174: +sendFile (paced like every post)
  try { if (globalThis.__chloeSend) globalThis.__chloeSend.sendMessage = transport.sendMessage; } catch (e) {}   // v188: test seam (paced transport)

  // ---- v175 per-user doc store: IndexedDB in this browser (Dexie-style schema) -------------
  // DB `chloe-docs` v2 (v176 adds the docs.messageId index for provenance excision; v1 DBs upgrade in place): store `docs` (keyPath id; indexes userId/kind/updatedAt/messageId) + store
  // `tokens` (keyPath id = token + '\0' + docId; indexes token/docId/userId) — the inverted
  // index behind engine doc_recall. Served to the engine as cfg.docStore with the contract
  // {put,get,listByUser,search,del,deleteUser,countAll}; EVERY op rejects when IndexedDB is
  // unavailable so the engine falls back to its own per-user store bucket (never silent-empty).
  // Docs are keyed by Discord user id: one person's docs are only ever listed/searched for that
  // person (the engine re-checks userId on every hit regardless). Nothing here leaves the
  // browser except snippets the model pulls into a reply via the Perchance AI lane.
  var _docDbP = null;
  function docDbOpen() {
    if (_docDbP) return _docDbP;
    _docDbP = new Promise(function (resolve) {
      try {
        var idb = (typeof indexedDB !== 'undefined' && indexedDB) || null;
        if (!idb) { resolve(null); return; }
        var req = idb.open('chloe-docs', 2);
        req.onupgradeneeded = function (ev) {
          var db = req.result;
          if (!db.objectStoreNames.contains('docs')) {
            var ds = db.createObjectStore('docs', { keyPath: 'id' });
            ds.createIndex('userId', 'userId', { unique: false });
            ds.createIndex('kind', 'kind', { unique: false });
            ds.createIndex('updatedAt', 'updatedAt', { unique: false });
            ds.createIndex('messageId', 'messageId', { unique: false });   // v176
          } else {
            // v1 -> v2: add the messageId index to the existing store (upgrade tx is live here)
            try {
              var exDs = ev.target.transaction.objectStore('docs');
              if (!exDs.indexNames.contains('messageId')) exDs.createIndex('messageId', 'messageId', { unique: false });
            } catch (eIx) {}
          }
          if (!db.objectStoreNames.contains('tokens')) {
            var ts = db.createObjectStore('tokens', { keyPath: 'id' });
            ts.createIndex('token', 'token', { unique: false });
            ts.createIndex('docId', 'docId', { unique: false });
            ts.createIndex('userId', 'userId', { unique: false });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return _docDbP;
  }
  function docReq(req) {
    return new Promise(function (res, rej) {
      req.onsuccess = function () { res(req.result); };
      req.onerror = function () { rej(req.error || new Error('idb request failed')); };
    });
  }
  function docTxDone(tx) {
    return new Promise(function (res, rej) {
      tx.oncomplete = function () { res(true); };
      tx.onerror = function () { rej(tx.error || new Error('idb tx failed')); };
      tx.onabort = function () { rej(tx.error || new Error('idb tx aborted')); };
    });
  }
  function docTokensOf(doc) {
    var seen = {}, out = [];
    var hay = (String((doc && doc.title) || '') + ' ' + ((doc && doc.tags) || []).join(' ') + ' ' + String((doc && doc.body) || '')).toLowerCase();
    var m = hay.match(/[a-z0-9]{3,}/g) || [];
    m.forEach(function (t) { if (!seen[t] && out.length < 1500) { seen[t] = 1; out.push(t); } });
    return out;
  }
  function docDbTx(storeNames, mode) {
    return docDbOpen().then(function (db) {
      if (!db) throw new Error('indexedDB unavailable');
      return db.transaction(storeNames, mode);
    });
  }
  var DOC_STORE_IDB = {
    put: function (doc) {
      return docDbTx(['docs', 'tokens'], 'readwrite').then(function (tx) {
        var docs = tx.objectStore('docs'), toks = tx.objectStore('tokens');
        var done = docTxDone(tx);
        // drop the doc's old token rows first (upsert), then write doc + fresh tokens
        var cur = toks.index('docId').getAllKeys(doc.id);
        var chain = docReq(cur).then(function (keys) {
          (keys || []).forEach(function (k) { toks.delete(k); });
        });
        chain.then(function () {
          docs.put(doc);
          docTokensOf(doc).forEach(function (t) {
            toks.put({ id: t + '\u0000' + doc.id, token: t, docId: doc.id, userId: doc.userId });
          });
        }, function (e) { noteSwallowed('docstore token reindex', e); });
        return done.then(function () { return doc; });
      });
    },
    get: function (id) {
      return docDbTx(['docs'], 'readonly').then(function (tx) {
        return docReq(tx.objectStore('docs').get(id)).then(function (v) { return v || null; });
      });
    },
    listByUser: function (userId, limit) {
      return docDbTx(['docs'], 'readonly').then(function (tx) {
        return docReq(tx.objectStore('docs').index('userId').getAll(String(userId))).then(function (rows) {
          var arr = Array.isArray(rows) ? rows : [];
          arr.sort(function (a, b) { return ((b && b.updatedAt) || 0) - ((a && a.updatedAt) || 0); });
          return arr.slice(0, Math.max(1, Math.floor(Number(limit)) || 50));
        });
      });
    },
    search: function (userId, tokens, limit) {
      var uid = String(userId);
      return docDbTx(['docs', 'tokens'], 'readonly').then(function (tx) {
        var toks = tx.objectStore('tokens'), docs = tx.objectStore('docs');
        var want = (Array.isArray(tokens) ? tokens : []).slice(0, 12);
        var chain = Promise.resolve({}), seen = {};
        want.forEach(function (t) {
          chain = chain.then(function (acc) {
            return docReq(toks.index('token').getAll(String(t))).then(function (rows) {
              (rows || []).forEach(function (r) { if (r && String(r.userId) === uid) acc[r.docId] = 1; });
              return acc;
            }, function (e) { noteSwallowed('docstore search token', e); return acc; });
          });
        });
        return chain.then(function (acc) {
          var ids = Object.keys(acc).slice(0, 200);
          var got = Promise.resolve([]);
          ids.forEach(function (id) {
            got = got.then(function (arr) {
              return docReq(docs.get(id)).then(function (d) { if (d && String(d.userId) === uid) arr.push(d); return arr; }, function (e) { noteSwallowed('docstore search doc', e); return arr; });
            });
          });
          return got.then(function (arr) { return arr.slice(0, Math.max(1, Math.floor(Number(limit)) || 50)); });
        });
      });
    },
    del: function (id) {
      return docDbTx(['docs', 'tokens'], 'readwrite').then(function (tx) {
        var docs = tx.objectStore('docs'), toks = tx.objectStore('tokens');
        var done = docTxDone(tx), existed = false;
        var chain = docReq(docs.get(id)).then(function (d) { existed = !!d; });
        chain.then(function () {
          return docReq(toks.index('docId').getAllKeys(id)).then(function (keys) {
            (keys || []).forEach(function (k) { toks.delete(k); });
            docs.delete(id);
          });
        }, function (e) { noteSwallowed('docstore delete', e); });
        return done.then(function () { return existed; });
      });
    },
    deleteUser: function (userId) {
      var uid = String(userId);
      return docDbTx(['docs', 'tokens'], 'readwrite').then(function (tx) {
        var docs = tx.objectStore('docs'), toks = tx.objectStore('tokens');
        var done = docTxDone(tx), n = 0;
        var chain = docReq(docs.index('userId').getAllKeys(uid)).then(function (ids) {
          n = (ids || []).length;
          (ids || []).forEach(function (id) { docs.delete(id); });
          return docReq(toks.index('userId').getAllKeys(uid));
        }).then(function (keys) {
          (keys || []).forEach(function (k) { toks.delete(k); });
        });
        chain.then(function () {}, function (e) { noteSwallowed('docstore deleteUser', e); });
        return done.then(function () { return n; });
      });
    },
    countAll: function () {
      return docDbTx(['docs'], 'readonly').then(function (tx) {
        return docReq(tx.objectStore('docs').count());
      });
    },
    // v176: delete every doc sourced from one Discord message (excise/clean provenance).
    delByMessage: function (messageId) {
      var mid = String(messageId || '');
      if (!mid) return Promise.resolve(0);
      return docDbTx(['docs', 'tokens'], 'readwrite').then(function (tx) {
        var docs = tx.objectStore('docs'), toks = tx.objectStore('tokens');
        var done = docTxDone(tx), n = 0;
        var chain = docReq(docs.index('messageId').getAllKeys(mid)).then(function (ids) {
          var seq = Promise.resolve();
          (ids || []).forEach(function (id) {
            seq = seq.then(function () {
              return docReq(toks.index('docId').getAllKeys(id)).then(function (keys) {
                (keys || []).forEach(function (k) { toks.delete(k); });
                docs.delete(id); n++;
              });
            });
          });
          return seq;
        });
        chain.then(function () {}, function (e) { noteSwallowed('docstore delByMessage', e); });
        return done.then(function () { return n; });
      });
    },
    // v176: backup export listing (newest first, capped) + whole-store clear (factory reset / GC).
    listAll: function (limit) {
      return docDbTx(['docs'], 'readonly').then(function (tx) {
        return docReq(tx.objectStore('docs').getAll()).then(function (rows) {
          var arr = Array.isArray(rows) ? rows : [];
          arr.sort(function (a, b) { return ((b && b.updatedAt) || 0) - ((a && a.updatedAt) || 0); });
          return arr.slice(0, Math.max(1, Math.floor(Number(limit)) || 5000));
        });
      });
    },
    clearAll: function () {
      return docDbTx(['docs', 'tokens'], 'readwrite').then(function (tx) {
        var docs = tx.objectStore('docs'), toks = tx.objectStore('tokens');
        var done = docTxDone(tx), n = 0;
        var chain = docReq(docs.count()).then(function (c) { n = Number(c) || 0; docs.clear(); toks.clear(); });
        chain.then(function () {}, function (e) { noteSwallowed('docstore clearAll', e); });
        return done.then(function () { return n; });
      });
    }
  };

  // ---- bidirectional link plumbing: userscript -> page (brain) ------------------------
  // The page (generator HTML panel) is the only context that can run aiTextPlugin, so the
  // engine asks it to generate over a reverse call. Page window ref is captured on any
  // valid inbound message and refreshed on reload.
  var pageSource = null, pageOrigin = null;
  // #14: some userscript managers sandbox `window` so the page's postMessages miss a listener bound
  // to the wrapped window; bind to the real page window when available (Tampermonkey works either way).
  var LINKWIN = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

  // ---- exact token counting (DESIGN-tokens.md) ------------------------------------------------
  // Lazy-load the SAME DeepSeek-R1 tokenizer Perchance's AI broker uses, so token budgets become exact
  // instead of a chars/4 guess. The engine's estimateTokens is SYNCHRONOUS (hot path), so we never
  // await in it: we load in the background and expose a synchronous countSync that returns null until
  // the model is ready, at which point the engine's existing cfg.countTokens hook starts using it.
  // PIN the transformers version (a long-running bot shouldn't silently pull a breaking tokenizer).
  // All failures are swallowed -> countSync stays null -> chars/4 fallback. The bot never breaks on this.
  var TOKENIZER_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2/+esm';
  var tokLoader = (function () {
    var tok = null, state = 'idle', promise = null, lastErr = null;
    function load() {
      if (promise) return promise;
      state = 'loading';
      promise = Promise.resolve().then(function () {
        // import() must run in the page realm (Perchance origin); LINKWIN is that window.
        var imp = (LINKWIN && LINKWIN.eval) ? LINKWIN.eval('(u)=>import(u)') : function (u) { return import(u); };
        return imp(TOKENIZER_CDN);
      }).then(function (mod) {
        return mod.AutoTokenizer.from_pretrained('deepseek-ai/DeepSeek-R1-0528');
      }).then(function (t) {
        tok = t; state = 'ready'; log('[chloe.tok] exact tokenizer ready'); return t;
      }).catch(function (err) {
        lastErr = err; state = 'fallback'; log('[chloe.tok] tokenizer load failed (' + ((err && err.message) || err) + ') \u2014 using chars/4'); return null;
      });
      return promise;
    }
    return {
      preload: function () { try { return load(); } catch (e) { state = 'fallback'; return Promise.resolve(null); } },
      countSync: function (str) { try { return tok ? tok.encode(String(str)).length : null; } catch (e) { return null; } },
      state: function () { return state; }
    };
  })();
  // The hook handed to every engine: exact when warm, null (-> chars/4) when cold/failed/off.
  function countTokensHook(str) {
    if (!cfgGet('exactTokens', true)) return null;   // off -> engine falls through to chars/4
    return tokLoader.countSync(str);
  }
  // Local embeddings (DESIGN-semantic) for semantic recall — the SAME transformers.js path the exact
  // tokenizer uses (imported into the page realm), so no extra plumbing. Loads a small bge model lazily
  // on first use; inference is async and batched. Every failure resolves to null so the engine falls
  // back to keyword overlap and never stalls. This is the one heavy download, gated behind semanticRecall.
  var embedLoader = (function () {
    var pipe = null, state = 'idle', promise = null;
    function load(model) {
      if (promise) return promise;
      state = 'loading';
      promise = Promise.resolve().then(function () {
        var imp = (LINKWIN && LINKWIN.eval) ? LINKWIN.eval('(u)=>import(u)') : function (u) { return import(u); };
        return imp(TOKENIZER_CDN);   // same pinned @huggingface/transformers build as the tokenizer
      }).then(function (mod) {
        return mod.pipeline('feature-extraction', model || 'Xenova/bge-small-en-v1.5');
      }).then(function (p) { pipe = p; state = 'ready'; log('[chloe.embed] local embedder ready'); return p; })
        .catch(function (err) { state = 'fallback'; log('[chloe.embed] embedder load failed (' + ((err && err.message) || err) + ') \u2014 keyword recall'); return null; });
      return promise;
    }
    return {
      preload: function (model) { try { return load(model); } catch (e) { state = 'fallback'; return Promise.resolve(null); } },
      embed: function (texts) {
        return load(cfgGet('embedModel', 'Xenova/bge-small-en-v1.5')).then(function (p) {
          if (!p) return null;
          return Promise.resolve(p(texts, { pooling: 'mean', normalize: true })).then(function (out) {
            try { return out.tolist(); } catch (e) { return null; }
          }, function () { return null; });
        }).catch(function () { return null; });
      },
      state: function () { return state; }
    };
  })();
  function embedHook(texts) {
    if (!cfgGet('semanticRecall', true)) return Promise.resolve(null);
    if (!texts || !texts.length) return Promise.resolve(null);
    return embedLoader.embed(texts);
  }
  // #15: a sandboxed frame can report origin 'null'; posting back to targetOrigin 'null' is dropped,
  // so fall back to '*' in that one case (responses are nonce-matched, so this stays safe).
  function replyTarget(o) { return (o && o !== 'null') ? o : '*'; }
  var callPending = new Map(); var callSeq = 0;
  // The shell (v1.x) only forwards kind:'req' to onPanelEvent, so brain-call answers
  // (kind:'callres') would never resolve a pending call — every reply the page computes
  // would end as a 'page timeout'. Listen for them here too: same origin gate, same
  // handler, and nonce-matching makes a future shell forward harmless (first match wins).
  try {
    LINKWIN.addEventListener('message', function (ev) {
      var d = null;
      try { d = ev.data; } catch (eD) { return; }
      if (!d || d.__chloe !== 1 || d.kind !== 'callres') return;
      try { onPanelEvent(ev); } catch (eC) {}
    });
  } catch (eL) { trace('link', 'callres listener failed (' + ((eL && eL.message) || eL) + ') — brain calls cannot resolve'); }
  var seenReqNonces = new Set();   // de-dupe fanned-out page requests so a config command applies once
  // v0.90.2: control-link observability + reply hardening (hang diagnosis).
  // lastCmd/At/Ms/Outcome always describe the last COMPLETED reply (never the in-flight
  // command itself, which made status report pending/null about itself); inflight tracks live.
  var linkStats = { lastCmd: null, lastAt: 0, lastMs: null, lastOutcome: null, counts: {}, inflight: null };
  function linkSnapshot() { var s = { lastCmd: linkStats.lastCmd, lastAt: linkStats.lastAt, lastMs: linkStats.lastMs, lastOutcome: linkStats.lastOutcome }; if (linkStats.inflight) s.inflight = linkStats.inflight; return s; }
  function linkTraceSlow(cmd, ms, outcome) { try { if (ms != null && ms > 10000) trace('link', 'slow reply: ' + cmd + ' took ' + ms + 'ms (' + outcome + ')'); } catch (e) {} }
  function sendRes(source, origin, obj) {
    var payload = obj;
    try { payload = JSON.parse(JSON.stringify(obj)); } catch (e) { payload = { __chloe: 1, kind: 'res', nonce: (obj && obj.nonce), ok: false, reason: 'unserializable response' }; }
    try { source.postMessage(payload, replyTarget(origin)); }
    catch (e) { try { source.postMessage({ __chloe: 1, kind: 'res', nonce: (obj && obj.nonce), ok: false, reason: 'reply post failed' }, '*'); } catch (e2) { try { console.log('[chloe.link] reply post failed twice, dropping response'); } catch (e3) {} } }
  }
  var pollInflight = {};
  function callPage(method, args, timeoutMs) {
    return new Promise(function (resolve) {
      if (!pageSource) { resolve({ ok: false, reason: 'no control page linked (open the Chloe generator tab)' }); return; }
      var nonce = 'u' + (++callSeq) + '_' + Date.now();
      var t = setTimeout(function () { callPending.delete(nonce); resolve({ ok: false, reason: 'page timeout' }); }, timeoutMs || 30000);
      callPending.set(nonce, function (res) { clearTimeout(t); resolve(res); });
      try { pageSource.postMessage({ __chloe: 1, kind: 'call', nonce: nonce, method: method, args: args || null }, replyTarget(pageOrigin)); }
      catch (e) { clearTimeout(t); callPending.delete(nonce); resolve({ ok: false, reason: 'post failed' }); }
    });
  }
  function pushEvent(name, value) { if (!pageSource) return; try { pageSource.postMessage({ __chloe: 1, kind: 'event', name: name, value: value }, replyTarget(pageOrigin)); } catch (e) { try { traceErr('event', '[swallowed] panel postMessage failed: ' + scrubPII(String((e && e.message) || e)).slice(0, 160)); } catch (e2) {} } }

  // ---- D2: brain offload --------------------------------------------------------------
  // Every brain call goes through here: if this is the queen and an idle worker exists, the job
  // runs on that worker's tab (its own AI/image brokers — the genuinely parallel resource);
  // otherwise, or on any worker failure/loss mid-job, it runs locally via callPage. The engine
  // never knows the difference: same promise, same {ok, value} shape.
  var pageFails = 0;   // consecutive transport-level brain failures (link health, not brain quality)
  function isTransportFailure(res) {
    var r = String((res && (res.reason || res.message)) || '');
    return /page timeout|no control page|post failed|request timed out|worker (lost|has no)|circuit open|no idle workers|brain circuit|^timeout$/i.test(r);
  }
  function notePageFailure(res) {
    var r = String((res && (res.reason || res.message)) || res || '');
    if (!/page timeout|no control page|post failed/i.test(r)) { pageFails = 0; return; }
    pageFails++;
    // The captured page window is the usual suspect after a reload/navigation: postMessage to a
    // dead window never throws, it just never answers. After 3 straight link failures, drop the
    // stale handle so calls fail fast (and worker routing re-evaluates) until the next inbound
    // page message re-links us — that re-link is the self-rescue.
    if (pageFails >= 3 && pageSource) {
      trace('link', 'dropping stale control-page handle after ' + pageFails + ' straight link failures (' + r.slice(0, 120) + ') — next page message re-links');
      pageSource = null; pageOrigin = null; pageFails = 0;
    }
  }
  var brainMeter = ChloeT0.createBrainMeter({});   // per-kind latency (Jacobson) + circuit breaker
  // ---- local brain lines: one running local call per backend, the rest wait in a FIFO line
  // The control page lines incoming brain calls up the same way (textLine/imageLine), and the
  // Perchance backend serves one generation per slot — so firing N locals concurrently just piled
  // them behind waiting_for_prev with every timeout burning from dispatch. Instead each local call
  // starts the moment the previous one on its line settles, and its timeout covers the run only,
  // not the queue wait. Worker-offloaded jobs keep their own parallelism (one broker per worker
  // tab) and never touch these lines. Pure promise chaining (no timers): Node-testable.
  function makeLocalLine() {
    var line = [];
    var running = false;
    function settle() { running = false; pump(); }
    function pump() {
      if (running) return;
      var next = line.shift();
      if (!next) return;
      running = true;
      try { Promise.resolve().then(next.run).then(settle, settle); }
      catch (e) { traceErr('brain', 'local line threw synchronously, dropping one queued brain call (' + ((e && e.message) || e) + ')'); settle(); }
    }
    return {
      push: function (run) { line.push({ run: run }); pump(); }
    };
  }
  var localTextLine = makeLocalLine();
  var localImageLine = makeLocalLine();
  function brainCall(kind, args, timeoutMs) {
    // Breaker first: while the brain is down, calls fail INSTANTLY (with one probe per window)
    // instead of each burning a full timeout — the poll loop stays snappy through an outage.
    var gateRes = brainMeter.gate(kind);
    if (!gateRes.allow) { trace('brain', gateRes.reason); return Promise.resolve({ ok: false, reason: gateRes.reason }); }
    timeoutMs = timeoutMs || gateRes.timeoutMs || 40000;   // adaptive: srtt + 4*rttvar, clamped 10-90s
    if (kind !== 'paint') {
      var dials = cfgGet('personality', null);
      if (dials) args = Object.assign({}, args || {}, { personality: dials });
      var character = cfgGet('character', null);
      if (character) args = Object.assign({}, args || {}, { character: character });
      // F4: per-kind social-prompt template rides the brain args (null = built-in default).
      // Covers every path (greet/lull/checkin + both recap call sites) with no engine change.
      var promptKinds = { greet: 'greetPrompt', lull: 'lullPrompt', checkin: 'checkinPrompt', recap: 'recapPrompt' };
      if (promptKinds[kind]) args = Object.assign({}, args || {}, { promptTemplate: cfgGet(promptKinds[kind], null) });
    }
    function local() {
      // Down the line: callPage (and its timeout) starts only when the previous local on this
      // backend's line settles — the timeout covers the run, never the queue wait. Resolves
      // exactly as callPage would (it never rejects); the breaker accounts the round trip.
      return new Promise(function (resolve) {
        var line = (kind === 'paint') ? localImageLine : localTextLine;
        line.push(function () {
          var r = null;
          try { r = callPage(kind, args, timeoutMs); } catch (e) { r = { ok: false, reason: String((e && e.message) || e) }; }
          return Promise.resolve(r).then(resolve, resolve);
        });
      });
    }
    var t0 = Date.now();
    var p = local();
    return Promise.resolve(p).then(function (res) {
      // Account honestly: an ANSWER (even {ok:false, declined}) means the wire works — breaker
      // success. A transport failure (page timeout or lost page) must count as failure,
      // or the breaker never opens and timeouts just inflate srtt toward the 90s ceiling.
      if (res && res.ok) { pageFails = 0; brainMeter.record(kind, Date.now() - t0, true); }
      else if (isTransportFailure(res)) { notePageFailure(res); brainMeter.record(kind, null, false); }
      else { pageFails = 0; brainMeter.record(kind, Date.now() - t0, true); }
      return res;
    }, function (err) {
      notePageFailure(err);
      brainMeter.record(kind, null, false);   // rejection/timeout = transport-level failure
      throw err;
    });
  }

  // Fan an ARRAY of independent jobs out concurrently — the map step of the deliberation loop's
  // map-reduce. Each job rides brainCall down the SHARED local text/image lines (single-tab mode;
  // the retired tab pool/worker offload is gone — config.setPoolSize/bridge.* refuse), so a batch
  // runs sequentially-local with each job's timeout starting only when it reaches the head of its
  // line. Resolves an array of {ok,value} in input order. A single job's failure doesn't sink the batch.
  function brainCallBatch(kind, argsList, timeoutMs) {
    if (!Array.isArray(argsList) || !argsList.length) return Promise.resolve([]);
    return Promise.all(argsList.map(function (a) {
      return brainCall(kind, a, timeoutMs).then(function (r) { return r; }, function (err) { return { ok: false, reason: String((err && err.message) || err) }; });
    }));
  }

  // ---- engine wiring ------------------------------------------------------------------
  var engines = {};   // D3: channelId -> engine (each with its own namespaced store)
  var lastPoll = null;
  var postDiagnostics = Object.create(null);
  function postStage(cid, key, stage, http, count) {
    var v = postDiagnostics[cid] || (postDiagnostics[cid] = {});
    var row = { stage: stage, at: Date.now() };
    if (typeof http === 'number' && http >= 100 && http <= 599) row.http = http;
    if (typeof count === 'number') row.count = count;
    v[key] = row;
  }
  function postSnapshot() {
    return channelList().map(function (cid, index) {
      return { channel: index + 1, running: !!(engines[cid] && engines[cid].isRunning()), readEnabled: chanGate(cid, 'read'), speakEnabled: chanGate(cid, 'speak'), stages: postDiagnostics[cid] || {} };
    });
  }
  var gatedLogged = {};   // read-gate transitions: one trace line per off/on flip, never per-poll
  // ---- global send budget (cross-engine, "one voice, many eyes") -----------------------
  // Observation is per-channel and always runs; SENDS are globally rationed. One text slot and one
  // image slot, each with a `sendBudgetMs` window (default 60s) shared across EVERY channel's
  // engine. canSend(kind) reports whether the slot is free; noteSend(kind) claims it (stamped at
  // the START of generation so two channels can't both pass during a multi-second brain call);
  // releaseSend(kind) hands it back if the work produced nothing. This is what makes a multi-bot
  // room safe: even five channels share one mouth.
  var sendBudget = { text: 0, image: 0 };   // monotonic-ish claim timestamps per kind
  var sendBudgetPri = { text: 0, image: 0 }; // priority of the current claim (lets a DM preempt a channel)
  function budgetWindow() { return Math.max(0, cfgGet('sendBudgetMs', 60000)); }
  function canSend(kind, priority) {
    var win = budgetWindow();
    if (win === 0) return true;
    var last = sendBudget[kind] || 0;
    if ((Date.now() - last) >= win) return true;
    // The slot is held — but a strictly higher-priority sender (e.g. a DM, priority>=1000) may preempt
    // a regular-channel claim so DMs are answered before in-channel chatter. Equal priority waits.
    var pri = priority || 0;
    return pri > (sendBudgetPri[kind] || 0);
  }
  function noteSend(kind, priority) { sendBudget[kind] = Date.now(); sendBudgetPri[kind] = priority || 0; }
  function releaseSend(kind) { sendBudget[kind] = 0; sendBudgetPri[kind] = 0; }   // give the slot back (generation was empty/failed)

    function getKarmaGuildData() {
    var channels = {}, total = {};
    var list = [];
    try { list = channelList(); } catch (e) { list = []; }
    list.forEach(function (ch) {
      var raw = null;
      try { raw = GM_getValue(NS + prefixFor(ch) + 'karma:' + ch, null); } catch (eG) { raw = null; }
      if (raw == null) return;
      var bank = null;
      try { bank = (typeof raw === 'string') ? JSON.parse(raw) : raw; } catch (eJ) { bank = null; }
      var scores = (bank && bank.scores && typeof bank.scores === 'object') ? bank.scores : null;
      if (!scores) return;
      var mine = {};
      Object.keys(scores).forEach(function (u) {
        var v = Number(scores[u]) || 0;
        mine[u] = v;
        total[u] = (total[u] || 0) + v;
      });
      channels[ch] = mine;
    });
    return { channels: channels, total: total, channelCount: list.length };
  }

  function buildEngine(chId) {
    var channelId = String(chId || primaryChannel() || '').trim();
    if (!channelId) return null;
    var eng = ChloeT0.createEngine({
      transport: transport, store: gateStore(makeStore(prefixFor(channelId)), channelId), globalStore: makeStore(''),
      localStore: makeStore(prefixFor(channelId)),
      config: {
        channelId: channelId,
        guildId: guildIdCache[channelId] || GM_getValue(NS + 'guildId:' + channelId, null),
        bridgeVersion: VERSION,
        isDM: isDMChannel(channelId),
        botUserId: cfgGet('botUserId', ''),
        botName: cfgGet('botName', ''),
        botAliases: cfgGet('botAliases', []),
        botRoleIds: cfgGet('botRoleIds', []),   // v0.90.17: role ids whose <@&id> ping summons it (Behavior -> summon roles)
        addressMode: isDMChannel(channelId) ? 'always' : cfgGet('addressMode', 'both'),
        volunteer: !!cfgGet('volunteer', false),
        volunteerProbability: cfgGet('volunteerProbability', 1),
        volunteerWhitelistOnly: !!cfgGet('volunteerWhitelistOnly', false),
        volunteerWhitelist: cfgGet('volunteerWhitelist', []),
        judgeReactions: cfgGet('judgeReactions', null),   // null = engine default dozen; [] = react-votes disabled
        greet: !!cfgGet('greet', true),
        backfill: !!cfgGet('backfill', false),
        image: !!cfgGet('image', false),
        imageQueueMax: cfgGet('imageQueueMax', 8),
        imageCooldownMs: cfgGet('imageCooldownMs', 2000),
        imageMemory: !!cfgGet('imageMemory', false),
        imageEnhanceOffer: !!cfgGet('imageEnhanceOffer', false),
        // Optional AI prompt-rewrite for natural-language image edits ("make it bigger", "same but
        // at night"). The page runs ai-text once to fold the change into the previous prompt; the
        // engine falls back to a deterministic rewrite if this declines or isn't available.
        editPrompt: function (ctx) { return brainCall('editimage', ctx); },
        autoMod: !!cfgGet('autoMod', false),
        autoModRules: cfgGet('autoModRules', []),
        modlogCats: cfgGet('modlogCats', null),   // P11: per-category modlog toggles (null = all on; engines read at call-time, also live-patchable)
        requireReason: !!cfgGet('requireReason', false),   // R1: reason-required gate (default off; engines read at call-time, also live-patchable)
        warnCfg: cfgGet('warnCfg', null),   // R2: warnings config (null = defaults; engines normalize, also live-patchable)
        antiRaid: cfgGet('antiRaid', null),   // R3: anti-raid config (null = defaults; engines normalize, also live-patchable)
        cmdMatrix: cfgGet('cmdMatrix', null),   // P12: command enable/disable matrix (null = all open; engines read at call-time, also live-patchable)
        cmdCooldownMode: cfgGet('cmdCooldownMode', null),   // R10: per-verb stall-vs-discard (null = all discard; engines read at call-time, also live-patchable)
        counting: cfgGet('counting', null),   // P5: counting game (null = off/base-10; engines read at call-time, also live-patchable)
        strikeLadder: cfgGet('strikeLadder', [
          { action: 'ignore' },
          { action: 'timeout', durationMs: 600000 },
          { action: 'timeout', durationMs: 3600000 },
          { action: 'softban' }
        ]),
        strikeDecayMs: cfgGet('strikeDecayMs', 86400000),
        engageMode: cfgGet('engageMode:' + channelId, cfgGet('engageMode', 'normal')),
        channelLang: cfgGet('channelLang:' + channelId, null),   // v0.90.21: per-channel reply default (null = English)
        thoughtsFeedTarget: cfgGet('thoughtsFeed:' + channelId, null),   // F1: post fresh summaries to this Discord channel (null = panel feed only)
        newsFeeds: cfgGet('newsFeeds', []),   // F2: hourly sitemap rollups targeting this channel (filtered by engine)
        newsPrompt: cfgGet('newsPrompt', null), newsPodcastPrompt: cfgGet('newsPodcastPrompt', null), newsPostTemplate: cfgGet('newsPostTemplate', null),
        newsInContext: !!cfgGet('newsInContext', false),   // F2 redirect: false (default) = own 📰 rollups stay out of the reply transcript, marker folds into Thoughts instead
        newsReview: !!cfgGet('newsReview', false),   // F2 review queue: false (default) = composed rollups post immediately; true = they stage in the news queue instead
        newsEnrichMeta: cfgGet('newsEnrichMeta', true) !== false,   // v173: news items read through the link-metadata router before composing (v191: metadata only — no automatic image describing; pictures described by-request in chat)
        newsFn: function (ctx) { return brainCall('newsRollup', ctx); },
        chanSpeak: chanGate(channelId, 'speak'), chanRead: chanGate(channelId, 'read'), chanRemember: chanGate(channelId, 'remember'),
        beats: cfgGet('beats', []),
        beatMinGapMs: cfgGet('beatMinGapMs', 600000),   // global min gap between beats (mirrors the lull-timing precedent; engine default 10 min)
        actPolicy: (function () { var p = cfgGet('actPolicy', 'allow'); return (p === 'ask' || p === 'deny') ? p : 'allow'; })(),   // A1: persisted policy loads at build (panel/chat both converge here)
        actGrants: (function () { var g = cfgGet('actGrants', []); return (typeof ChloeModAudit !== 'undefined' && ChloeModAudit.validateGrants && Array.isArray(g)) ? ChloeModAudit.validateGrants(g) : []; })(),   // A4: persisted always-grants load at build
        beatFn: function (b) { return brainCall('beat', b); },
        lullFn: function (ctx) { return brainCall('lull', ctx); },
        quipFn: function (q) { return brainCall('quipAnswer', q); },   // G2: Chloe's Quiplash seat ({prompt} -> {ok, value})
        blatherFn: function (q) { return brainCall('blatherDescribe', q); },   // G3: Chloe's Blather clue ({theme, secret} -> {ok, value})
        airlockFn: function (q) { return brainCall('airlockAct', q); },   // G4: Chloe's Airlock seat ({kind, ...} -> {ok, value})
        lullFiller: cfgGet('lullFiller', false),
        checkinFn: function (ctx) { return brainCall('checkin', ctx); },
        checkins: cfgGet('checkins', false),
        replyReference: cfgGet('replyReference', true) !== false,   // P19: thread replies onto the answered message (dead knob before: never threaded to engines)
        checkinPing: cfgGet('checkinPing', true) !== false,   // P19: check-ins @mention the absentee
        egressObserve: cfgGet('egressObserve', true) !== false,   // B6: outbound fetch observe (default ON; false silences noteEgress)
        factFn: function (ctx) { return brainCall('facts', ctx); },
        summaryFn: function (ctx) { return brainCall('channelSummary', ctx); },
        channelSummary: cfgGet('channelSummary', true),
        reflectFn: function (ctx) { return brainCall('reflect', ctx); },
        reflection: cfgGet('reflection', true),
        episodeFn: function (ctx) { return brainCall('episodes', ctx); },
        episodicMemory: cfgGet('episodicMemory', true),
        episodeGraph: cfgGet('episodeGraph', true),
        consolidateFn: function (ctx) { return brainCall('consolidate', ctx); },   // the “sleep” semantic pass (adaptive timeout, like every other text brainCall)
        // deliberation map-reduce: decompose/reduce are single calls; mapFn fans the independent
        // sub-questions through the local queue.
        decomposeFn: function (ctx) { return brainCall('decompose', ctx); },
        subAnswerFn: function (ctx) { return brainCall('subanswer', ctx); },
        reduceFn: function (ctx) { return brainCall('reduce', ctx); },
        mapFn: function (list) { return brainCallBatch('subanswer', list); },
        character: cfgGet('character', null),
        idleConsolidation: cfgGet('idleConsolidation', true),
        goalObjects: cfgGet('goalObjects', true),
        factMemory: cfgGet('factMemory', true),
        contradictionAware: cfgGet('contradictionAware', true),
        conversationMemory: cfgGet('conversationMemory', true),
        feedbackLearning: cfgGet('feedbackLearning', true),
        timeAware: cfgGet('timeAware', true),
        timezoneOffsetMins: cfgGet('timezoneOffsetMins', 0),
        moodAware: cfgGet('moodAware', true),
        archiveStale: cfgGet('archiveStale', true),
        greetFn: function (ctx) { return brainCall('greet', ctx); },
        modList: cfgGet('modList', []),
        commandPrefix: '!chloe', ackCommands: true,
        backgroundText: true,
        commandPrefixes: cfgGet('commandPrefixes', []),
        pollIntervalMs: 6000, cooldownMs: 8000, debounceMs: 2500, contextLines: cfgGet('contextLines', 24),
        adaptivePace: cfgGet('adaptivePace', true),
        workingMemory: cfgGet('workingMemory', true),
        cleanOutput: cfgGet('cleanOutput', true),
        semanticInjections: semInjectList(),
        deviceTime: cfgGet('deviceTime', true),
        translate: cfgGet('translate', true),
        deviceClock: GM_getValue(NS + 'deviceClock', null),
        countTokens: countTokensHook,   // exact tokenizer when warm; returns null -> engine's chars/4 fallback
        embedFn: embedHook,             // local embeddings when semanticRecall is on + warm; null -> keyword recall
        semanticRecall: cfgGet('semanticRecall', true),
        userModeling: cfgGet('userModeling', true),
        botVersion: VERSION,
        embedModel: cfgGet('embedModel', 'Xenova/bge-small-en-v1.5'),
        idleDeliberation: cfgGet('idleDeliberation', false),
        attentionManager: cfgGet('attentionManager', true),
        selfKnowledge: cfgGet('selfKnowledge', true),
        attentionStaleWindowMs: cfgGet('attentionStaleWindowMs', 600000),
        pollBusyCeilMs: cfgGet('pollBusyCeilMs', 12000),
        volunteerCooldownMs: 45000, judgeMinConfidence: 0.6,
        respond: function (ctx) { return brainCall('respond', ctx, 120000); },   // v192: explicit 120s — the panel hard-stops a generation at 90s (grabAiText) and answers by then; the adaptive meter (45-90s) could fire first and discard a reply the page had already written. Paint already rides 120000 the same way.
        judge: function (ctx) { return brainCall('judge', ctx); },
        recapFn: function (ctx) { return brainCall('recap', ctx); },
        goalJudgeFn: function (ctx) { return brainCall('goalJudge', ctx); },   // v165 evidence-only goal judge (panel AI)
        lensFn: function (ctx) { return brainCall('lens', ctx); },   // v166 DeepMoot lens stance (panel AI, tiny one-line outputs)
        deepMootEnabled: cfgGet('deepMoot', true) !== false,
        search: function (q) { return webSearch(q); },   // model tool-loop item 2: the QUERY tool (outer scope owns the network; the engine stays pure)
        fetch: function (url) { return webFetch(url); },   // v0.90.19 second QUERY tool (same fail-open contract)
        fetchAttachmentText: function (job) { return fetchAttachmentText(job); },   // B1: Discord CDN text-file fetch (host-allowlisted, no auth, fail-open)
        attachMaxFiles: cfgGet('attachMaxFiles', 2), attachMaxChars: cfgGet('attachMaxChars', 3000), attachMaxBytes: cfgGet('attachMaxBytes', 100000),
        attachPdfMaxBytes: cfgGet('attachPdfMaxBytes', 2000000),
        almanac: function (job) { return almanacLookup(job); },   // v0.90.20 third QUERY tool
        lookupLink: function (url, opts) { return linkLookup(url, opts); },   // v158 link lookup router (YouTube/Wikipedia/Fandom/perchance/web metadata)
        fetchLinkImage: function (url) { return fetchLinkImage(url); },   // v161 thumbnail fetch for vision (dataUrl or null)
        fetchTranscript: function (ref, opts) { return fetchYouTubeTranscript(ref, opts); },   // v163 YouTube captions -> {ok, snippets} | {ok:false, reason}
        fetchAttachmentImage: function (url) { return fetchAttachmentImage(url); },   // v162 Discord CDN image fetch for vision (host-allowlisted, dataUrl or null)
        describeImage: function (dataUrl, hint, mode) { return brainCall('describeImage', { dataUrl: dataUrl, hint: hint, mode: mode || '' }); },   // v162 caption-as-prompt for remakes (by-request); v173 'describe' mode retained for manual/by-request captions — news lane no longer calls it automatically (v191)
        attachImageMaxBytes: cfgGet('attachImageMaxBytes', 2000000),
        linkImageVision: cfgGet('linkImageVision', true) !== false,
        linkLookupPrefetch: cfgGet('linkLookupPrefetch', true) !== false,
        linkPrefetchWeb: cfgGet('linkPrefetchWeb', false) === true,   // v173: generic web auto-prefetch opt-in (default off)
        discordRestPing: function () {
          var now = typeof performance !== 'undefined' && performance.now ? function () { return performance.now(); } : Date.now;
          var start = now();
          return rawRequest('GET', '/users/@me', { timeoutMs: 5000 }).then(function (r) {
            return r.status >= 200 && r.status < 300 ? now() - start : null;
          });
        },
        typing: gateSpeak(channelId, 'typing', function (cid) { return transport.startTyping(cid); }),
        react: gateSpeak(channelId, 'react', function (cid, mid, emoji) { return transport.addReaction(cid, mid, emoji); }),
        // unreact is DELIBERATELY ungated: removing our own ack is hygiene, not speech — a speak-gate
        // flipped mid-generation (or an ack toggle flipped mid-flight) must never orphan the reaction,
        // and rescue/stop/reset sweeps must work in every gate state.
        unreact: function (cid, mid, emoji) { return transport.removeReaction(cid, mid, emoji); },
        ackReactions: cfgGet('ackReactions', true),
        singleParagraph: cfgGet('singleParagraph', false),
        toolsEnabled: !!cfgGet('toolsEnabled', false),
        linkLookupPrefetch: cfgGet('linkLookupPrefetch', true) !== false,
        converseEngine: cfgGet('converseEngine', true) !== false,
        reactionTracking: cfgGet('reactionTracking', true),
        serverMemberCount: cfgGet('serverMemberCount', 0),
        reactionAutoHighlight: cfgGet('reactionAutoHighlight', true),
        recentFetch: function (n) { return transport.getRecentMessages(channelId, n); },
        getKarmaGuild: getKarmaGuildData,
        reactionUsers: function (messageId, emoji) { return transport.getReactions(channelId, messageId, emoji); },   // bounded (limit 100 since v190): its messages + positive set only
        fetchMessage: function (messageId) { return transport.getMessage(channelId, messageId); },
        pollPost: function (chId, draft) { return transport.pollPost(chId || channelId, draft); },   // R5: native poll create (Create Message shape)
        pollExpire: function (chId, messageId) { return transport.pollExpire(chId || channelId, messageId); },   // R5: native poll end
        pollRead: function (chId, messageId) { return transport.getMessage(chId || channelId, messageId); },   // R5: poll results ride the message read
        threadOpen: function (chId, opts) { return transport.threadOpen(chId || channelId, opts); },   // R5: thread without message (public)
        threadArchive: function (chId, archived) { return transport.threadArchive(chId || channelId, archived); },   // R5: archive this channel (if a thread)
        guildEvents: function (gid, limit) { return transport.guildEvents(gid, limit); },   // R5: scheduled events read
        guildEmotes: function (gid) { return transport.guildEmotes(gid); },   // R5: emoji + stickers read
        reactionSummon: cfgGet('reactionSummon', false),
        defer: function (fn, ms) { return setTimeout(fn, ms); },   // completion-driven dispatch + typing keep-alive (DESIGN-roundtrip.md)
        typingRefreshMs: cfgGet('typingRefreshMs', 8000),
        ownAffect: cfgGet('ownAffect', true),
        proceduralModes: cfgGet('proceduralModes', true),
        procRules: cfgGet('procRules', []),
        requestTokenBudget: cfgGet('requestTokenBudget', 5000),
        ackWorkingEmoji: cfgGet('ackWorkingEmoji', '\ud83d\udde3\ufe0f'),   // speaking head: generating your reply
        ackImageEmoji: cfgGet('ackImageEmoji', '\ud83d\uddbc\ufe0f'),   // picture frame: painting
        paint: function (req) { return brainCall('paint', { prompt: req.prompt, resolution: req.resolution }, 120000); },
        sendImage: gateSpeak(channelId, 'sendImage', function (cid, dataUrl, caption) { return transport.sendImage(cid, dataUrl, caption); }),
        sendFile: gateSpeak(channelId, 'sendFile', function (cid, file) { return transport.sendFile(cid, file); }),   // v174: background-task report files
        bgTasks: cfgGet('bgTasks', true) !== false,   // v174: background task lane on/off
        docMemory: cfgGet('docMemory', true) !== false,   // v175: per-user saved-doc store on/off
        docStore: cfgGet('docMemory', true) !== false ? DOC_STORE_IDB : null,   // v175: IndexedDB-backed (rejects when unavailable -> engine store-bucket fallback)
        renderLongText: renderLongText,   // P16: canvas text-card renderer (page context — never throws, null when headless)
        longTextImage: cfgGet('longTextImage', null),   // P16: {on, threshold} (null = on/1500; engine normalizes + live-patches)
        openDM: engineOpenDM,   // v189: records the session AND starts its engine (record-only before — engine-opened DMs went unpolled until a restart)
        onChannelGone: function (chId) {
          if (isDMChannel(chId)) {
            var s = dmSessions(); if (s[chId]) { delete s[chId]; cfgSet('dmSessions', s); }
            trace('poll', 'DM channel ' + chId + ' is gone (recipient closed it) \u2014 dropped from polling');
          } else {
            trace('poll', 'channel ' + chId + ' returned Unknown Channel (404) \u2014 paused. Check the channel id / bot permissions, then Start again.');
            console.warn('[chloe] channel ' + chId + ' is unreachable (404 Unknown Channel). Polling for it is paused; verify the channel id and that the bot can see it.');
          }
          delete engines[chId];
          pushEvent('channelGone', { channelId: chId });
        },
        send: gateSpeak(channelId, 'send', function (cid, text, opts) {
          var toUser = opts && opts.toUser;
          if (!cfgGet('translate', true) || !toUser) return transport.sendMessage(cid, text, opts);
          var eng = engineFor(cid);
          var langP = (eng && typeof eng.getUserLang === 'function') ? eng.getUserLang(toUser) : Promise.resolve(null);
          return Promise.resolve(langP).then(function (lang) {
            var eff = lang || cfgGet('channelLang:' + cid, null);   // v0.90.21: user override wins, else the channel default
            if (!eff || eff === 'en') return transport.sendMessage(cid, text, opts);
            return translate(text, eff, 'en').then(function (res) { return transport.sendMessage(cid, res.text, opts); });
          });
        }),
        canSend: canSend, noteSend: noteSend, releaseSend: releaseSend,
        sendBudgetMs: cfgGet('sendBudgetMs', 60000),
        botLoopGrace: cfgGet('botLoopGrace', 2),
        botLoopFloor: cfgGet('botLoopFloor', 0.05),
        botLoopHardStop: cfgGet('botLoopHardStop', 12),
        sendEmbed: gateSpeak(channelId, 'sendEmbed', function (cid, embed) { return transport.sendEmbed(cid, embed); }),
        // Thoughts-card rotation (hygiene like unreact — ungated; only ever targets the
        // bot's own recorded card ids). The POST half stays speak-gated via send/sendTo.
        editMessage: function (cid, mid, text) { return transport.editMessage(cid, mid, text); },
        editEmbed: function (cid, mid, embed) { return transport.editEmbed(cid, mid, embed); },
        deleteMessage: function (cid, mid) { return transport.deleteMessage(cid, mid); },
        sendTo: function (cid, text, opts) {   // F1: cross-channel post (thoughts feed) — gated on the TARGET channel, not the source
          var t = String(cid || '').trim();
          if (!/^\d{15,25}$/.test(t)) return Promise.resolve({ ok: false, reason: 'bad target channel' });
          if (!chanGate(t, 'speak')) {
            var now = Date.now();
            if (now - speakGateLastLog > 300000) { speakGateLastLog = now; console.log('[chloe] channel ' + t + ': speak gate is off — dropped sendTo'); }
            return Promise.resolve({ id: null, gated: true });
          }
          return transport.sendMessage(t, text, opts);
        },
        fetchText: fetchText,   // F2: config-allowlisted sitemap fetch (fail-open, never rejects)
        onReplyStage: function (stage, http) { postStage(channelId, 'reply', stage, http); },
        onPoll: function (summary) {
          if (summary) {
            postStage(channelId, 'poll', summary.lockSkip ? 'channel-lock' : summary.gated ? 'read-gate-off' : 'completed', null, Number(summary.ingested) || 0);
          }
          lastPoll = summary; if (summary && typeof summary === 'object') summary.channelId = channelId; pushEvent('poll', summary);
          if (summary && summary.gated) {
            if (!gatedLogged[channelId]) { gatedLogged[channelId] = true; trace('poll', 'channel ' + channelId + ' read gate is off — skipping polls (no fetch, no replies, no memory)'); }
          } else if (gatedLogged[channelId]) gatedLogged[channelId] = false;
          if (summary && (summary.ingested || summary.replied || summary.imageJob || summary.greeted || summary.volunteered || summary.commands)) {
            trace('poll', 'in ' + (summary.ingested || 0) + (summary.replied ? ' reply' : '') + (summary.imageJob ? ' image' : '') + (summary.greeted ? ' greet' : '') + (summary.volunteered ? ' vol' : '') + (summary.commands ? ' cmd' : '') + ' [' + (summary.engageMode || 'normal') + ']');
          }
          if (summary && summary.engageMode && summary.engageMode !== cfgGet('engageMode:' + channelId, cfgGet('engageMode', 'normal'))) cfgSet('engageMode:' + channelId, summary.engageMode);  // a !chloe lockdown/unlock/open command changed it
          if (summary && summary.channelLangTouched) {   // v0.90.21: a !chloe lang default command changed it
            if (summary.channelLang) cfgSet('channelLang:' + channelId, summary.channelLang);
            else GM_deleteValue(NS + 'cfg:channelLang:' + channelId);
            var __ce = engines[channelId];   // targeted, never broadcast (see setChannelLang)
            if (__ce && typeof __ce.updateConfig === 'function') { try { __ce.updateConfig({ channelLang: summary.channelLang || null }); } catch (eCL) {} }
          }
          if (summary && summary.actPolicyTouched) {   // A1: a !chloe policy command changed it (clamped to the enum)
            var __pol = (summary.actPolicy === 'ask' || summary.actPolicy === 'deny') ? summary.actPolicy : 'allow';
            cfgSet('actPolicy', __pol); patchEngines({ actPolicy: __pol });
          }
          if (summary && summary.actGrantsTouched && Array.isArray(summary.actGrants) && summary.actGrants.length) {   // A4: a !chloe approve ... always command granted some
            var __cur = cfgGet('actGrants', []); if (!Array.isArray(__cur)) __cur = [];
            var __add = (typeof ChloeModAudit !== 'undefined' && ChloeModAudit.validateGrants) ? ChloeModAudit.validateGrants(summary.actGrants) : [];
            __add.forEach(function (g) {
              if (!__cur.some(function (e) { return e && e.action === g.action && e.resource === g.resource && e.scope === g.scope; })) __cur.push(g);
            });
            cfgSet('actGrants', __cur); patchEngines({ actGrants: __cur });
          }
          if (summary && summary.modListTouched && Array.isArray(summary.modList)) {   // A7: a !chloe elevate/demote/undo changed it
            var __ml = cleanModListIds(summary.modList);
            cfgSet('modList', __ml); patchEngines({ modList: __ml });
          }
          if (summary && summary.linkAllowTouched && Array.isArray(summary.linkAllow)) {   // R2: a !chloe automod allow/unallow changed it
            var __la = summary.linkAllow.filter(function (x) { return typeof x === 'string' && x; }).slice(0, 200);
            cfgSet('linkAllow', __la); patchEngines({ linkAllow: __la });
          }
          if (summary && summary.inviteBlockTouched && summary.inviteBlock && typeof summary.inviteBlock === 'object') {   // R6: a !chloe inviteblock command changed it
            var __ib = { on: !!summary.inviteBlock.on, bypass: (Array.isArray(summary.inviteBlock.bypass) ? summary.inviteBlock.bypass : []).filter(function (x) { return /^\d{8,32}$/.test(String(x)); }).slice(0, 200) };
            cfgSet('inviteBlock', __ib); patchEngines({ inviteBlock: __ib });
          if (summary && summary.karmaTouched && summary.karma && typeof summary.karma === 'object') {   // P2: a !chloe karma command changed it
            var __kk = summary.karma;
            function __kemo(v) { return (Array.isArray(v) ? v : []).filter(function (x) { return typeof x === 'string' && x && x.length <= 16; }).slice(0, 50); }
            function __kid(v) { var sid = String(v == null ? '' : v); if (sid.length < 8 || sid.length > 32) return false; for (var qi = 0; qi < sid.length; qi++) if (sid[qi] < '0' || sid[qi] > '9') return false; return true; }
            __kk = { on: !!__kk.on, add: __kemo(__kk.add), del: __kemo(__kk.del),
              block: (Array.isArray(__kk.block) ? __kk.block : []).filter(__kid).map(function (x) { return String(x); }).slice(0, 200) };
            cfgSet('karma', __kk); patchEngines({ karma: __kk });
          if (summary && summary.starboardTouched && summary.starboard && typeof summary.starboard === 'object') {   // P3: a !chloe starboard command changed it
            var __sb = summary.starboard;
            var __sbch = String(__sb.channel || '');
            var __sbth = (typeof __sb.threshold === 'number') ? __sb.threshold : 5;
            if (!(__sbth >= 1 && __sbth <= 100)) __sbth = 5;
            var __sbem = String(__sb.emote || '').trim().slice(0, 16) || '⭐';
            var __sbkg = (typeof __sb.karmaGain === 'number') ? __sb.karmaGain : 3;
            if (!(__sbkg >= 0 && __sbkg <= 100)) __sbkg = 3;
            if (__sbch && !/^\d{8,32}$/.test(__sbch)) __sbch = '';
            __sb = { channel: __sbch, threshold: Math.floor(__sbth), emote: __sbem, karmaGain: Math.floor(__sbkg) };
            cfgSet('starboard', __sb); patchEngines({ starboard: __sb });
          }
          }
          }
          if (summary && summary.dmSessionTouched && summary.dmSession && typeof summary.dmSession === 'object') {   // DM-2: a !chloe dm command opened a DM — record the session so it gets polled
            var __ds = summary.dmSession;
            if (/^\d+$/.test(String(__ds.channelId || '')) && /^\d+$/.test(String(__ds.user || ''))) {
              recordDMSession(String(__ds.channelId), String(__ds.user), String(__ds.name || ''));
              if (cfgGet('dmReplies', true)) startDmEngine(String(__ds.channelId));   // v189: targeted start of just the new DM engine (was full stop/rebuild)
            }
          }
          if (summary && summary.dmForgetTouched) {   // DM-2: a !chloe dm stop closed the caller's own session
            var __dfu = String((summary.dmForget && summary.dmForget.user) || '');
            if (__dfu) { var __ss = dmSessions(), __changed = false; Object.keys(__ss).forEach(function (ch) { if (String((__ss[ch] || {}).user) === __dfu) { delete __ss[ch]; __changed = true; } }); if (__changed) { cfgSet('dmSessions', __ss); applyConfigChange(); } }
          }
          if (summary && summary.cmdMatrixTouched && summary.cmdMatrix && typeof summary.cmdMatrix === 'object') {   // P12: a !chloe cmds command changed it
            var __cm = {};
            Object.keys(summary.cmdMatrix).forEach(function (vk) {
              var ve = summary.cmdMatrix[vk];
              if (!ve || typeof ve !== 'object' || Array.isArray(ve)) return;
              function __cmids(v) { return (Array.isArray(v) ? v : []).filter(function (x) { return /^\d{8,32}$/.test(String(x)); }).map(String).slice(0, 200); }
              __cm[vk] = { off: ve.off === true, channels: __cmids(ve.channels), users: __cmids(ve.users), restrict: (/^\d{8,32}$/.test(String(ve.restrict || '')) ? String(ve.restrict) : null) };
            });
            cfgSet('cmdMatrix', __cm); patchEngines({ cmdMatrix: __cm });
          if (summary && summary.warnCfgTouched && summary.warnCfg && typeof summary.warnCfg === 'object') {   // R2: a !chloe warnings command changed it
            var __wc2 = { allowCustom: summary.warnCfg.allowCustom === true, toggleDm: summary.warnCfg.toggleDm !== false, showMod: summary.warnCfg.showMod === true, warnChannel: (typeof summary.warnCfg.warnChannel === 'string' && /^\d{15,25}$/.test(summary.warnCfg.warnChannel)) ? summary.warnCfg.warnChannel : null };
            cfgSet('warnCfg', __wc2); patchEngines({ warnCfg: __wc2 });
          }
          if (summary && summary.antiRaidTouched && summary.antiRaid && typeof summary.antiRaid === 'object') {   // R3: a !chloe antiraid command changed it
            var __ar2 = cleanAntiRaidCfg(summary.antiRaid);
            if (__ar2) { cfgSet('antiRaid', __ar2); patchEngines({ antiRaid: __ar2 }); }
          }
          if (summary && summary.cmdCooldownModeTouched && summary.cmdCooldownMode && typeof summary.cmdCooldownMode === 'object') {   // R10: a !chloe cmds command changed it
            var __cdm = {};
            Object.keys(summary.cmdCooldownMode).forEach(function (vk) {
              if (summary.cmdCooldownMode[vk] === 'stall') __cdm[vk] = 'stall';
            });
            cfgSet('cmdCooldownMode', __cdm); patchEngines({ cmdCooldownMode: __cdm });
          }
          if (summary && summary.countingTouched && summary.counting && typeof summary.counting === 'object') {   // P5: a !chloe counting command changed it
            var __co = summary.counting;
            var __cob = Number(__co.base); if ([2, 8, 10, 16, 36].indexOf(__cob) < 0) __cob = 10;
            __co = { on: !!__co.on, base: __cob };
            cfgSet('counting', __co); patchEngines({ counting: __co });
          }
          }
          // A8: a !chloe undo reverted a quarantine release — restore the live
          // sets it overwrote (prior-or-null; null deletes back to absent).
          ['beats', 'autoModRules', 'procRules'].forEach(function (qk) {
            var tk = qk + 'Touched';
            if (summary && summary[tk] && (summary[qk] === null || Array.isArray(summary[qk]))) {
              if (summary[qk] == null) { try { GM_deleteValue(NS + 'cfg:' + qk); } catch (eQD) {} }
              else cfgSet(qk, summary[qk]);
              var __pe = {}; __pe[qk] = summary[qk]; patchEngines(__pe);
            }
          });
          if (summary && summary.quarantineTouched) {   // A8: re-hold released/dropped sets
            restashQuarantine(summary.quarantine);
          }
          // A lock-skip poll means another engine instance owns this channel right now (queen handover
          // / split-brain). Maintenance writes the DB (backfill checkpoint + partitions, departure
          // sweeps, anchor notes), so the skipping instance must NOT run it — only the lock-holder.
          if (summary && summary.lockSkip) return Promise.resolve();
          return presenceMaintenance(channelId);
        }
      },
      log: function () { console.log.apply(console, arguments); try { var m7065 = Array.prototype.join.call(arguments, ' '); if (m7065.indexOf('[swallowed]') >= 0) { var ms7065 = String(m7065).slice(0, 500); traceErr('engine', ms7065); pushEvent('dbg', ms7065); } else if (/error|fail|exception|denied|forbidden|unauthori|rate[ .]?limit|timed[ ]?out|too many|invalid|missing|corrupt|mismatch|expired|dropp|queue full|abandon|not sent|code=10003|unknown channel| 404| 403| 429| 500|reply failed/i.test(m7065)) { var mm7065 = String(m7065).slice(0, 500); traceErr('engine', mm7065); pushEvent('log', mm7065); } else if (/throttl|tool-only|dropped injection|no reply to|empty generation|skipped/i.test(m7065)) { try { traceErr('engine', String(m7065).slice(0, 500)); } catch (e77) {} } } catch (e7065) {} }
    });
    engines[channelId] = eng;
    return eng;
  }

  // T5: transport-backed maintenance, run after each poll. Backfill walks history one bounded page
  // at a time; the departure sweep 404-checks a bounded, prioritized set on a slow cadence.
  var maintTick = 0;
  function presenceMaintenance(chId) {
    var eng = engines[chId];
    if (!eng) return Promise.resolve();
    if (!chanGate(chId, 'read')) return Promise.resolve();   // blind channel: no reads of any kind
    var memOn = chanGate(chId, 'remember');   // goldfish channel: nothing to write to, so no history/member/anchor reads
    var jobs = Promise.resolve();
    // B12: per-channel pull arms — a Backfill click arms ONLY its own row (siblings, DMs included,
    // stay untouched). The legacy global flag still drains as a fallback so an in-flight pre-fix
    // backlog finishes instead of stranding.
    var backfillArmed = !!cfgGet('backfillArm:' + chId, false);
    var backfillGlobal = !!cfgGet('backfill', false);
    if (memOn && !cfgGet('backfillDone:' + chId, false) && (backfillArmed || backfillGlobal)) {
      jobs = jobs.then(function () {
        return eng.backfillStep(function (before, limit) { return transport.getMessagesBefore(chId, before, limit); })
          .then(function (r) { if (r) { if (!r.done) pushEvent('backfill', r); else { cfgSet('backfillDone:' + chId, true); try { GM_deleteValue(NS + 'cfg:backfillArm:' + chId); } catch (eArm) {} var allDone = channelList().every(function (c) { return cfgGet('backfillDone:' + c, false); }); var anyArmed = channelList().some(function (c) { return !!cfgGet('backfillArm:' + c, false); }); if (allDone && !anyArmed) cfgSet('backfill', false); console.log('[chloe.T5] backfill complete (' + chId + '): ' + r.ingested + ' msgs over ' + r.pages + ' page(s)'); pushEvent('backfill', r); } } }, function () {});
      });
    }
    maintTick++;
    if (memOn && cfgGet('memberCheck', false) && (maintTick % 10 === 0)) {
      jobs = jobs.then(function () {
        return resolveGuildId(chId).then(function (gid) {
          if (!gid) return;
          return eng.dueForMemberCheck(5).then(function (due) {
            var c = Promise.resolve();
            due.forEach(function (d) {
              c = c.then(function () {
                return transport.getMember(gid, d.id).then(
                  function () { return eng.noteMemberPresent(d.id); },
                  function (err) { if (err && err.status === 404) { console.log('[chloe.T5] ' + d.name + ' is no longer a member; marking departed'); return eng.markDeparted(d.id); } return eng.noteMemberPresent(d.id); }
                );
              });
            });
            return c;
          });
        }).catch(function (e) { traceErr('maint', 'member-check sweep failed (' + ((e && e.message) || e) + ')'); });
      });
    }
  // P9: audit-log attribution sweep (carbot automod audit read-back rotated).
  // Polls the guild audit log for foreign mod actions (kick/ban/unban/single+
  // bulk delete) and routes unseen entries to the right channel engine for
  // `audit` modlog lines. Per-guild 5min throttle (multi-channel guilds sweep
  // once); GM seen-set per guild (first run baselines without logging — no
  // reflood after restarts); 403/401 denies remembered 24h (needs
  // VIEW_AUDIT_LOG). Deletes route by options.channel_id; guild-level
  // kick/ban/unban land in the sweeping channel. Fail-swallow throughout.
  var auditSweepAt = {}, auditDenied = {};
  var AUDIT_TYPES = [20, 22, 23, 72, 73];
  function auditSeenGet(gid) {
    try { var raw = GM_getValue(NS + 'auditSeen:' + gid, null); var o = raw ? JSON.parse(raw) : null; return (o && Array.isArray(o.ids)) ? o.ids : []; } catch (e) { return []; }
  }
  function auditSeenSet(gid, ids) {
    try { GM_setValue(NS + 'auditSeen:' + gid, JSON.stringify({ ids: ids.slice(-200), at: Date.now() })); } catch (e) { noteSwallowed('audit-seen write', e); }
  }
  function auditSweep(chId) {
    return resolveGuildId(chId).then(function (gid) {
      if (!gid) return;
      var now = Date.now();
      if (auditDenied[gid] && (now - auditDenied[gid]) < 86400000) return;
      if (auditSweepAt[gid] && (now - auditSweepAt[gid]) < 300000) return;
      auditSweepAt[gid] = now;
      var chain = Promise.resolve(), found = [], users = {};
      AUDIT_TYPES.forEach(function (t) {
        chain = chain.then(function () {
          return transport.getAuditLog(gid, t, 10).then(function (res) {
            var entries = (res && (res.audit_log_entries || res.entries)) || [];
            entries.forEach(function (e) { if (e && e.id) { e._action = t; found.push(e); } });
            var ul = (res && res.users) || [];
            if (Array.isArray(ul)) ul.forEach(function (u) { if (u && u.id && u.username) users[String(u.id)] = String(u.username); });
          }, function () {});   // single-type failure never kills the sweep
        });
      });
      return chain.then(function () { return routeAuditEntries(gid, chId, found, users); },
        function (err) { if (err && (err.status === 403 || err.status === 401)) auditDenied[gid] = now; });
    }).catch(function () {});
  }
  function routeAuditEntries(gid, chId, found, users) {
    var seen = auditSeenGet(gid), seenIx = {};
    seen.forEach(function (id) { seenIx[String(id)] = 1; });
    var fresh = found.filter(function (e) { return e && e.id && !seenIx[String(e.id)]; });
    var ded = {}, ids = [];
    seen.concat(found.map(function (e) { return e && e.id; }).filter(Boolean)).forEach(function (id) { id = String(id); if (!ded[id]) { ded[id] = 1; ids.push(id); } });
    auditSeenSet(gid, ids);
    if (!seen.length) return Promise.resolve({ baselined: true, count: found.length });   // first run: record ids, log nothing
    if (!fresh.length) return Promise.resolve({ logged: 0 });
    var byCh = {};
    fresh.forEach(function (e) {
      var opts = e.options || {};
      var dest = ((e._action === 72 || e._action === 73) && opts.channel_id) ? String(opts.channel_id) : String(chId);
      var eng = engines[dest];
      if (!eng || typeof eng.auditNoteBatch !== 'function') return;   // untracked channel or old engine: drop
      (byCh[dest] = byCh[dest] || []).push({
        action: e._action, targetId: e.target_id ? String(e.target_id) : null, actorId: e.user_id ? String(e.user_id) : null,
        reason: e.reason || '', channelId: opts.channel_id ? String(opts.channel_id) : null,
        count: (opts.count != null) ? Number(opts.count) : 1,
        targetName: (e.target_id && users[String(e.target_id)]) || null, actorName: (e.user_id && users[String(e.user_id)]) || null
      });
    });
    var c2 = Promise.resolve(), total = 0;
    Object.keys(byCh).forEach(function (dc) {
      c2 = c2.then(function () { return engines[dc].auditNoteBatch(byCh[dc]).then(function (r) { total += (r && r.logged) || 0; }, function () {}); });
    });
    return c2.then(function () { return { logged: total }; });
  }
    if (maintTick % 10 === 7) {
      jobs = jobs.then(function () { return auditSweep(chId); });
    }
    if (memOn && cfgGet('personaAnchor', false) && (maintTick % 10 === 3)) {
      jobs = jobs.then(function () {
        return eng.anchorSweep(
          function () { return transport.getMessagesAfter(chId, null, 20); },
          function (mid, emoji) { return transport.getReactions(chId, mid, emoji); }
        ).then(function (r) { if (r && r.changed) { trace('persona', 'new anchored note (' + chId + ')'); pushEvent('persona', r); } }, function (e) { traceErr('persona', 'anchor sweep failed (' + chId + '): ' + ((e && e.message) || e)); });
      });
    }
    return jobs;
  }
  function ensureEngines() { return channelList().map(function (c) { return engines[c] || buildEngine(c); }).filter(Boolean); }
  function engineFor(chId) { var c = chKeyOf({ channelId: chId }); if (!c) return null; return engines[c] || buildEngine(c); }
  function eachEngine(fn) { Object.keys(engines).forEach(function (c) { try { fn(engines[c], c); } catch (e) { traceErr('engine', 'eachEngine op failed (' + ((e && e.message) || e) + ')'); } }); }

  var guildIdCache = {};
  function resolveGuildId(chId) {
    var cid = String(chId || primaryChannel() || '').trim();
    if (!cid) return Promise.resolve(null);
    // In-memory cache (survives the session)
    if (guildIdCache[cid]) return Promise.resolve(guildIdCache[cid]);
    // GM-persisted cache (survives engine restarts)
    var gmKey = NS + 'guildId:' + cid;
    var stored = GM_getValue(gmKey, null);
    if (stored) { guildIdCache[cid] = stored; return Promise.resolve(stored); }
    return transport.getChannel(cid).then(function (ch) {
      var gid = (ch && ch.guild_id) || null;
      if (gid) { guildIdCache[cid] = gid; GM_setValue(gmKey, gid); }
      return gid;
    }, function () { return null; });
  }
  // config changes must not run on a stale instance: stop, rebuild, and restart if it was live
  // Push a config patch to all LIVE engines in-place (no rebuild, no restart).
  // Only for values in LIVE_PATCHABLE (read at call-time by the engine, not captured at startup).
  function patchEngines(patch) {
    Object.keys(engines).forEach(function (c) {
      var eng = engines[c];
      if (eng && typeof eng.updateConfig === 'function') eng.updateConfig(patch);
    });
  }

  function applyConfigChange() {
    var wasRunning = Object.keys(engines).some(function (c) { return engines[c] && engines[c].isRunning && engines[c].isRunning(); });
    eachEngine(function (e) { e.stop(); });
    engines = {};
    guildIdCache = {};
    if (wasRunning) ensureEngines().forEach(function (e) { e.start(); });
  }

  // Auto-detect the server's member count once, so reaction significance scales correctly out of the
  // box. Channel -> guild_id -> guild approximate_member_count. Only if not already set by the operator.
  function detectGuildIds() {
    var chans = [];
    try { chans = channelList(); } catch (e) { return Promise.resolve({}); }
    var chain = Promise.resolve(), found = {};
    chans.forEach(function (ch) {
      chain = chain.then(function () {
        if (guildIdCache[ch]) {
          var e = engines[ch];
          if (e && typeof e.updateConfig === 'function') { try { e.updateConfig({ guildId: guildIdCache[ch] }); } catch (eU) {} }
          found[ch] = guildIdCache[ch];
          return null;
        }
        return Promise.resolve(transport.getChannel(ch)).then(function (c) {
          var gid = (c && (c.guild_id || c.guildId)) || null;
          if (gid) {
            guildIdCache[ch] = gid;
            try { GM_setValue(NS + 'guildId:' + ch, gid); } catch (eS) { noteSwallowed('guild-id cache write', eS); }
            var e2 = engines[ch];
            if (e2 && typeof e2.updateConfig === 'function') { try { e2.updateConfig({ guildId: gid }); } catch (eU2) {} }
            found[ch] = gid;
          }
          return null;
        }, function () { return null; });
      });
    });
    return chain.then(function () { return found; });
  }

  function maybeDetectMemberCount() {
    if (cfgGet('serverMemberCount', 0) > 0) return Promise.resolve(0);
    var ch = primaryChannel();
    if (!ch) return Promise.resolve(0);
    return Promise.resolve(transport.getChannel(ch)).then(function (c) {
      var gid = c && c.guild_id;
      if (gid) { guildIdCache[ch] = gid; GM_setValue(NS + 'guildId:' + ch, gid); }   // cache for permaban
      if (!gid) return 0;
      return transport.getGuildMemberCount(gid).then(function (n) {
        if (n > 0) { cfgSet('serverMemberCount', n); patchEngines({ serverMemberCount: n }); bLog('[chloe] detected ~' + n + ' members; reaction significance scaled accordingly'); }
        return n;
      });
    }).catch(function (e) { trace('server', 'membercount detect failed (' + ((e && e.message) || e) + ')'); return 0; });
  }

  function validate() {
    return transport.getMe().then(function (me) {
      if (!me || !me.id) return { ok: false, reason: 'no identity returned (check the token)' };
      cfgSet('botUserId', me.id); cfgSet('botName', me.username || '');
      applyConfigChange();  // rebuild (and restart if live) with the fresh identity
      maybeDetectMemberCount(); detectGuildIds();   // fire-and-forget: scale reaction significance to the server
      return { ok: true, value: { id: me.id, username: me.username, bot: me.bot } };
    }).catch(function (e) { return { ok: false, reason: 'HTTP ' + (e.status || '?'), body: errBrief(e.body) || null }; });   // surface the error code, not the PII-bearing raw body
  }
  // v194: Start re-validates a MISSING bot identity before engines go live. botUserId is
  // only set by the panel Validate button, so after a factory reset (token kept, identity
  // wiped) the engines started deaf — @mentions and @bot !ping never addressed Chloe and
  // nobody was told (live-proven 2026-12-25). Validate failure still starts (polling and
  // !chloe commands work) but says so loudly in the trace + panel log.
  function startEngines() {
    var kick = function () {
      var es1 = ensureEngines(); if (!es1.length) return { ok: false, reason: 'no channel set' };
      es1.forEach(function (e) { e.start(); }); cfgSet('autoResume', true);
      return { ok: true, value: statusSnapshot() };
    };
    if (cfgGet('botUserId', '')) return Promise.resolve(kick());
    return validate().then(function (v) {
      if (!cfgGet('botUserId', '')) {
        trace('wire', 'start: bot identity unknown after validate (' + ((v && v.reason) || 'unknown') + ') — @mentions will not address Chloe until the token validates');
        bLog('[chloe] WARNING: bot identity unknown — @mention addressing is OFF until Validate succeeds (Setup → Validate token)');
      }
      return kick();
    }, function () { return kick(); });
  }
  function chanMap(fn) { var m = {}; channelList().forEach(function (c) { var v = fn(c); if (v !== undefined) m[c] = v; }); return m; }
  function statusSnapshot() {
    try { return statusSnapshotCore(); } catch (e) { return { version: VERSION, snapshotError: String((e && e.message) || e), channelId: cfgGet('channelId', ''), running: false }; }
  }
  function statusSnapshotCore() {
    return {
      version: VERSION, hasToken: hasToken(),
      channelId: cfgGet('channelId', ''), botUserId: cfgGet('botUserId', ''), botName: cfgGet('botName', ''),
      botRoleIds: cfgGet('botRoleIds', []), addressMode: cfgGet('addressMode', 'both'), volunteer: !!cfgGet('volunteer', false), volunteerProbability: cfgGet('volunteerProbability', 1), volunteerWhitelistOnly: !!cfgGet('volunteerWhitelistOnly', false), volunteerWhitelist: cfgGet('volunteerWhitelist', []), judgeReactions: cfgGet('judgeReactions', null),
      greet: !!cfgGet('greet', true), memberCheck: !!cfgGet('memberCheck', false), backfill: !!cfgGet('backfill', false),
      backfillDone: chanMap(function (c) { return !!cfgGet('backfillDone:' + c, false); }),
      backfillArmed: chanMap(function (c) { return !!cfgGet('backfillArm:' + c, false); }),   // B12: per-channel pull arms (sibling channels stay untouched)
      dmReplies: !!cfgGet('dmReplies', true),
      publicChannels: [primaryChannel()].concat(cfgGet('channels', []) || []).filter(Boolean),
      dmChannels: declaredDmChannels(),
      sessionDmChannels: cfgGet('dmReplies', true) ? dmChannelIds().filter(function (c) { return declaredDmChannels().indexOf(c) < 0; }) : [],   // v183: session DMs (opened in conversation) get panel rows too — thoughts/gates/lang are per-channel-id keyed and work; kept OUT of dmChannels so Save-channels never adopts them as declared; empty when DM replies are off (no session engines then)
      ackReactions: cfgGet('ackReactions', true),
      singleParagraph: !!cfgGet('singleParagraph', false),
      toolsEnabled: !!cfgGet('toolsEnabled', false),
        linkLookupPrefetch: cfgGet('linkLookupPrefetch', true) !== false,
      converseEngine: cfgGet('converseEngine', true) !== false,
      lullFiller: !!cfgGet('lullFiller', false),
      lullPatienceMs: cfgGet('lullPatienceMs', 86400000),
      lullMinGapMs: cfgGet('lullMinGapMs', 86400000),
      checkins: !!cfgGet('checkins', false),
      checkinMinInteractions: cfgGet('checkinMinInteractions', 8),
      checkinAbsenceMs: cfgGet('checkinAbsenceMs', 259200000),
      checkinPerUserGapMs: cfgGet('checkinPerUserGapMs', 1209600000),
      checkinGapMs: cfgGet('checkinGapMs', 86400000),
      checkinFavorites: cfgGet('checkinFavorites', []),
      checkinBlacklist: cfgGet('checkinBlacklist', []),
      replyReference: cfgGet('replyReference', true) !== false, checkinPing: cfgGet('checkinPing', true) !== false, egressObserve: cfgGet('egressObserve', true) !== false,
      longTextImage: (function () { var v = cfgGet('longTextImage', null); var th = (v && isFinite(Number(v.threshold))) ? Math.round(Number(v.threshold)) : 1500; return { on: !v || v.on !== false, threshold: Math.max(500, Math.min(4000, th)) }; })(),
      factMemory: !!cfgGet('factMemory', true),
      contradictionAware: !!cfgGet('contradictionAware', true),
      conversationMemory: cfgGet('conversationMemory', true) !== false,
      feedbackLearning: !!cfgGet('feedbackLearning', true),
      timeAware: !!cfgGet('timeAware', true),
      deviceTime: !!cfgGet('deviceTime', true),
      operatorNote: (function () { var m = semInjectMap(); return (m['opnote'] && m['opnote'].text) ? String(m['opnote'].text) : ''; })(),
      timezoneOffsetMins: cfgGet('timezoneOffsetMins', 0),
      moodAware: !!cfgGet('moodAware', true),
      channelSummary: !!cfgGet('channelSummary', true),
      reflection: !!cfgGet('reflection', true),
      episodicMemory: !!cfgGet('episodicMemory', true),
      episodeGraph: cfgGet('episodeGraph', true) !== false,
      adaptivePace: cfgGet('adaptivePace', true) !== false,
      workingMemory: cfgGet('workingMemory', true) !== false,
      exactTokens: cfgGet('exactTokens', true) !== false,
      cleanOutput: cfgGet('cleanOutput', true) !== false,
      translate: cfgGet('translate', true) !== false,
      tokenizer: tokLoader.state(),
      semanticRecall: !!cfgGet('semanticRecall', true),
      userModeling: !!cfgGet('userModeling', true),
      embedder: embedLoader.state(),
      idleDeliberation: cfgGet('idleDeliberation', false) !== false,
      attentionManager: cfgGet('attentionManager', true) !== false,
      selfKnowledge: cfgGet('selfKnowledge', true) !== false,
      goalObjects: cfgGet('goalObjects', true) !== false,
      idleConsolidation: cfgGet('idleConsolidation', true) !== false,
      ownAffect: !!cfgGet('ownAffect', true),
      proceduralModes: !!cfgGet('proceduralModes', true), procRules: cfgGet('procRules', []),
      hamRadio: !!cfgGet('hamRadio', true),   // ON by default; an explicit stored false still wins (fresh users have no bot id yet, so the band stays quiet until they validate)
      reactionSummon: !!cfgGet('reactionSummon', false),
      brain: brainMeter.snapshot(),
      image: !!cfgGet('image', false),
      imageQueueMax: cfgGet('imageQueueMax', 8),
      imageQueueDepth: (function () { try { var e = engines[primaryChannel()]; return (e && typeof e.paintDepth === 'function') ? e.paintDepth() : 0; } catch (e2) { return 0; } })(),   // R3 headroom: live queue depth beside the max (room for N more = max - depth; old engines: absent)
      nativeCapable: (function () { try { var eN = engineFor(primaryChannel()); return !!(eN && typeof eN.cleanPollDraft === 'function' && typeof eN.renderPollResults === 'function'); } catch (e3) { return false; } })(),   // R5: native poll/thread/events/emotes verbs present (old engines: panel degrades loudly)
      imageMemory: !!cfgGet('imageMemory', false),
      imageEnhanceOffer: !!cfgGet('imageEnhanceOffer', false),
      autoMod: !!cfgGet('autoMod', false), autoModRules: cfgGet('autoModRules', []),
      modlogCats: cfgGet('modlogCats', null),   // P11: per-category modlog toggles (null = all on)
      requireReason: !!cfgGet('requireReason', false),   // R1: reason-required gate echo
      warnCfg: cfgGet('warnCfg', null),   // R2: warnings config echo (panel Warnings card; absent = defaults)
      antiRaid: cfgGet('antiRaid', null),   // R3: anti-raid config echo (panel card; absent = defaults)
      aliasCounts: chanMap(aliasCountFor),   // R4: alias count echo (panel alias UI; absent = none)
      skillgates: chanMap(skillgateSummaryFor),   // R4
      front: chanMap(switchFrontFor),   // R7: fronter echo per channel (panel People tile)
      engageMode: cfgGet('engageMode:' + primaryChannel(), cfgGet('engageMode', 'normal')),
      channelLang: cfgGet('channelLang:' + primaryChannel(), null),
      channels: channelList(),
      channelLangs: chanMap(function (c) { return cfgGet('channelLang:' + c, null); }),
      thoughtsFeeds: chanMap(function (c) { var t = cfgGet('thoughtsFeed:' + c, null); return t || undefined; }),
      newsFeeds: cfgGet('newsFeeds', []),
      newsPrompt: cfgGet('newsPrompt', null), newsPodcastPrompt: cfgGet('newsPodcastPrompt', null), newsPostTemplate: cfgGet('newsPostTemplate', null),
      greetPrompt: cfgGet('greetPrompt', null), lullPrompt: cfgGet('lullPrompt', null), checkinPrompt: cfgGet('checkinPrompt', null), recapPrompt: cfgGet('recapPrompt', null),
      newsInContext: !!cfgGet('newsInContext', false),
      newsReview: !!cfgGet('newsReview', false),
      newsEnrichMeta: cfgGet('newsEnrichMeta', true) !== false,   // v173 (v191: newsDescribeImages removed — by-request only)
      bgTasks: cfgGet('bgTasks', true) !== false,   // v174
      docMemory: cfgGet('docMemory', true) !== false,   // v175
      linkPrefetchWeb: cfgGet('linkPrefetchWeb', false) === true,   // v173
      engageModes: chanMap(function (c) { return cfgGet('engageMode:' + c, cfgGet('engageMode', 'normal')); }),
      chanGates: chanMap(chanGatesFor),
      games: chanMap(gameStatusFor),
      quarantine: quarantineSummary(),
      actPolicy: cfgGet('actPolicy', 'allow'),
      actGrants: (function () { var g = cfgGet('actGrants', []); return Array.isArray(g) ? g : []; })(),
      pendingAct: chanMap(pendingActFor),
      actLog: chanMap(actLogFor),
      undoTop: chanMap(undoTopFor),
      runningByChannel: chanMap(function (c) { return !!(engines[c] && engines[c].isRunning && engines[c].isRunning()); }),
      beats: cfgGet('beats', []),
      commandPrefixes: cfgGet('commandPrefixes', []),
      noticePinned: !!cfgGet('noticePinned', false), noticeText: cfgGet('noticeText', ''),
      personality: cfgGet('personality', null), personaAnchor: !!cfgGet('personaAnchor', false),
      character: cfgGet('character', null),
      gates: { emoji: gate('emoji', true), pings: gate('pings', false), everyone: gate('everyone', false), links: gate('links', false), channelLinks: gate('channelLinks', false) },
      pageLinked: !!pageSource,
      link: linkSnapshot(),
      running: Object.keys(engines).some(function (c) { return engines[c] && engines[c].isRunning && engines[c].isRunning(); }),
      lastPoll: lastPoll
    };
  }

  // ---- control link: page (generator HTML panel) -> userscript (trusted surface) ------
  // Mirrors the skybridge trust shape: origin-checked, nonce-matched, scoped commands,
  // secrets never cross (the bot token is never returned to the page).
  // Perchance serves the control generator from a perchance.org origin OR, when the embed is
  // sandboxed (no allow-same-origin), from origin "null". Both are legitimate same-tab embeds; the
  // real protection is the same-tab link + nonce matching + the bot token never crossing to the page.
  // Rejecting "null" was a false-negative that broke detection inside sandboxed embeds while real
  // brain traffic (userscript-initiated, replied via the captured page handle) still flowed.
  var ORIGIN_OK = /^(null|https:\/\/([a-z0-9]{32}\.)?perchance\.org)$/;
  // v0.90.4 consolidation: the single-flag toggles shared one shape (cfgSet + optional
  // patch/restart + {key: value} reply) across ~37 cases — now a table, not cases. Specials
  // with extra work (setMode enum, setTimeAware offset, setDeviceTime drop, setSemanticRecall
  // + setExactTokens preloads) keep their own cases below. Mode: 'patch' | 'store' | 'config'.
  var FLAG_TOGGLES = [
    ['config.setVolunteer', 'volunteer', 'patch'], ['config.setGreet', 'greet', 'patch'],
    ['config.setMemberCheck', 'memberCheck', 'store'], ['config.setBackfill', 'backfill', 'patch'],
    ['config.setImage', 'image', 'patch'], ['config.setImageMemory', 'imageMemory', 'patch'],
    ['config.setImageEnhanceOffer', 'imageEnhanceOffer', 'patch'], ['config.setAutoMod', 'autoMod', 'patch'],
    ['config.setPersonaAnchor', 'personaAnchor', 'store'], ['config.setDMReplies', 'dmReplies', 'config'],
    ['config.setAckReactions', 'ackReactions', 'patch'], ['config.setSingleParagraph', 'singleParagraph', 'patch'],
    ['config.setToolsEnabled', 'toolsEnabled', 'patch'],
    ['config.setLinkLookupPrefetch', 'linkLookupPrefetch', 'patch'],
    ['config.setConverseEngine', 'converseEngine', 'patch'],
    ['config.setLullFiller', 'lullFiller', 'patch'], ['config.setCheckins', 'checkins', 'patch'],
    ['config.setReplyReference', 'replyReference', 'patch'], ['config.setCheckinPing', 'checkinPing', 'patch'],
    ['config.setFeedbackLearning', 'feedbackLearning', 'patch'], ['config.setConversationMemory', 'conversationMemory', 'patch'],
    ['config.setEgressObserve', 'egressObserve', 'patch'],
    ['config.setContradictionAware', 'contradictionAware', 'patch'], ['config.setFactMemory', 'factMemory', 'patch'],
    ['config.setMoodAware', 'moodAware', 'patch'], ['config.setChannelSummary', 'channelSummary', 'patch'],
    ['config.setAdaptivePace', 'adaptivePace', 'patch'], ['config.setWorkingMemory', 'workingMemory', 'patch'],
    ['config.setIdleDeliberation', 'idleDeliberation', 'patch'],
    ['config.setAttentionManager', 'attentionManager', 'patch'], ['config.setSelfKnowledge', 'selfKnowledge', 'patch'],
    ['config.setCleanOutput', 'cleanOutput', 'patch'], ['config.setTranslate', 'translate', 'patch'],
    ['config.setUserModeling', 'userModeling', 'patch'], ['config.setEpisodeGraph', 'episodeGraph', 'patch'],
    ['config.setIdleConsolidation', 'idleConsolidation', 'patch'], ['config.setGoalObjects', 'goalObjects', 'patch'],
    ['config.setReflection', 'reflection', 'patch'], ['config.setEpisodicMemory', 'episodicMemory', 'patch'],
    ['config.setOwnAffect', 'ownAffect', 'patch'],
    ['config.setProceduralModes', 'proceduralModes', 'patch'], ['config.setReactionSummon', 'reactionSummon', 'patch'],
    ['config.setVolunteerWhitelistOnly', 'volunteerWhitelistOnly', 'patch'],
    ['config.setHamRadio', 'hamRadio', 'patch'],
    ['config.setNewsInContext', 'newsInContext', 'patch'],
    ['config.setNewsReview', 'newsReview', 'patch'],
    ['config.setNewsEnrichMeta', 'newsEnrichMeta', 'patch'],   // v173
    ['config.setLinkPrefetchWeb', 'linkPrefetchWeb', 'patch'],   // v173
    ['config.setBgTasks', 'bgTasks', 'patch'],   // v174
    ['config.setDocMemory', 'docMemory', 'patch']   // v175 (patch reaches engine cfg.docMemory; the IDB backend itself is wired at engine build)
  ];
  function dispatchFlagToggle(cmd, args) {
    for (var i = 0; i < FLAG_TOGGLES.length; i++) {
      var t = FLAG_TOGGLES[i]; if (t[0] !== cmd) continue;
      var v = !!(args && args.on); cfgSet(t[1], v);
      if (t[2] === 'config') applyConfigChange();
      else if (t[2] !== 'store') { var pe = {}; pe[t[1]] = v; patchEngines(pe); }
      var out = {}; out[t[1]] = v; return Promise.resolve({ ok: true, value: out });
    }
    return null;
  }
  function dispatch(cmd, args) {
    var flagRes = dispatchFlagToggle(cmd, args); if (flagRes) return flagRes;
    switch (cmd) {
      case 'ping':            return Promise.resolve({ ok: true, value: statusSnapshot() });
      case 'status':          return Promise.resolve({ ok: true, value: statusSnapshot() });
      case 'config.setChannel':
        cfgSet('channelId', String((args && args.channelId) || '').trim()); applyConfigChange();
        return Promise.resolve({ ok: true, value: { channelId: cfgGet('channelId', '') } });
      case 'config.setMode':
        { var mode = String((args && args.mode) || 'both'); if (mode !== 'mention' && mode !== 'name' && mode !== 'both') mode = 'both'; cfgSet('addressMode', mode); applyConfigChange(); return Promise.resolve({ ok: true, value: { addressMode: mode } }); }
      case 'config.setPrefixes': {
        var list = (args && args.prefixes);
        if (!Array.isArray(list)) return Promise.resolve({ ok: false, reason: 'prefixes must be an array' });
        var clean = [];
        list.forEach(function (p) { p = String(p || '').trim().slice(0, 64); if (p && p !== '!chloe' && clean.indexOf(p) < 0 && clean.length < 64) clean.push(p); });   // re-validate: per-prefix + count caps
        cfgSet('commandPrefixes', clean); patchEngines({ commandPrefixes: clean });
        return Promise.resolve({ ok: true, value: { commandPrefixes: clean } });
      }
      case 'config.setSummonRoles': {   // v0.90.17: role ids whose <@&id> ping summons it (a role ping carries no name, so only listed ids match)
        var rl = (args && args.roleIds);
        if (!Array.isArray(rl)) return Promise.resolve({ ok: false, reason: 'roleIds must be an array' });
        var cleanR = [];
        for (var ri = 0; ri < rl.length && cleanR.length < 16; ri++) {
          var rid = String(rl[ri] || '').trim();
          if (!/^\d{8,32}$/.test(rid)) continue;   // re-validate: Discord snowflakes are digits only
          if (cleanR.indexOf(rid) < 0) cleanR.push(rid);
        }
        cfgSet('botRoleIds', cleanR); patchEngines({ botRoleIds: cleanR });   // LIVE_PATCHABLE: applies without restart
        return Promise.resolve({ ok: true, value: { botRoleIds: cleanR } });
      }
      case 'config.setVolunteerProbability': {   // P14: 0..1 chance a prefilter-passing message reaches the judge (1 = every one)
        var vp = Number(args && args.probability);
        if (!isFinite(vp)) return Promise.resolve({ ok: false, reason: 'probability must be a number 0..1 (1 = always, 0 = never)' });
        vp = Math.max(0, Math.min(1, vp));
        cfgSet('volunteerProbability', vp); patchEngines({ volunteerProbability: vp });
        return Promise.resolve({ ok: true, value: { volunteerProbability: vp } });
      }
      case 'config.setVolunteerWhitelist': {   // P14: array-replace the whitelist-only allowlist (ids validated, 200-cap)
        var vw = (args && args.userIds);
        if (!Array.isArray(vw)) return Promise.resolve({ ok: false, reason: 'userIds must be an array' });
        var cleanV = [];
        for (var vi = 0; vi < vw.length && cleanV.length < 200; vi++) {
          var vid = String(vw[vi] || '').trim();
          if (!/^\d{8,32}$/.test(vid)) continue;
          if (cleanV.indexOf(vid) < 0) cleanV.push(vid);
        }
        cfgSet('volunteerWhitelist', cleanV); patchEngines({ volunteerWhitelist: cleanV });
        return Promise.resolve({ ok: true, value: { volunteerWhitelist: cleanV } });
      }
      case 'config.setLongTextImage': {   // P16: long replies post as a rendered image card ({on, threshold 500..4000})
        var lta = (args && typeof args === 'object') ? args : {};
        var lth = Math.round(Number(lta.threshold));
        if (!isFinite(lth)) lth = 1500;
        var ltv = { on: lta.on !== false, threshold: Math.max(500, Math.min(4000, lth)) };
        cfgSet('longTextImage', ltv); patchEngines({ longTextImage: ltv });
        return Promise.resolve({ ok: true, value: { longTextImage: ltv } });
      }
      case 'config.setJudgeReactions': {   // curated volunteer-reaction allowlist ([] = react-votes disabled, text-only)
        var jr = (args && args.reactions);
        if (!Array.isArray(jr)) return Promise.resolve({ ok: false, reason: 'reactions must be an array' });
        var cleanJ = [];
        for (var ji = 0; ji < jr.length && cleanJ.length < 12; ji++) {
          var jem = String(jr[ji] || '').trim().slice(0, 32);
          if (!jem || cleanJ.indexOf(jem) >= 0) continue;
          if (!/[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(jem) && !/[\u2600-\u27BF\u2B00-\u2BFF\uFE0F]/.test(jem) && !/^<a?:\w+:\d+>$/.test(jem)) continue;   // real emoji (surrogate pair / dingbat / symbol) or custom Discord emoji only
          cleanJ.push(jem);
        }
        cfgSet('judgeReactions', cleanJ); patchEngines({ judgeReactions: cleanJ });
        return Promise.resolve({ ok: true, value: { judgeReactions: cleanJ } });
      }
      case 'config.setLullTiming': {   // Reach out card: silence-filler pace (Discord time — clamps keep it sane, client caps are bypassable)
        var lullP = Math.round(Number(args && args.patienceMs) || 86400000);
        if (!isFinite(lullP)) lullP = 86400000;
        lullP = Math.max(3600000, Math.min(604800000, lullP));          // 1h .. 7d
        var lullG = Math.round(Number(args && args.minGapMs) || 86400000);
        if (!isFinite(lullG)) lullG = 86400000;
        lullG = Math.max(3600000, Math.min(1209600000, lullG));         // 1h .. 14d
        cfgSet('lullPatienceMs', lullP); cfgSet('lullMinGapMs', lullG);
        patchEngines({ lullPatienceMs: lullP, lullMinGapMs: lullG });
        return Promise.resolve({ ok: true, value: { lullPatienceMs: lullP, lullMinGapMs: lullG } });
      }
      case 'config.setCheckinTiming': {   // Reach out card: check-in pace + favorite threshold
        var ciA = Math.round(Number(args && args.absenceMs) || 259200000);
        if (!isFinite(ciA)) ciA = 259200000;
        ciA = Math.max(21600000, Math.min(2592000000, ciA));            // 6h .. 30d
        var ciG = Math.round(Number(args && args.gapMs) || 86400000);
        if (!isFinite(ciG)) ciG = 86400000;
        ciG = Math.max(3600000, Math.min(1209600000, ciG));             // 1h .. 14d
        var ciP = Math.round(Number(args && args.perUserGapMs) || 1209600000);
        if (!isFinite(ciP)) ciP = 1209600000;
        ciP = Math.max(86400000, Math.min(7776000000, ciP));           // 1d .. 90d
        var ciM = Math.round(Number(args && args.minInteractions));
        if (!isFinite(ciM)) ciM = 8;
        ciM = Math.max(1, Math.min(100, ciM));
        cfgSet('checkinAbsenceMs', ciA); cfgSet('checkinGapMs', ciG);
        cfgSet('checkinPerUserGapMs', ciP); cfgSet('checkinMinInteractions', ciM);
        patchEngines({ checkinAbsenceMs: ciA, checkinGapMs: ciG, checkinPerUserGapMs: ciP, checkinMinInteractions: ciM });
        return Promise.resolve({ ok: true, value: { checkinAbsenceMs: ciA, checkinGapMs: ciG, checkinPerUserGapMs: ciP, checkinMinInteractions: ciM } });
      }
      case 'config.setCheckinLists': {   // Reach out card: pinned favorites + proactive blacklist (ids only; moderation untouched)
        var favIn = (args && args.favorites), blkIn = (args && args.blacklist);
        if (favIn != null && !Array.isArray(favIn)) return Promise.resolve({ ok: false, reason: 'favorites must be an array' });
        if (blkIn != null && !Array.isArray(blkIn)) return Promise.resolve({ ok: false, reason: 'blacklist must be an array' });
        function cleanIds(list, fb) {
          var src = Array.isArray(list) ? list : fb, out = [];
          for (var li = 0; li < src.length && out.length < 200; li++) {
            var lid = String(src[li] || '').trim();
            if (!/^\d{8,32}$/.test(lid)) continue;   // re-validate: Discord snowflakes are digits only
            if (out.indexOf(lid) < 0) out.push(lid);
          }
          return out;
        }
        var favClean = cleanIds(favIn, cfgGet('checkinFavorites', []) || []);
        var blkClean = cleanIds(blkIn, cfgGet('checkinBlacklist', []) || []);
        cfgSet('checkinFavorites', favClean); cfgSet('checkinBlacklist', blkClean);
        patchEngines({ checkinFavorites: favClean, checkinBlacklist: blkClean });
        return Promise.resolve({ ok: true, value: { checkinFavorites: favClean, checkinBlacklist: blkClean } });
      }
      case 'mod.pinNotice': {
        var force = !!(args && args.force);
        if (cfgGet('noticePinned', false) && !force) return Promise.resolve({ ok: true, value: { already: true } });
        var nch = chKeyOf(args);
        if (!nch) return Promise.resolve({ ok: false, reason: 'no channel set' });
        var ntext = (args && args.text) ? String(args.text) : 'Heads up: Chloe is a roleplay bot character, not a real person. It reads this channel and remembers regulars so it can chat in character. Mods can adjust or pause it at any time.';
        return transport.sendMessage(nch, ntext).then(function (m) {
          var mid = m && m.id;
          if (!mid) return { ok: false, reason: 'no message id returned' };
          return transport.pinMessage(nch, mid).then(function () {
            cfgSet('noticePinned', true); cfgSet('noticeMsgId', mid); cfgSet('noticeText', ntext);
            return { ok: true, value: { messageId: mid } };
          }, function (e) { return { ok: false, reason: 'posted, but pin failed (Manage Messages permission?): ' + ((e && e.message) || e) }; });
        }, function (e) { return { ok: false, reason: 'post failed: ' + ((e && e.message) || e) }; });
      }
      case 'config.setBeats': {
        var bl = (args && args.beats);
        if (!Array.isArray(bl)) return Promise.resolve({ ok: false, reason: 'beats must be an array' });
        // P15: twin of the engine cron parser (same grammar, numbers only) — canon or null.
        function cronFieldVals(part, lo, hi) {
          var vals = {}, ok = true;
          function add(n) { n = Math.round(n); if (!isFinite(n) || n < lo || n > hi) { ok = false; return; } if (n === 7 && hi === 7) n = 0; vals[n] = true; }
          var segs = String(part == null ? '' : part).split(',');
          if (!segs.length) return null;
          for (var cs = 0; cs < segs.length; cs++) {
            var cseg = segs[cs].trim(), cstep = 1, crange = cseg, csl = cseg.indexOf('/');
            if (!cseg) return null;
            if (csl >= 0) {
              crange = cseg.slice(0, csl); cstep = Number(cseg.slice(csl + 1));
              if (!isFinite(cstep) || Math.floor(cstep) !== cstep || cstep < 1) return null;
            }
            var ca = lo, cb = hi;
            if (crange !== '*') {
              var cdash = crange.indexOf('-');
              if (cdash >= 0) {
                ca = Number(crange.slice(0, cdash)); cb = Number(crange.slice(cdash + 1));
                if (!isFinite(ca) || !isFinite(cb) || Math.floor(ca) !== ca || Math.floor(cb) !== cb || ca > cb) return null;
              } else {
                if (crange === '') return null;
                ca = cb = Number(crange);
                if (!isFinite(ca) || Math.floor(ca) !== ca) return null;
              }
            }
            if (ca < lo || cb > hi) return null;
            for (var cn = ca; cn <= cb; cn += cstep) add(cn);
            if (!ok) return null;
          }
          var cout = Object.keys(vals).map(Number).sort(function (x, y) { return x - y; });
          return cout.length ? cout : null;
        }
        function canonCron(text) {
          var cparts = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
          if (cparts.length !== 5) return null;
          var CR = [{ lo: 0, hi: 59 }, { lo: 0, hi: 23 }, { lo: 1, hi: 31 }, { lo: 1, hi: 12 }, { lo: 0, hi: 7 }];
          var FULL = [60, 24, 31, 12, 7], out = [];
          for (var ci = 0; ci < 5; ci++) {
            if (/[a-zA-Z]/.test(cparts[ci])) return null;
            var cv = cronFieldVals(cparts[ci], CR[ci].lo, CR[ci].hi);
            if (!cv) return null;
            if (ci === 4 && cv.indexOf(7) >= 0) { cv = cv.filter(function (n) { return n !== 7; }); if (cv.indexOf(0) < 0) cv.push(0); cv.sort(function (x, y) { return x - y; }); }
            var clo = CR[ci].lo, chi = (ci === 4 ? 6 : CR[ci].hi), cf;
            if (cv.length >= FULL[ci]) cf = '*';
            else {
              var cd = (cv.length > 1) ? (cv[1] - cv[0]) : 1, cprog = true;
              for (var ck = 2; ck < cv.length; ck++) if (cv[ck] - cv[ck - 1] !== cd) { cprog = false; break; }
              if (!cprog) cf = cv.join(',');
              else if (cv.length === 1) cf = String(cv[0]);
              else if (cd === 1) cf = cv[0] + '-' + cv[cv.length - 1];
              else if (cv[0] === clo && cv[cv.length - 1] + cd > chi) cf = '*/' + cd;
              else cf = cv[0] + '-' + cv[cv.length - 1] + '/' + cd;
            }
            out.push(cf);
          }
          return out.join(' ');
        }
        var cleanB = [];
        bl.forEach(function (b) {
          if (cleanB.length >= 200) return;   // re-validate: array-length cap (client cap is bypassable)
          if (!b || !b.id) return;
          var hasCron = (typeof b.cron === 'string' && b.cron.trim());
          if (hasCron) {   // P15: cron wins over intervalMs; bad cron drops the beat like all bad beats
            var cc = canonCron(b.cron);
            if (!cc) return;
            var oc = { id: String(b.id).slice(0, 80), cron: cc };
            if (Array.isArray(b.texts) && b.texts.length) oc.texts = b.texts.slice(0, 20).map(function (t) { return String(t).slice(0, 2000); });
            else if (b.text) oc.text = String(b.text).slice(0, 2000);
            else if (b.prompt) oc.prompt = String(b.prompt).slice(0, 2000);
            else return;   // a beat with nothing to say is dropped
            if (b.activeWithinMs != null) oc.activeWithinMs = Number(b.activeWithinMs) || 0;
            cleanB.push(oc); return;
          }
          if (!b.intervalMs) return;
          var o = { id: String(b.id).slice(0, 80), intervalMs: Number(b.intervalMs) || 0 };
          if (!o.intervalMs) return;
          if (Array.isArray(b.texts) && b.texts.length) o.texts = b.texts.slice(0, 20).map(function (t) { return String(t).slice(0, 2000); });
          else if (b.text) o.text = String(b.text).slice(0, 2000);
          else if (b.prompt) o.prompt = String(b.prompt).slice(0, 2000);
          else return;   // a beat with nothing to say is dropped
          if (b.activeWithinMs != null) o.activeWithinMs = Number(b.activeWithinMs) || 0;
          cleanB.push(o);
        });
        cfgSet('beats', cleanB); patchEngines({ beats: cleanB });
        return Promise.resolve({ ok: true, value: { count: cleanB.length, beats: cleanB } });
      }
      case 'config.setPersonality': {
        var rawP = (args && args.personality);
        if (rawP == null) { cfgSet('personality', null); return Promise.resolve({ ok: true, value: { personality: null } }); }
        if (typeof rawP !== 'object') return Promise.resolve({ ok: false, reason: 'personality must be an object of 0..1 dials' });
        var DIALS = ['kindness', 'sarcasm', 'curiosity', 'playfulness', 'formality', 'verbosity'];
        var cleanP = {};
        DIALS.forEach(function (k) { if (rawP[k] != null && isFinite(rawP[k])) cleanP[k] = Math.max(0, Math.min(1, Number(rawP[k]))); });
        var prevP = cfgGet('personality', null) || {}; DIALS.forEach(function (k) { if (cleanP[k] == null && prevP[k] != null && isFinite(prevP[k])) cleanP[k] = Math.max(0, Math.min(1, Number(prevP[k]))); });
        cfgSet('personality', cleanP);
        return Promise.resolve({ ok: true, value: { personality: cleanP } });
      }
      case 'config.setCharacter': {
        var nm = (args && args.name != null) ? String(args.name).trim() : null;
        if (!nm) { cfgSet('character', null); applyConfigChange(); return Promise.resolve({ ok: true, value: { character: null } }); }
        var rawAv = String((args && args.avatar) || '').slice(0, 2000);
        var avLow = rawAv.toLowerCase().replace(/^\s+/, '');
        var avOk = rawAv && (avLow.indexOf('http://') === 0 || avLow.indexOf('https://') === 0 || avLow.indexOf('blob:') === 0 || avLow.indexOf('data:image/') === 0) && avLow.indexOf('javascript:') !== 0 && avLow.indexOf('vbscript:') !== 0 && avLow.indexOf('data:text/html') !== 0;
        var ch = { name: nm.slice(0, 80), instruction: String((args && args.instruction) || '').slice(0, 8000), avatar: avOk ? rawAv : '' };   // re-validate: avatar scheme allowlist (a forged setCharacter could carry javascript:/data:text/html)
        cfgSet('character', ch); applyConfigChange();
        return Promise.resolve({ ok: true, value: { character: { name: ch.name } } });
      }
      case 'character.seedMemories': {
        var eS = engineFor(args && args.channelId); if (!eS) return Promise.resolve({ ok: false, reason: 'no channel set' });
        var mems = (args && Array.isArray(args.memories)) ? args.memories : [];
        var who = String((args && args.name) || 'this character');
        if (!mems.length) return Promise.resolve({ ok: true, value: { seeded: 0 } });
        return eS.seedCharacterMemories(who, mems).then(function (n) { return { ok: true, value: { seeded: n } }; });
      }
      case 'persona.get': {
        var eP = engineFor(args && args.channelId); if (!eP) return Promise.resolve({ ok: true, value: null });
        return eP.getPersonaNote().then(function (n) { return { ok: true, value: n }; });
      }
      case 'persona.clear': {
        var eC = engineFor(args && args.channelId); if (!eC) return Promise.resolve({ ok: false, reason: 'no channel set' });
        return eC.clearPersonaNote().then(function () { return { ok: true, value: { cleared: true } }; });
      }
      case 'config.setChannels': {
        var rawC = (args && args.channels);
        if (!Array.isArray(rawC)) return Promise.resolve({ ok: false, reason: 'channels must be an array of channel ids' });
        var cleanC = [], seenC = {};
        rawC.forEach(function (c) { c = String(c || '').trim(); if (/^\d{15,25}$/.test(c) && c !== primaryChannel() && !seenC[c] && cleanC.length < 64) { seenC[c] = 1; cleanC.push(c); } });   // re-validate: Discord snowflake range + count cap (client caps are bypassable via direct postMessage)
        cfgSet('channels', cleanC); applyConfigChange();
        return Promise.resolve({ ok: true, value: { channels: channelList() } });
      }
      case 'config.setAllChannels': {
        // One unified list (UI: a single textarea). First valid id = primary, the rest = extras.
        var rawA = (args && args.channels);
        if (!Array.isArray(rawA)) return Promise.resolve({ ok: false, reason: 'channels must be an array of channel ids' });
        var cleanA = [], seenA = {};
        var dmsetA = {}; declaredDmChannels().forEach(function (d) { dmsetA[d] = 1; });
        rawA.forEach(function (c) { c = String(c || '').trim(); if (/^\d{15,25}$/.test(c) && !seenA[c] && !dmsetA[c] && cleanA.length < 64) { seenA[c] = 1; cleanA.push(c); } });   // snowflake range + count cap; never let a declared DM sit in the public list
        var primary = cleanA[0] || '';
        cfgSet('channelId', primary);
        cfgSet('channels', cleanA.slice(1));
        applyConfigChange();
        return Promise.resolve({ ok: true, value: { channels: channelList(), primary: primary } });
      }
      case 'config.setDmChannels': {
        // The "private DMs" box: channel ids to poll AND treat as DMs (isDM -> the public->DM merge runs).
        var rawD = (args && args.channels);
        if (!Array.isArray(rawD)) return Promise.resolve({ ok: false, reason: 'dmChannels must be an array of channel ids' });
        var cleanD = [], seenD = {};
        rawD.forEach(function (c) { c = String(c || '').trim(); if (/^\d{15,25}$/.test(c) && c !== primaryChannel() && !seenD[c] && cleanD.length < 64) { seenD[c] = 1; cleanD.push(c); } });   // snowflake range + count cap
        cfgSet('dmChannels', cleanD);
        // keep the two boxes mutually exclusive: drop any newly-declared DM from the public extras
        var dmsetD = {}; cleanD.forEach(function (d) { dmsetD[d] = 1; });
        var pub = (cfgGet('channels', []) || []).filter(function (c) { return !dmsetD[String(c).trim()]; });
        cfgSet('channels', pub);
        applyConfigChange();
        return Promise.resolve({ ok: true, value: { dmChannels: cleanD, channels: channelList() } });
      }
      case 'config.setEngageMode': {
        var mode = (args && args.mode);
        if (mode !== 'locked' && mode !== 'normal' && mode !== 'open') return Promise.resolve({ ok: false, reason: 'mode must be locked|normal|open' });
        var emCh = chKeyOf(args);
        if (!emCh) return Promise.resolve({ ok: false, reason: 'no channel set' });
        cfgSet('engageMode:' + emCh, mode);
        // Targeted single-engine patch, NOT patchEngines: a broadcast would leak one
        // channel's mode into every channel (channelLang/setThoughtsFeed precedent).
        var __eM = engines[emCh]; if (__eM && typeof __eM.updateConfig === 'function') { try { __eM.updateConfig({ engageMode: mode }); } catch (eM) {} }
        return Promise.resolve({ ok: true, value: { engageMode: mode, channelId: emCh } });
      }
      case 'config.setChannelLang': {   // v0.90.21: per-channel reply default (null clears to English)
        var chL = chKeyOf(args);
        if (!chL) return Promise.resolve({ ok: false, reason: 'no channel set' });
        var rawL = (args && args.lang != null) ? String(args.lang).trim().toLowerCase() : '';
        if (!rawL || rawL === 'off' || rawL === 'en' || rawL === 'english' || rawL === 'default') {
          GM_deleteValue(NS + 'cfg:channelLang:' + chL);
          var __e0 = engines[chL]; if (__e0 && typeof __e0.updateConfig === 'function') { try { __e0.updateConfig({ channelLang: null }); } catch (e0) {} }
          return Promise.resolve({ ok: true, value: { lang: null, channelId: chL } });
        }
        var __ln = (typeof ChloeT0 !== 'undefined' && ChloeT0.LANG_NAMES) || {};
        if (!__ln[rawL]) return Promise.resolve({ ok: false, reason: 'unknown language code' });
        cfgSet('channelLang:' + chL, rawL);
        // Targeted single-engine patch, NOT patchEngines: a broadcast would leak one channel's
        // language into every channel (the setEngageMode broadcast flaw, deliberately not repeated).
        var __e1 = engines[chL]; if (__e1 && typeof __e1.updateConfig === 'function') { try { __e1.updateConfig({ channelLang: rawL }); } catch (e1) {} }
        return Promise.resolve({ ok: true, value: { lang: rawL, channelId: chL } });
      }
      case 'config.setThoughtsFeed': {   // F1: per-source-channel summary target (lang-vertical mirror; empty clears)
        var chT = chKeyOf(args);
        if (!chT) return Promise.resolve({ ok: false, reason: 'no channel set' });
        var tgt = String((args && args.target) || '').trim();
        if (tgt && !/^\d{15,25}$/.test(tgt)) return Promise.resolve({ ok: false, reason: 'target must be a channel id' });
        if (tgt && channelList().indexOf(tgt) < 0) return Promise.resolve({ ok: false, reason: 'unknown channel ' + tgt });
        if (tgt) cfgSet('thoughtsFeed:' + chT, tgt);
        else GM_deleteValue(NS + 'cfg:thoughtsFeed:' + chT);
        var __et = engines[chT]; if (__et && typeof __et.updateConfig === 'function') { try { __et.updateConfig({ thoughtsFeedTarget: tgt || null }); } catch (eT) {} }
        return Promise.resolve({ ok: true, value: { target: tgt || null, channelId: chT } });
      }
      case 'config.setNewsVoice': {   // F2 voice: user-editable rollup prompt(s) + post template (null clears to default; '' prompt = classic list)
        var vp = (args && ('prompt' in args)) ? args.prompt : undefined;
        var vpp = (args && ('podcastPrompt' in args)) ? args.podcastPrompt : undefined;
        var vt = (args && ('template' in args)) ? args.template : undefined;
        if (vp !== undefined && vp !== null) { vp = String(vp); if (!vp.trim()) vp = ''; if (vp.length > 2000) return Promise.resolve({ ok: false, reason: 'prompt must be ≤2000 chars' }); }
        else if (vp !== undefined) vp = null;
        if (vpp !== undefined && vpp !== null) { vpp = String(vpp); if (!vpp.trim()) vpp = ''; if (vpp.length > 2000) return Promise.resolve({ ok: false, reason: 'podcast prompt must be ≤2000 chars' }); }
        else if (vpp !== undefined) vpp = null;
        if (vt !== undefined && vt !== null) { vt = String(vt); if (vt.length > 500) return Promise.resolve({ ok: false, reason: 'template must be ≤500 chars' }); }
        else if (vt !== undefined) vt = null;
        if (vp !== undefined) cfgSet('newsPrompt', vp);
        if (vpp !== undefined) cfgSet('newsPodcastPrompt', vpp);
        if (vt !== undefined) cfgSet('newsPostTemplate', vt);
        patchEngines({ newsPrompt: cfgGet('newsPrompt', null), newsPodcastPrompt: cfgGet('newsPodcastPrompt', null), newsPostTemplate: cfgGet('newsPostTemplate', null) });
        return Promise.resolve({ ok: true, value: { prompt: cfgGet('newsPrompt', null), podcastPrompt: cfgGet('newsPodcastPrompt', null), template: cfgGet('newsPostTemplate', null) } });
      }
      case 'config.setSocialPrompts': {   // F4: greet/lull/check-in/recap task templates (null clears to default; '' counts as default; engines never read these — brainCall attaches at call time, so no patchEngines)
        var sKeys = ['greetPrompt', 'lullPrompt', 'checkinPrompt', 'recapPrompt'];
        var sVals = [((args && ('greetPrompt' in args)) ? args.greetPrompt : undefined), ((args && ('lullPrompt' in args)) ? args.lullPrompt : undefined), ((args && ('checkinPrompt' in args)) ? args.checkinPrompt : undefined), ((args && ('recapPrompt' in args)) ? args.recapPrompt : undefined)];
        for (var sxi = 0; sxi < 4; sxi++) {
          var sv = sVals[sxi];
          if (sv === undefined) continue;
          if (sv === null) { cfgSet(sKeys[sxi], null); continue; }
          sv = String(sv); if (!sv.trim()) sv = null; else if (sv.length > 2000) return Promise.resolve({ ok: false, reason: sKeys[sxi] + ' must be \u22642000 chars' });
          cfgSet(sKeys[sxi], sv);
        }
        return Promise.resolve({ ok: true, value: { greetPrompt: cfgGet('greetPrompt', null), lullPrompt: cfgGet('lullPrompt', null), checkinPrompt: cfgGet('checkinPrompt', null), recapPrompt: cfgGet('recapPrompt', null) } });
      }
      case 'config.setNewsFeeds': {   // F2: hourly sitemap rollup feeds (global array; engines filter by channelId)
        var chk = validateNewsFeeds(args && args.feeds, channelList());
        if (!chk.ok) return Promise.resolve({ ok: false, reason: chk.reason });
        newsDiscoveredHosts = {};   // site set may have changed — rebuild the chain from scratch
        cfgSet('newsFeeds', chk.feeds);
        patchEngines({ newsFeeds: chk.feeds });
        return Promise.resolve({ ok: true, value: { count: chk.feeds.length, feeds: chk.feeds } });
      }
      case 'config.listNewsQueue': {   // review-queue contents across engines (async store reads; old engines lack the fns)
        var lq = {};
        var lJobs = [];
        eachEngine(function (e, c) {
          if (!e || typeof e.listNewsQueue !== 'function') return;
          lJobs.push(Promise.resolve(e.listNewsQueue()).then(function (r) {
            try { lq[String((r && r.channel) || c)] = (r && r.queue) || []; } catch (eL) {}
          }, function () {}));
        });
        return Promise.all(lJobs).then(function () { return { ok: true, value: { queues: lq, review: !!cfgGet('newsReview', false) } }; });
      }
      case 'config.newsDiag': {   // per-feed last-result + last-run summary across engines (async store reads; old engines lack the fn)
        var nd = {};
        var nJobs = [];
        eachEngine(function (e, c) {
          if (!e || typeof e.newsDiag !== 'function') return;
          nJobs.push(Promise.resolve(e.newsDiag()).then(function (r) {
            try { nd[String((r && r.channel) || c)] = { byFeed: (r && r.byFeed) || {}, lastRun: (r && r.lastRun) || null, queue: (r && r.queue) || 0 }; } catch (eL) {}
          }, function () {}));
        });
        var newsPaused = chanMap(function (c) {
          if (!chanGate(c, 'speak')) return 'Speak is off';
          if (!chanGate(c, 'read')) return 'Read is off';
          if (!(engines[c] && engines[c].isRunning && engines[c].isRunning())) return 'bot is stopped';
          return '';
        });
        return Promise.all(nJobs).then(function () { return { ok: true, value: { diag: nd, paused: newsPaused } }; });
      }
      case 'config.updateNewsQueue': case 'config.regenNewsQueue': case 'config.postNewsQueue': case 'config.dropNewsQueue': {
        var qCh = chKeyOf({ channelId: (args && args.channelId) || '' });
        if (!qCh) return Promise.resolve({ ok: false, reason: 'no channel set' });
        var qe = engines[qCh] || buildEngine(qCh);
        if (!qe) return Promise.resolve({ ok: false, reason: 'no engine for that channel' });
        var qFn = { 'config.updateNewsQueue': 'updateNewsQueue', 'config.regenNewsQueue': 'regenNewsQueue', 'config.postNewsQueue': 'postNewsQueue', 'config.dropNewsQueue': 'dropNewsQueue' }[cmd];
        if (typeof qe[qFn] !== 'function') return Promise.resolve({ ok: false, reason: 'queue needs a current engine' });
        var qArgs = { qid: (args && args.qid) || '' };
        if (args.items !== undefined) qArgs.items = args.items;
        if (args.text !== undefined) qArgs.text = typeof args.text === 'string' ? args.text.slice(0, 1900) : args.text;
        return Promise.resolve(qe[qFn](qArgs)).then(function (r) {
          if (r && r.ok) return { ok: true, value: r.value };
          return { ok: false, reason: (r && r.reason) || 'queue op failed' };
        });
      }
      case 'config.testNewsFeed': {   // dry-run a feed draft for the panel Test button: fetch chain only — no store writes, no posts, no seen-marking
        var tf = (args && args.feed) || {};
        var tsite = String(tf.site || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\/[^\s\/:?#]+(\.[^\s\/:?#]+)+(\/\S*)?$/i.test(tsite)) return Promise.resolve({ ok: false, reason: 'site must be an https root URL or feed URL (e.g. https://kotaku.com or https://example.com/feed.xml)' });
        function twords(arr, cap) {
          if (arr == null) return [];
          if (!Array.isArray(arr)) return null;
          var tout = [];
          for (var ti = 0; ti < arr.length; ti++) {
            var tw = String(arr[ti] == null ? '' : arr[ti]).trim().toLowerCase();
            if (!tw) continue;
            if (tw.length > 40) return null;
            tout.push(tw);
          }
          if (tout.length > cap) return null;
          return tout;
        }
        var tbw = twords(tf.banWords, 50), tac = twords(tf.allowCats, 30), tbc = twords(tf.blockCats, 30);
        if (tbw === null || tac === null || tbc === null) return Promise.resolve({ ok: false, reason: 'filter words must be ≤40 chars (drop ≤50, topics ≤30)' });
        var tmx = Math.max(1, Math.min(10, Math.round(Number(tf.maxItems) || 5)));
        var thost = (tsite.match(/^https?:\/\/([^\/:?#]+)/i) || [])[1];
        if (thost) newsDiscoveredHosts[String(thost).toLowerCase()] = true;   // session-local only, same standing as harvested chain hosts
        var tens = ensureEngines();
        if (!tens.length) return Promise.resolve({ ok: false, reason: 'no channels yet — add a channel first' });
        if (!tens[0] || typeof tens[0].testNewsFeed !== 'function') return Promise.resolve({ ok: false, reason: 'feed test needs a current engine' });
        var tkind = (tf.kind === 'podcast') ? 'podcast' : 'news';
        return tens[0].testNewsFeed({ site: tsite, name: String(tf.name || tsite).slice(0, 60), kind: tkind, banWords: tbw, allowCats: tac, blockCats: tbc, maxItems: tmx }).then(function (tr) {
          if (tr && tr.ok) return { ok: true, value: tr };
          return { ok: false, reason: (tr && tr.reason) || 'test failed' };
        });
      }
      case 'config.runNewsFeedNow': {   // panel Run button: immediate single-feed run (saved or draft config, no save required)
        var rf = (args && args.feed) || {};
        var rsite = String(rf.site || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\/[^\s\/:?#]+(\.[^\s\/:?#]+)+(\/\S*)?$/i.test(rsite)) return Promise.resolve({ ok: false, reason: 'site must be an https root URL or feed URL (e.g. https://kotaku.com or https://example.com/feed.xml)' });
        var rCh = chKeyOf({ channelId: rf.channelId || '' });
        if (!rCh) return Promise.resolve({ ok: false, reason: 'assign a Posts-to channel first — Unassigned sources stay dormant' });
        var re = engines[rCh] || buildEngine(rCh);
        if (!re) return Promise.resolve({ ok: false, reason: 'no engine for that channel' });
        if (typeof re.runNewsFeedNow !== 'function') return Promise.resolve({ ok: false, reason: 'run needs a current engine (Stop + Start the bot to load it)' });
        return Promise.resolve(re.runNewsFeedNow(rf)).then(function (rr) {
          if (rr && rr.ok) return { ok: true, value: rr };
          return { ok: false, reason: (rr && rr.reason) || 'run failed' };
        });
      }
      case 'config.setChannelGate': {   // per-channel speak/read/remember gates (goldfish model)
        var chG = chKeyOf(args);
        if (!chG) return Promise.resolve({ ok: false, reason: 'no channel set' });
        var gt = String((args && args.gate) || '');
        if (gt !== 'speak' && gt !== 'read' && gt !== 'remember') return Promise.resolve({ ok: false, reason: 'gate must be speak|read|remember' });
        var on = !!(args && args.on);
        var gk = 'chanGate:' + chG;
        var cur = cfgGet(gk, null);
        if (!cur || typeof cur !== 'object' || Array.isArray(cur)) cur = {};
        if (on) delete cur[gt]; else cur[gt] = false;
        var left = Object.keys(cur).filter(function (k) { return cur[k] === false; });
        if (!left.length) GM_deleteValue(NS + 'cfg:' + gk); else cfgSet(gk, cur);
        // Targeted single-engine patch, NOT patchEngines (the setEngageMode broadcast flaw).
        var ge = engines[chG];
        if (ge && typeof ge.updateConfig === 'function') {
          try {
            var gp = {};
            gp.chanSpeak = chanGate(chG, 'speak'); gp.chanRead = chanGate(chG, 'read'); gp.chanRemember = chanGate(chG, 'remember');
            ge.updateConfig(gp);
          } catch (eG) {}
        }
        return Promise.resolve({ ok: true, value: { channelId: chG, gates: chanGatesFor(chG) } });
      }
      case 'config.setChannelBackfill': {   // Channels card per-channel pull: re-walk ONLY this channel's history (bounded pages, ingest-only)
        var chB = String((args && args.channelId) || '').trim();
        if (!chB || channelList().indexOf(chB) < 0) return Promise.resolve({ ok: false, reason: 'unknown channel' });
        if (!chanGate(chB, 'remember')) return Promise.resolve({ ok: false, reason: 'turn Remember on for this channel first — goldfish channels keep nothing' });
        GM_deleteValue(NS + 'cfg:backfillDone:' + chB);
        var be = engines[chB] || buildEngine(chB);
        if (!be) return Promise.resolve({ ok: false, reason: 'no engine for that channel' });
        if (typeof be.resetBackfill !== 'function') return Promise.resolve({ ok: false, reason: 'backfill needs a current engine (Stop + Start the bot to load it)' });
        return Promise.resolve(be.resetBackfill()).then(function () {
          cfgSet('backfillArm:' + chB, true);   // B12: arm ONLY this channel — no global re-arm, no sibling fan-out
          return { ok: true, value: { channelId: chB, backfill: true } };
        });
      }
      case 'config.setImageQueue': {
        var n = Math.max(1, Math.min(20, parseInt((args && args.max), 10) || 8));
        cfgSet('imageQueueMax', n); patchEngines({ imageQueueMax: n });
        return Promise.resolve({ ok: true, value: { imageQueueMax: n } });
      }
      case 'config.setAutoModRules': {
        var rules = (args && args.rules);
        if (!Array.isArray(rules)) return Promise.resolve({ ok: false, reason: 'rules must be an array' });
        // G9 twin of engine regexUnsafeNested (wiring is a separate closure):
        // nested-quantifier regexes ((a+)+ and kin) backtrack catastrophically.
        function regexUnsafeNestedTwin(pattern) {
          var s = String(pattern || '');
          var depth = 0, innerQuant = [], escaped = false, inClass = false, prevSig = '';
          for (var i = 0; i < s.length; i++) {
            var ch = s[i];
            if (escaped) { escaped = false; continue; }
            if (ch === '\\') { escaped = true; continue; }
            if (ch === '[' && !inClass) { inClass = true; continue; }
            if (ch === ']' && inClass) { inClass = false; continue; }
            if (inClass) continue;
            var prev = prevSig; prevSig = ch;
            if (ch === '(') { depth++; innerQuant[depth] = false; continue; }
            if (ch === ')') {
              var had = !!innerQuant[depth];
              var nx = s[i + 1];
              if (had && (nx === '+' || nx === '*' || nx === '{')) return true;
              if (depth > 0) depth--;
              continue;
            }
            if ((ch === '+' || ch === '*' || ch === '?') && depth > 0 && prev !== '(') innerQuant[depth] = true;
          }
          return false;
        }
        // R3 twin: param-type spec duplicated from engine.js AUTOMOD_PARAM_TYPES
        // (same ranges/defaults; bad parse → defaults attached, fail-safe enforce).
        var twinSpec = {
          length: { max: { min: 1, max: 4000, def: 500 } },
          caps: { maxAbs: { min: 0, max: 500, def: 50 }, pct: { min: 0, max: 100, def: 60 }, minCount: { min: 0, max: 500, def: 8 }, lower: { min: 0, max: 1, def: 0 } },
          mentions: { max: { min: 1, max: 100, def: 5 } },
          emotes: { max: { min: 1, max: 100, def: 15 } },
          repeat: { minLen: { min: 0, max: 2000, def: 50 }, minUnique: { min: 1, max: 100, def: 3 }, maxReps: { min: 1, max: 100, def: 4 }, minGroup: { min: 1, max: 100, def: 2 } }
        };
        var clean = [];
        rules.forEach(function (r) {
          if (clean.length >= 200) return;   // re-validate: array-length cap
          if (!r || (!r.pattern && !twinSpec[r.type])) return;
          var type = (r.type === 'regex' || r.type === 'confusables' || r.type === 'link' || r.type === 'domain' || r.type === 'sensitive' || twinSpec[r.type]) ? r.type : 'text';
          if (type === 'regex' && regexUnsafeNestedTwin(String(r.pattern || ''))) return;   // G9 twin: nested-quantifier regex goes inert here too (chat add-path refuses loudly; engine skips at enforce time)
          var action = (r.action === 'timeout' || r.action === 'softban' || r.action === 'clear' || r.action === 'warn') ? r.action : 'ignore';  // reversible only ('warn' = escalate)
          var o = { pattern: String(r.pattern).slice(0, 500), type: type, action: action };
          if (twinSpec[type]) {
            var spec = twinSpec[type], prm = {};
            Object.keys(spec).forEach(function (k) { prm[k] = spec[k].def; });
            String(r.pattern || '').split(/[\s,]+/).filter(Boolean).forEach(function (tok) {
              var mm = tok.match(/^([A-Za-z]+)=(-?\d+)$/);
              if (mm && spec[mm[1]]) { var vv = parseInt(mm[2], 10); if (isFinite(vv) && vv >= spec[mm[1]].min && vv <= spec[mm[1]].max) prm[mm[1]] = vv; }
            });
            o.pattern = Object.keys(spec).map(function (k) { return k + '=' + prm[k]; }).join(' ').slice(0, 500);
            o.params = prm;
          }
          if (type === 'sensitive') {
            // P10 twin: same word-list canon as engine parseSensitiveWords
            // (leet fold + word split, no params); no usable words → drop the
            // rule (chat add-path refuses with the remedy instead).
            var swSeen = {}, swl = [];
            // list-mode: @ maps to 'a' unconditionally (same as engine parseSensitiveWords)
            var swNorm = String(r.pattern || '').toLowerCase().replace(/[\u200b-\u200d\ufeff]/g, '');
            var swOut = '';
            for (var swi = 0; swi < swNorm.length; swi++) { var swc = swNorm[swi]; swOut += ({ '4': 'a', '@': 'a', '3': 'e', '1': 'i', '!': 'i', '0': 'o', '7': 't', '+': 't', '5': 's', '$': 's', '8': 'b', '6': 'g', '9': 'g', '2': 'z' }[swc] || swc); }
            swOut.replace(/[^a-z0-9]+/g, ' ').replace(/ +/g, ' ').trim().split(' ').forEach(function (n) {
              if (!n || n.length > 60) return;
              if (!swSeen[n]) { swSeen[n] = 1; swl.push(n); }
            });
            swl = swl.slice(0, 50);
            if (!swl.length) return;
            o.pattern = swl.join(' ').slice(0, 500); o.words = swl;
          }
          if (r.durationMs) o.durationMs = Number(r.durationMs) || undefined;
          if (r.reason) o.reason = String(r.reason).slice(0, 500);
          clean.push(o);
        });
        cfgSet('autoModRules', clean); patchEngines({ autoModRules: clean });
        return Promise.resolve({ ok: true, value: { count: clean.length, rules: clean } });
      }
      // Compatibility for older panels. Tab coordination is disabled.
      case 'bridge.status':
        return Promise.resolve({ ok: true, value: { role: RUN_MODE, tabMode: RUN_MODE, bus: false, poolSize: 0, workers: {}, exactTokens: cfgGet('exactTokens', true), tokenizer: tokLoader.state(), cleanOutput: cfgGet('cleanOutput', true), translate: cfgGet('translate', true) } });
      case 'bridge.activateControl':
        return Promise.resolve({ ok: false, reason: 'Tab coordination is disabled' });
      case 'gateway.status': {   // S1: transport state (token itself never leaves wiring)
        var gss = gateway().status(); gss.hasToken = hasToken();
        return Promise.resolve({ ok: true, value: gss });
      }
      case 'gateway.start': {   // S1: open the socket; refuses loudly with no token
        if (!hasToken()) return Promise.resolve({ ok: false, reason: 'no bot token set — set it from the shell menu first (gateway stays off)' });
        var gs0 = gateway().status();
        if (gs0.state === 'open' || gs0.state === 'connecting') { gs0.hasToken = true; return Promise.resolve({ ok: true, value: gs0, note: 'already ' + gs0.state }); }
        var gs1 = gateway().start(); gs1.hasToken = true;
        return Promise.resolve({ ok: true, value: gs1 });
      }
      case 'gateway.stop': {   // S1: close the socket (idempotent)
        var gs2 = gateway().stop(); gs2.hasToken = hasToken();
        return Promise.resolve({ ok: true, value: gs2 });
      }
      case 'slash.state': {   // S2: descriptor count + review shapes + last register (no secrets)
        return Promise.resolve({ ok: true, value: slashState() });
      }
      case 'slash.register': {   // S2: dry-run by default; confirm:true performs the PUT
        return slashRegister(args || {});
      }
      case 'slash.queue': {   // S3: live INTERACTION_CREATE queue (peek, no consume, no secrets)
        return Promise.resolve({ ok: true, value: slashQueueState() });
      }
      case 'slash.parse': {   // S3: dry-run parse oldest (or by id) → verb + ephemeral + mod decision, no network
        var pid = args && args.id ? String(args.id) : null;
        var gq = gateway();
        var list = (typeof gq.queueList === 'function') ? gq.queueList() : [];
        if (!list.length) return Promise.resolve({ ok: false, reason: 'interaction queue is empty — use a slash command in Discord first (control tab must be open)' });
        var entry = null;
        if (pid) {
          for (var pi = 0; pi < list.length; pi++) if (list[pi] && list[pi].data && String(list[pi].data.id) === pid) entry = list[pi];
          if (!entry) return Promise.resolve({ ok: false, reason: 'no queued interaction with id ' + pid });
        } else entry = list[0];
        var pr = slashParseEntry(entry);
        if (!pr.ok) return Promise.resolve({ ok: false, reason: pr.reason, value: pr.value || null });
        return Promise.resolve({ ok: true, value: pr.value });
      }
      case 'slash.ack': {   // S3: defer oldest (or by id) via type-5 callback; consumes the queue entry
        if (!hasToken()) return Promise.resolve({ ok: false, reason: 'no bot token set — set it from the shell menu first (nothing sent)' });
        var aid = args && args.id ? String(args.id) : null;
        var gq2 = gateway();
        var took = (typeof gq2.queueTake === 'function') ? gq2.queueTake(aid) : null;
        if (!took) {
          var l2 = (typeof gq2.queueList === 'function') ? gq2.queueList() : [];
          if (!l2.length) return Promise.resolve({ ok: false, reason: 'interaction queue is empty — nothing to ack' });
          return Promise.resolve({ ok: false, reason: aid ? ('no queued interaction with id ' + aid) : 'interaction queue is empty' });
        }
        var pa = slashParseInteraction(took.data);
        var eph = false, aname = null, isComp = took.data && took.data.type === 3;
        if (pa.ok) { eph = slashEphemeral(pa.value.name); aname = pa.value.name; }
        else if (isComp) {
          var pac = slashParseComponent(took.data);
          if (pac.ok) { eph = slashEphemeral(pac.value.name); aname = pac.value.name; }
        }
        var deferFn = isComp ? interactionDeferComponent : interactionDefer;
        return deferFn(took.data.id, took.data.token, eph).then(function () {
          pendingSlash[String(took.data.id)] = { at: Date.now(), data: took.data, ephemeral: eph, name: aname };
          trace('slash', 'deferred interaction ' + took.data.id + ' (' + (aname || '?') + (eph ? ', ephemeral' : '') + (isComp ? ', component' : '') + ')');
          return { ok: true, value: { id: String(took.data.id), name: aname, ephemeral: eph, kind: isComp ? 'component' : 'slash' } };
        }, function (e) { return { ok: false, reason: 'defer failed: ' + ((e && e.message) || e) }; });
      }
      case 'slash.respond': {   // S3: dry-run maps oldest (or by id) → verb + would-edit; confirm:true runs + webhook-edits
        var rid = args && args.id ? String(args.id) : null;
        var confirm = !!(args && args.confirm);
        var gq3 = gateway();
        var pend = rid && pendingSlash[rid] ? pendingSlash[rid] : null;
        var srcEntry = null;
        if (pend) srcEntry = { data: pend.data };
        else {
          var l3 = (typeof gq3.queueList === 'function') ? gq3.queueList() : [];
          if (!l3.length && !pend) return Promise.resolve({ ok: false, reason: 'nothing pending — ack an interaction first (slash.ack), then respond' });
          if (rid) {
            for (var ri = 0; ri < l3.length; ri++) if (l3[ri] && l3[ri].data && String(l3[ri].data.id) === rid) srcEntry = l3[ri];
            if (!srcEntry) return Promise.resolve({ ok: false, reason: 'no queued or pending interaction with id ' + rid });
          } else srcEntry = l3[0];
        }
        var prr = slashParseEntry(srcEntry);
        if (!prr.ok) return Promise.resolve({ ok: false, reason: prr.reason, value: prr.value || null });
        var v = prr.value;
        if (!confirm) {
          var dryVal = { id: v.interactionId, cmd: v.cmd, rawArgs: v.rawArgs, ephemeral: v.ephemeral,
              modOnly: v.modOnly, channelId: v.channelId, userId: v.userId,
              note: 'dry run — no callback, no verb run, no webhook edit. Re-run with confirm:true to run + edit.' };
          if (v.kind === 'component') { dryVal.kind = 'component'; dryVal.customId = v.customId; dryVal.messageId = v.messageId; }
          return Promise.resolve({ ok: true, dryRun: true, value: dryVal });
        }
        if (!hasToken()) return Promise.resolve({ ok: false, reason: 'no bot token set — set it from the shell menu first (nothing sent)' });
        // confirm:true — shared defer+run+edit core (v193; same path the gateway auto-responder uses)
        return slashRespondEntry(srcEntry);
      }
      case 'config.setGate': {
        var GKEYS = { emoji: true, pings: false, everyone: false, links: false, channelLinks: false };
        var gk = String((args && args.key) || '');
        if (!(gk in GKEYS)) return Promise.resolve({ ok: false, reason: 'unknown gate "' + gk + '" (emoji, pings, everyone, links, channelLinks)' });
        cfgSet('gate:' + gk, !!(args && args.on));
        return Promise.resolve({ ok: true, value: { key: gk, on: !!(args && args.on) } });
      }
      case 'config.setModlogCats': {   // P11: single-category modlog toggle (panel Mod-log checkboxes; null/absent = all on)
        var __mk = String((args && args.key) || '');
        if (['member', 'config', 'reports', 'safety', 'audit', 'admin'].indexOf(__mk) < 0) return Promise.resolve({ ok: false, reason: 'unknown modlog category "' + __mk + '" (member, config, reports, safety, audit, admin)' });
        var __mon = !!(args && args.on);
        var __cur = cfgGet('modlogCats', null);
        var __mlc = {};
        ['member', 'config', 'reports', 'safety', 'audit', 'admin'].forEach(function (c) { __mlc[c] = !__cur || __cur[c] !== false; });
        __mlc[__mk] = __mon;
        cfgSet('modlogCats', __mlc); patchEngines({ modlogCats: __mlc });
        return Promise.resolve({ ok: true, value: { key: __mk, on: __mon, modlogCats: __mlc } });
      }
      case 'config.setRequireReason': {   // R1: reason-required gate (panel Moderation checkbox; default off)
        if (!args || typeof args.on !== 'boolean') return Promise.resolve({ ok: false, reason: 'requireReason must be a boolean' });
        var __rr = args.on;
        cfgSet('requireReason', __rr); patchEngines({ requireReason: __rr });
        return Promise.resolve({ ok: true, value: { requireReason: __rr } });
      }
      case 'warn.setCfg': {   // R2: warnings config (panel Warnings card + chat warnings knobs; strict patch)
        var eW = engineFor(args && args.channelId); if (!eW) return Promise.resolve({ ok: false, reason: 'no channel' });
        var rW = eW.setWarnCfg((args && args.patch) || {});
        if (!rW.ok) return Promise.resolve(rW);
        cfgSet('warnCfg', rW.value.warnCfg); patchEngines({ warnCfg: rW.value.warnCfg });
        return Promise.resolve({ ok: true, value: { warnCfg: rW.value.warnCfg } });
      }
      case 'warn.actions': {   // R2: per-channel threshold list/add/del (store-direct, no cfg fan-out)
        var eW2 = engineFor(args && args.channelId); if (!eW2) return Promise.resolve({ ok: false, reason: 'no channel' });
        var opW = String((args && args.op) || 'list').toLowerCase();
        if (opW === 'add') return eW2.addWarnAction({ points: args && args.points, action: args && args.action, durationMs: (args && args.durationMs) != null ? args.durationMs : null });
        if (opW === 'del' || opW === 'delete' || opW === 'remove') return eW2.delWarnAction(args && args.n);
        return eW2.getWarnActions();
      }
      case 'warn.list': {   // R2: read-only Warnings card payload (warnCfg + actions, + summary when userId given)
        var eW3 = engineFor(args && args.channelId); if (!eW3) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eW3.getWarnActions().then(function (arW) {
          var payloadW = { warnCfg: (typeof eW3.warnCfgState === 'function' ? eW3.warnCfgState() : null), actions: (arW && arW.ok && Array.isArray(arW.value)) ? arW.value : [] };
          if (args && args.userId) return eW3.warnSummary(String(args.userId)).then(function (wsW) { payloadW.summary = wsW; return { ok: true, value: payloadW }; });
          return { ok: true, value: payloadW };
        });
      }
      case 'config.setAntiRaid': {   // R3: anti-raid config (panel card + chat antiraid knobs; strict patch)
        var eA = engineFor(args && args.channelId); if (!eA) return Promise.resolve({ ok: false, reason: 'no channel' });
        var rA = eA.setAntiRaid((args && args.patch) || {});
        if (!rA.ok) return Promise.resolve(rA);
        cfgSet('antiRaid', rA.value.antiRaid); patchEngines({ antiRaid: rA.value.antiRaid });
        return Promise.resolve({ ok: true, value: { antiRaid: rA.value.antiRaid } });
      }
      case 'antiraid.get': {   // R3: read-only anti-raid card payload (config + active tempbans)
        var eA2 = engineFor(args && args.channelId); if (!eA2) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eA2.tempbanSummary().then(function (tl) {
          return { ok: true, value: { antiRaid: (typeof eA2.antiRaidState === 'function' ? eA2.antiRaidState() : null), tempbans: tl || [] } };
        });
      }
      case 'clean.run': {   // R3: clean / clean preview through the same engine path as chat
        var eC = engineFor(args && args.channelId); if (!eC) return Promise.resolve({ ok: false, reason: 'no channel' });
        var rawC = String((args && args.rawArgs) || '').trim();
        var botsC = !!(args && args.bots);
        var tidC = (args && args.targetId) ? String(args.targetId) : null;
        if (tidC && botsC) return Promise.resolve({ ok: false, reason: 'pick a user or bots, not both' });
        var prC = eC.parseCleanArgs(rawC);
        if (!prC.ok) return Promise.resolve(prC);
        prC.spec.bots = botsC;
        if (tidC) prC.spec.targetId = tidC;
        return eC.runClean({ spec: prC.spec, preview: !!(args && args.preview), byModId: 'panel' });
      }
      case 'alias.list': {   // R4: read-only alias map + count echo (panel Skills/alias UI; chat uses `alias`)
        var eAl = engineFor(args && args.channelId); if (!eAl) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eAl.getAliases().then(function (ar) {
          var map = (ar && ar.ok && ar.value) ? ar.value : {};
          return { ok: true, value: { aliases: map, count: Object.keys(map).length } };
        });
      }
      case 'alias.add': {   // R4: panel alias add (same guards as chat; byModId panel)
        var eAa = engineFor(args && args.channelId); if (!eAa) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eAa.addAlias(args && args.name, args && args.expansion, 'panel').then(function (r) {
          if (!r.ok) return r;
          return eAa.getAliases().then(function (ar) { return { ok: true, value: { alias: r.value, count: Object.keys((ar && ar.ok && ar.value) || {}).length } }; });
        });
      }
      case 'alias.del': {   // R4: panel alias del
        var eAd = engineFor(args && args.channelId); if (!eAd) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eAd.delAlias(args && args.name, 'panel');
      }
      case 'skillgate.get': {   // R4: read-only Skills tile payload (gates + custom records + builtin disabled + beats echo)
        var eSg = engineFor(args && args.channelId); if (!eSg) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eSg.getSkillGates().then(function (gr) {
          var gates = (gr && gr.ok && gr.value) ? gr.value : { skills: {}, groups: {} };
          return eSg.getSkills().then(function (custom) {
            return eSg.beatsListAck().then(function (bl) {
              return { ok: true, value: { gates: gates, custom: custom || [], beats: (bl && bl.ok) ? bl.value : '' } };
            });
          });
        });
      }
      case 'skillgate.set': {   // R4: panel skill-gate mutations (op: enable|mode|group|gate; same guards as chat)
        var eSs = engineFor(args && args.channelId); if (!eSs) return Promise.resolve({ ok: false, reason: 'no channel' });
        var opS = String((args && args.op) || '').toLowerCase();
        if (opS === 'enable') return eSs.setSkillEnabled(args && args.name, !!(args && args.on), 'panel');
        if (opS === 'mode') return eSs.setSkillMode(args && args.name, args && args.mode, 'panel');
        if (opS === 'group') return eSs.setSkillGroup(args && args.name, args && args.group, 'panel');
        if (opS === 'gate') return eSs.setGroupGate(args && args.group, args && args.kind, args && args.id, !!(args && args.add), 'panel');
        return Promise.resolve({ ok: false, reason: 'op must be enable|mode|group|gate' });
      }
      case 'beats.run': {   // R4: panel Run-Now (mark-due; next poll fires through the existing path)
        var eBr = engineFor(args && args.channelId); if (!eBr) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eBr.runBeatNow(args && args.id);
      }
      case 'switch.get': {   // R7: read-only switch payload (front + log + voice; panel People tile)
        var eSw = engineFor(args && args.channelId); if (!eSw) return Promise.resolve({ ok: false, reason: 'no channel' });
        return eSw.getSwitch().then(function (st) {
          return { ok: true, value: { front: st.front, log: (st.log || []).slice(-10).reverse(), voice: st.voice, logTotal: (st.log || []).length } };
        });
      }
      case 'config.setTimeAware':
        { var taW = !!(args && args.on); cfgSet('timeAware', taW);
          if (args && args.offsetMins != null && isFinite(args.offsetMins)) cfgSet('timezoneOffsetMins', Math.max(-840, Math.min(840, Math.round(args.offsetMins))));
          patchEngines({ timeAware: taW, timezoneOffsetMins: cfgGet('timezoneOffsetMins', 0) }); return Promise.resolve({ ok: true, value: { timeAware: taW, timezoneOffsetMins: cfgGet('timezoneOffsetMins', 0) } }); }
      case 'config.setUserLang':
        { var ulE = engineFor(args && args.channelId); if (!ulE) return Promise.resolve({ ok: false, reason: 'no channel' }); return ulE.setUserLang(args && args.id, (args && args.lang) || null).then(function (v) { return { ok: true, value: { lang: v } }; }); }
      case 'config.setDeviceTime':
        { var dtn = !!(args && args.on); cfgSet('deviceTime', dtn); if (!dtn) semInjectDrop('devicetime'); return Promise.resolve({ ok: true, value: { deviceTime: dtn } }); }   // not in LIVE_PATCHABLE: read fresh at use; the real effect is the 'devicetime' injection + deviceClock
      case 'config.setDeviceClock':
        { var dc = (args && args.clock) ? args.clock : null; var dcVal = dc ? { time: String(dc.time || ''), date: String(dc.date || ''), tz: String(dc.tz || ''), at: Date.now() } : null; if (dcVal) GM_setValue(NS + 'deviceClock', dcVal); else GM_deleteValue(NS + 'deviceClock'); patchEngines({ deviceClock: dcVal }); return Promise.resolve({ ok: true, value: { set: !!dc } }); }
      case 'config.setSemanticInjection':
        { var sid = String((args && args.id) || '').trim(); if (!sid) return Promise.resolve({ ok: false, reason: 'id required' });
          var txt = String((args && args.text) || '').trim().slice(0, 4000); if (!txt) { semInjectDrop(sid); patchEngines({ semanticInjections: semInjectList() }); return Promise.resolve({ ok: true, value: { id: sid, cleared: true } }); }   // re-validate: cap opNote/injection length (prompt-injection surface, client cap bypassable)
          semInjectUpsert({ id: sid, text: txt, priority: (args && args.priority) || null, ttlMs: ((args && args.ttlMs) > 0 ? args.ttlMs : null), at: Date.now() });
          patchEngines({ semanticInjections: semInjectList() }); return Promise.resolve({ ok: true, value: { id: sid } }); }
      case 'config.clearSemanticInjection':
        { var cid = String((args && args.id) || '').trim(); if (cid) semInjectDrop(cid); patchEngines({ semanticInjections: semInjectList() }); return Promise.resolve({ ok: true, value: { id: cid, cleared: true } }); }
      case 'config.setSemanticRecall':
        { var srn = !!(args && args.on); cfgSet('semanticRecall', srn); if (srn) embedLoader.preload(cfgGet('embedModel','Xenova/bge-small-en-v1.5')); patchEngines({ semanticRecall: srn }); return Promise.resolve({ ok: true, value: { semanticRecall: srn, embedder: embedLoader.state() } }); }
      case 'config.setExactTokens':
        { var etn = !!(args && args.on); cfgSet('exactTokens', etn); if (etn) tokLoader.preload(); patchEngines({ exactTokens: etn }); return Promise.resolve({ ok: true, value: { exactTokens: etn, tokenizer: tokLoader.state() } }); }
      case 'work.get':
        { var ew = engineFor(args && args.channelId); if (!ew) return Promise.resolve({ ok: true, value: null }); return ew.workLoad().then(function (w) { return { ok: true, value: w }; }); }
      case 'config.setProcRules': {
        // Validate + clean: [{ emoji, mode, minutes }] -> [{ emoji, mode (sanitized later by the
        // engine), durationMs }]. Hard caps here so malformed panel input can't smuggle anything in.
        var raw = (args && Array.isArray(args.rules)) ? args.rules : null;
        if (!raw) return Promise.resolve({ ok: false, reason: 'rules must be a JSON array' });
        var cleanPR = [];
        for (var pi = 0; pi < raw.length && cleanPR.length < 12; pi++) {
          var o = raw[pi]; if (!o || typeof o !== 'object') continue;
          var em = String(o.emoji || '').trim();
          var mode = String(o.mode || '').replace(/\s+/g, ' ').trim().slice(0, 100);
          var mins = Math.round(Number(o.minutes != null ? o.minutes : 60));
          if (!em || em.length > 8 || !mode) continue;            // a unicode emoji, not custom <:name:id>
          if (!(mins >= 1)) mins = 60;
          cleanPR.push({ emoji: em, mode: mode, durationMs: Math.min(mins, 1440) * 60000 });
        }
        cfgSet('procRules', cleanPR); patchEngines({ procRules: cleanPR });
        return Promise.resolve({ ok: true, value: { count: cleanPR.length, rules: cleanPR.map(function (r) { return { emoji: r.emoji, mode: r.mode, minutes: Math.round(r.durationMs / 60000) }; }) } });
      }
      case 'dm.open': {
        var duid = String((args && args.userId) || '').trim();
        if (!/^\d+$/.test(duid)) return Promise.resolve({ ok: false, reason: 'a numeric user id is required' });
        return transport.openDM(duid).then(function (dmId) {
          if (!dmId) return { ok: false, reason: 'could not open a DM (the bot must share a server with the user, and the user must allow DMs)' };
          recordDMSession(dmId, duid, (args && args.name) || '');
          if (cfgGet('dmReplies', true)) startDmEngine(dmId);   // v189: targeted start (was full stop/rebuild of every engine)
          var greeting = (args && args.message);
          if (greeting) return transport.sendMessage(dmId, String(greeting)).then(function () { return { ok: true, value: { dmChannelId: dmId, sent: true } }; }, function (e) { return { ok: true, value: { dmChannelId: dmId, sent: false, sendError: dmOpenErrReason(e) } }; });   // v186: DM opened but greeting refused (50007 DMs-closed etc.) — say so, don't fail the open
          return { ok: true, value: { dmChannelId: dmId } };
        }, function (e) { return { ok: false, reason: 'openDM failed: ' + (e && e.message) }; });
      }
      case 'dm.list':
        return Promise.resolve({ ok: true, value: { dmReplies: !!cfgGet('dmReplies', true), sessions: dmSessions(), declared: declaredDmChannels() } });   // v184: +declared (People DM list renders declared from status; sessions here carry owner names)
      case 'dm.forget': {
        var fch = String((args && args.dmChannelId) || '').trim();
        var s = dmSessions(); if (fch && s[fch]) { delete s[fch]; cfgSet('dmSessions', s); applyConfigChange(); }
        return Promise.resolve({ ok: true, value: { sessions: dmSessions() } });
      }
      case 'config.setPoolSize':
      case 'bridge.spawn':
      case 'bridge.shutdown':
        return Promise.resolve({ ok: false, reason: 'Tab coordination is disabled' });
      case 'diag':
        { var snap = statusSnapshot(); try { if (snap && snap.operatorNote) snap.operatorNote = scrubPII(snap.operatorNote); } catch (e) {} console.log('[chloe] diag', snap); return Promise.resolve({ ok: true, value: snap }); }   // scrub any PII the operator may have pasted into the note
      case 'diag.discord': return Promise.resolve({ ok: true, value: postSnapshot() });
      case 'diag.trace':
        { var tr = traceRing.slice().concat([{ t: Date.now(), tag: 'discord', msg: JSON.stringify(postSnapshot()) }, { t: Date.now(), tag: 'link', msg: 'control-link: last=' + (linkStats.lastCmd || 'none') + ' ' + (linkStats.lastOutcome || '') + (linkStats.lastMs != null ? ' ' + linkStats.lastMs + 'ms' : '') + (linkStats.inflight ? (' | inflight=' + linkStats.inflight.cmd) : '') + ' | counts=' + JSON.stringify(linkStats.counts) }]);
          // Defense-in-depth: redact PII from every trace line before it leaves the engine (errBrief already keeps HTTP
          // bodies code-only, but a future trace could carry an IP/email/locale — this is the last gate before clipboard).
          var scrubbed = tr.map(function (e) { return { t: e.t, tag: e.tag, msg: scrubPII(e.msg) }; });
          return Promise.resolve({ ok: true, value: scrubbed }); }
      case 'diag.errors':
        { var errs7065 = errRing.slice().concat([{ t: Date.now(), tag: 'link', msg: 'control-link: last=' + (linkStats.lastCmd || 'none') + ' ' + (linkStats.lastOutcome || '') + (linkStats.lastMs != null ? ' ' + linkStats.lastMs + 'ms' : '') + (linkStats.inflight ? (' | inflight=' + linkStats.inflight.cmd) : '') + ' | counts=' + JSON.stringify(linkStats.counts) }]);
          var scrubbedErrs = errs7065.map(function (e) { return { t: e.t, tag: e.tag, msg: scrubPII(e.msg) }; });
          return Promise.resolve({ ok: true, value: scrubbedErrs }); }
      case 'token.prompt':    promptToken(); return Promise.resolve({ ok: true, value: { hasToken: hasToken() } });
      case 'token.validate':  return validate();
      case 'start':           return startEngines();   // v194: re-validates a missing bot identity first (factory-reset fallout fix)
      case 'stop':            eachEngine(function (e) { e.stop(); }); cfgSet('autoResume', false); return Promise.resolve({ ok: true, value: statusSnapshot() });
      case 'poll.once':       { var e2 = engineFor(args && args.channelId); if (!e2) return Promise.resolve({ ok: false, reason: 'no channel set' }); var pk = 'poll:' + (args && args.channelId); if (pollInflight[pk]) return pollInflight[pk].then(function (s) { return { ok: true, value: s, coalesced: true }; }); var pp = e2.pollOnce(); pollInflight[pk] = pp; return pp.then(function (s) { delete pollInflight[pk]; return { ok: true, value: s }; }, function (err) { delete pollInflight[pk]; return { ok: false, reason: (err && err.message) || 'poll failed' }; }); }
      case 'roster.get':      { var e3 = engineFor(args && args.channelId); if (!e3) return Promise.resolve({ ok: true, value: [] }); return e3.getRoster().then(function (r) { return { ok: true, value: r }; }); }
      case 'memory.get':        { var em1 = engineFor(args && args.channelId); if (!em1) return Promise.resolve({ ok: false, reason: 'no channel' }); return em1.getMemory(args && args.id).then(function (v) { return { ok: true, value: v }; }); }
      case 'memory.editFact':   { var em2 = engineFor(args && args.channelId); if (!em2) return Promise.resolve({ ok: false, reason: 'no channel' }); return em2.editFact(args && args.id, args && args.factId, { text: args && args.text, importance: args && args.importance }).then(function (v) { return v ? { ok: true, value: v } : { ok: false, reason: 'not found' }; }); }
      case 'memory.deleteFact': { var em3 = engineFor(args && args.channelId); if (!em3) return Promise.resolve({ ok: false, reason: 'no channel' }); return em3.deleteFact(args && args.id, args && args.factId).then(function (v) { return v ? { ok: true, value: v } : { ok: false, reason: 'not found' }; }); }
      case 'memory.addFact':    { var em4 = engineFor(args && args.channelId); if (!em4) return Promise.resolve({ ok: false, reason: 'no channel' }); return em4.addUserFact(args && args.id, args && args.text, args && args.importance, args && args.name).then(function (v) { return v ? { ok: true, value: v } : { ok: false, reason: 'empty or failed' }; }); }
      case 'memory.editInsight':{ var em5 = engineFor(args && args.channelId); if (!em5) return Promise.resolve({ ok: false, reason: 'no channel' }); return em5.editInsight(args && args.id, args && args.insId, args && args.text).then(function (v) { return v ? { ok: true, value: v } : { ok: false, reason: 'not found' }; }); }
      case 'memory.deleteInsight':{ var em6 = engineFor(args && args.channelId); if (!em6) return Promise.resolve({ ok: false, reason: 'no channel' }); return em6.deleteInsight(args && args.id, args && args.insId).then(function (v) { return v ? { ok: true, value: v } : { ok: false, reason: 'not found' }; }); }
      case 'context.excise':    { var ex1 = engineFor(args && args.channelId); if (!ex1) return Promise.resolve({ ok: false, reason: 'no channel' }); return ex1.exciseMessage(args && args.msgId).then(function (v) { return { ok: true, value: v }; }); }
      case 'context.exciseLast':{ var ex2 = engineFor(args && args.channelId); if (!ex2) return Promise.resolve({ ok: false, reason: 'no channel' }); return ex2.exciseLastFromUser(args && args.id, args && args.n).then(function (v) { return { ok: true, value: v }; }); }
      case 'ring.get':        { var e4 = engineFor(args && args.channelId); if (!e4) return Promise.resolve({ ok: true, value: [] }); return e4.getSpeakerRing().then(function (r) { return { ok: true, value: r }; }); }
      case 'reset':           return resetState(true).then(function () { return { ok: true }; });
      case 'factory-reset':   return factoryReset();
      case 'storage.report':  return storageReport();
      case 'storage.gc':      return storageGc(String((args && args.action) || ''), args || {});
      case 'agent.protocol': {   // v177: MCP-style tools/list analogue — the live verb catalogue from any channel engine (contract is channel-wide)
        var apEngines = ensureEngines(); var ap0 = apEngines[0];
        if (!ap0 || typeof ap0.agentProtocol !== 'function') return Promise.resolve({ ok: false, reason: 'no live engine — start Chloe first' });
        var ap = ap0.agentProtocol(); ap.bundleVersion = VERSION; ap.channels = apEngines.length;
        return Promise.resolve({ ok: true, value: ap });
      }
      case 'agent.events': {   // v177: merged agent-bus rings across channels (verb/counts only — engines never put message text on the bus)
        var aeLim = Math.max(1, Math.min(500, Number((args && args.limit) || 200)));
        var aeAll = [];
        channelList().forEach(function (cc) { var en = engines[cc]; if (en && typeof en.agentEvents === 'function') en.agentEvents(0, 500).forEach(function (ev) { ev.channel = cc; aeAll.push(ev); }); });
        aeAll.sort(function (x, y) { return (x.at || 0) - (y.at || 0) || (x.seq || 0) - (y.seq || 0); });
        return Promise.resolve({ ok: true, value: aeAll.slice(-aeLim) });
      }
      case 'bgtask.list': {   // v178 panel inspector (operator tab): per-channel background jobs, channel-tagged
        var blAll = [];
        return Promise.all(channelList().map(function (cc) {
          var en = engines[cc];
          if (!en || typeof en.bgTaskList !== 'function') return Promise.resolve(null);
          return en.bgTaskList().then(function (r) { (r.list || []).forEach(function (t) { t.channelId = cc; blAll.push(t); }); }, function () {});
        })).then(function () { return { ok: true, value: blAll }; });
      }
      case 'bgtask.step': { var bsEng = engineFor(args && args.channelId); if (!bsEng) return Promise.resolve({ ok: false, reason: 'no engine for channel' }); return Promise.resolve(bsEng.processBgTasks()).then(function (v) { return { ok: true, value: v }; }); }   // v178: advance one poll-step now (Threedog-style advance-time)
      case 'bgtask.cancel': { var bcEng = engineFor(args && args.channelId); if (!bcEng) return Promise.resolve({ ok: false, reason: 'no engine for channel' }); return Promise.resolve(bcEng.cancelBgTask(String((args && args.id) || ''), null, true)).then(function (v) { return { ok: !!(v && v.ok), value: v }; }); }   // v178: operator override (control tab only)
      case 'export-state':    // v176: async now — the IndexedDB doc store rides along (newest 5000 docs); IDB unavailable degrades to the classic GM-only export, never blocks it
        try {
          var snap0 = exportState();
          return DOC_STORE_IDB.listAll(5000).then(function (docs) {
            snap0.docs = docs;
            return DOC_STORE_IDB.countAll().then(function (tot) {
              snap0._docsTotal = tot;
              if (tot > docs.length) snap0._docsTruncated = true;
              return { ok: true, value: snap0 };
            }, function () { return { ok: true, value: snap0 }; });
          }, function () { return { ok: true, value: snap0 }; });
        } catch (eX) { return Promise.resolve({ ok: false, reason: 'export failed: ' + ((eX && eX.message) || eX) }); }
      case 'import-state':    return importState(args && args.data);
      // ---- T3 moderation: trusted (panel) actions + mod-list management ----
      case 'mod.action': {
        var act = String((args && args.action) || '');
        if (act === 'permaban') return Promise.resolve({ ok: false, reason: 'unimplemented (T4; irreversible purge requires a confirm in the trusted surface)' });
        var e5 = engineFor(args && args.channelId); if (!e5) return Promise.resolve({ ok: false, reason: 'no channel set' });
        return e5.applyModAction(act, String((args && args.id) || ''), { durationMs: args && args.durationMs, reason: args && args.reason, byModId: 'panel' });
      }
      case 'mod.listMods': return Promise.resolve({ ok: true, value: cfgGet('modList', []) });
      case 'mod.listBanned': {
        // Merge banned users across ALL channel engines (blocklist is per-store).
        var lbEngs = ensureEngines();
        if (!lbEngs.length) return Promise.resolve({ ok: true, value: [] });
        return Promise.all(lbEngs.map(function (eng) { return eng.listBlocked(); })).then(function (allBl) {
          var seen = {}, rows = [];
          allBl.forEach(function (bl) {
            Object.keys((bl && bl.ids) || {}).forEach(function (id) {
              if (!seen[id]) {
                seen[id] = true;
                var meta = bl.ids[id] || {};
                rows.push({ id: id, name: meta.name || id, reason: meta.reason || '', at: meta.at || null, by: meta.by || null });
              }
            });
          });
          rows.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
          return { ok: true, value: rows };
        });
      }
      case 'mod.unban': {
        var ubId = String((args && args.id) || '').trim();
        var ubName = String((args && args.name) || ubId);
        if (!ubId) return Promise.resolve({ ok: false, reason: 'no target id' });
        // Unblock across ALL channel engines — the blocklist is per-store (per channel),
        // so a ban on any channel must be lifted everywhere to fully unblock the user.
        var ubEngs = ensureEngines(); if (!ubEngs.length) return Promise.resolve({ ok: false, reason: 'no channels' });
        return Promise.all(ubEngs.map(function (eng) {
          return eng.unblockUser({ id: ubId, name: ubName });
        })).then(function (results) {
          var any = results.some(function (r) { return r && r.ok; });
          var e9 = engineFor(args && args.channelId) || ubEngs[0];
          if (any) e9.appendModLog({ action: 'unban', targetId: ubId, name: ubName, byModId: 'panel', reason: 'panel unban', at: Date.now() }).catch(function (e) { traceErr('mod', 'unban modlog append failed (' + ((e && e.message) || e) + ')'); });
          return { ok: true, value: { id: ubId, name: ubName, removedFrom: results.filter(function(r){return r&&r.ok;}).length } };
        });
      }
      case 'mod.addMod': {
        var idA = String((args && args.id) || '').trim(); if (!/^\d{15,25}$/.test(idA)) return Promise.resolve({ ok: false, reason: 'mod id must be a Discord user id' });
        var listA0 = cfgGet('modList', []); if (!Array.isArray(listA0)) listA0 = [];
        var isNewA = listA0.indexOf(idA) < 0;
        var listA = listA0.slice(); if (isNewA) listA.push(idA); cfgSet('modList', listA); patchEngines({ modList: listA });
        if (!isNewA) return Promise.resolve({ ok: true, value: listA });   // no mutation, nothing to undo
        // A8: record the add so undo can mechanically remove exactly this id.
        // A failed/absent undo target never fails the add itself.
        var addDone = Promise.resolve({ ok: true, value: listA });
        try {
          var eMA = engineFor((args && args.channelId) || primaryChannel());
          if (eMA && typeof eMA.pushUndoEntry === 'function') addDone = eMA.pushUndoEntry({ kind: 'modlist-add', targetId: idA.slice(0, 32), name: idA.slice(0, 64), by: 'panel', summary: 'added mod ' + idA.slice(0, 64), inverse: { id: idA } }).then(function () { return { ok: true, value: listA }; }, function () { return { ok: true, value: listA }; });
        } catch (eMAU) {}
        return addDone;
      }
      case 'mod.removeMod': {
        var idR = String((args && args.id) || '').trim();
        var listR0 = cfgGet('modList', []); if (!Array.isArray(listR0)) listR0 = [];
        var wasThereR = listR0.indexOf(idR) >= 0;
        var listR = listR0.filter(function (x) { return x !== idR; }); cfgSet('modList', listR); patchEngines({ modList: listR });
        if (!wasThereR) return Promise.resolve({ ok: true, value: listR });   // no mutation, nothing to undo
        // A8: record the removal so undo can mechanically restore exactly this id.
        var remDone = Promise.resolve({ ok: true, value: listR });
        try {
          var eMR = engineFor((args && args.channelId) || primaryChannel());
          if (eMR && typeof eMR.pushUndoEntry === 'function') remDone = eMR.pushUndoEntry({ kind: 'modlist-remove', targetId: idR.slice(0, 32), name: idR.slice(0, 64), by: 'panel', summary: 'removed mod ' + idR.slice(0, 64), inverse: { id: idR } }).then(function () { return { ok: true, value: listR }; }, function () { return { ok: true, value: listR }; });
        } catch (eMRU) {}
        return remDone;
      }
      case 'mod.modlog': {
        var e6 = engineFor(args && args.channelId); if (!e6) return Promise.resolve({ ok: true, value: [] });
        return e6.getModLog().then(function (l) { return { ok: true, value: l }; });
      }
      case 'mod.verifyLog': {
        // A3: tamper-evident check over the channel modlog (read-only).
        var eV = engineFor(args && args.channelId); if (!eV) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eV.verifyModLog !== 'function') return Promise.resolve({ ok: true, value: { ok: true, chained: 0, preChain: 0, legacy: true } });
        return eV.verifyModLog().then(function (v) { return { ok: true, value: v }; });
      }
      // ---- A2: import dry-run + quarantine ----------------------------------
      // Rule/behavior sets (beats, autoModRules, procRules) never direct-write
      // on import — they ride the quarantine stash until a mod releases them.
      case 'import-preview': {
        return Promise.resolve(previewImport(args && args.data));
      }
      case 'quarantine-release': {
        var qkind = String((args && args.kind) || 'all').toLowerCase();
        var stash = quarantineStash();
        if (!stash) return Promise.resolve({ ok: false, reason: 'nothing held for review' });
        var qks = (qkind === 'all' || qkind === 'kind') ? ['beats', 'autoModRules', 'procRules']
          : (['beats', 'autoModRules', 'procRules'].indexOf(qkind) >= 0 ? [qkind] : null);
        if (!qks) return Promise.resolve({ ok: false, reason: 'unknown set "' + qkind + '" (beats, autoModRules, procRules, all)' });
        // A8: snapshot priors + released sets BEFORE the setters overwrite live cfg.
        var qPriors = {}, qRelSnap = {};
        qks.forEach(function (k) {
          if (!Array.isArray(stash[k]) || !stash[k].length) return;
          qRelSnap[k] = stash[k].slice();
          var qpv = cfgGet(k, null);
          qPriors[k] = Array.isArray(qpv) ? qpv.slice() : null;
        });
        var chainQR = Promise.resolve({ released: [], failed: [] });
        qks.forEach(function (k) {
          if (!Array.isArray(stash[k]) || !stash[k].length) return;
          chainQR = chainQR.then(function (acc) {
            var cmd = k === 'beats' ? 'config.setBeats' : (k === 'autoModRules' ? 'config.setAutoModRules' : 'config.setProcRules');
            var a = {}; a[k === 'beats' ? 'beats' : 'rules'] = stash[k];
            return dispatch(cmd, a).then(function (r) {
              if (r && r.ok) { delete stash[k]; acc.released.push(k); }
              else acc.failed.push(k);
              return acc;
            });
          });
        });
        return chainQR.then(function (acc) {
          try {
            var left = ['beats', 'autoModRules', 'procRules'].filter(function (k) { return Array.isArray(stash[k]); });
            if (left.length) GM_setValue(NS + QUARANTINE_STORE_KEY, stash);
            else GM_deleteValue(NS + QUARANTINE_STORE_KEY);
          } catch (eQ) {}
          if (acc.failed.length) return { ok: false, reason: 'release failed validation for: ' + acc.failed.join(', ') };
          bLog('[chloe] quarantine released: ' + (acc.released.join(', ') || 'nothing held'));
          var qRes = { ok: true, value: { released: acc.released, remaining: quarantineSummary() } };
          if (!acc.released.length) return qRes;
          // A8: record the release so undo can restore priors + re-hold the sets.
          // A failed/absent undo target never fails the release itself.
          var qRel = {}, qBef = {};
          acc.released.forEach(function (k) { if (qRelSnap[k]) qRel[k] = qRelSnap[k]; if (Object.prototype.hasOwnProperty.call(qPriors, k)) qBef[k] = qPriors[k]; });
          try {
            var eQR = engineFor(primaryChannel());
            if (eQR && typeof eQR.pushUndoEntry === 'function') return eQR.pushUndoEntry({ kind: 'quarantine-release', by: 'panel', summary: 'released ' + acc.released.join(', ') + ' from quarantine', inverse: { released: qRel, before: qBef } }).then(function () { return qRes; }, function () { return qRes; });
          } catch (eQRP) {}
          return qRes;
        });
      }
      case 'quarantine-drop': {
        var qd = String((args && args.kind) || 'all').toLowerCase();
        var stashD = quarantineStash();
        if (!stashD) return Promise.resolve({ ok: false, reason: 'nothing held for review' });
        if (qd !== 'all' && ['beats', 'autoModRules', 'procRules'].indexOf(qd) < 0) return Promise.resolve({ ok: false, reason: 'unknown set "' + qd + '" (beats, autoModRules, procRules, all)' });
        var droppedQ = [];
        // A8: snapshot the condemned sets BEFORE deleting (undo re-holds them).
        var qDropSnap = {};
        (qd === 'all' ? ['beats', 'autoModRules', 'procRules'] : [qd]).forEach(function (k) {
          if (Array.isArray(stashD[k])) { droppedQ.push(k + ' (' + stashD[k].length + ')'); qDropSnap[k] = stashD[k].slice(); delete stashD[k]; }
        });
        try {
          var leftD = ['beats', 'autoModRules', 'procRules'].filter(function (k) { return Array.isArray(stashD[k]); });
          if (leftD.length) GM_setValue(NS + QUARANTINE_STORE_KEY, stashD);
          else GM_deleteValue(NS + QUARANTINE_STORE_KEY);
        } catch (eQD) {}
        bLog('[chloe] quarantine dropped: ' + (droppedQ.join(', ') || 'nothing held'));
        var qdRes = Promise.resolve({ ok: true, value: { dropped: droppedQ, remaining: quarantineSummary() } });
        if (!droppedQ.length) return qdRes;
        // A8: record the drop so undo can re-hold the destroyed sets.
        try {
          var eQD2 = engineFor(primaryChannel());
          if (eQD2 && typeof eQD2.pushUndoEntry === 'function') qdRes = eQD2.pushUndoEntry({ kind: 'quarantine-drop', by: 'panel', summary: 'dropped ' + droppedQ.join(', ') + ' from quarantine', inverse: { dropped: qDropSnap } }).then(function () { return { ok: true, value: { dropped: droppedQ, remaining: quarantineSummary() } }; }, function () { return { ok: true, value: { dropped: droppedQ, remaining: quarantineSummary() } }; });
        } catch (eQDP) {}
        return qdRes;
      }
      // ---- A1/A4: actuation policy + approvals --------------------------------
      case 'config.setActPolicy': {
        var pol = String((args && args.policy) || '').toLowerCase();
        if (pol !== 'allow' && pol !== 'ask' && pol !== 'deny') return Promise.resolve({ ok: false, reason: 'policy must be allow|ask|deny' });
        var polBefore = cfgGet('actPolicy', 'allow');
        polBefore = (polBefore === 'ask' || polBefore === 'deny') ? polBefore : 'allow';
        cfgSet('actPolicy', pol); patchEngines({ actPolicy: pol });
        // A6: the panel path records its own undo entry (the engine can't see wiring-side cfgSets).
        try {
          var eP = engineFor((args && args.channelId) || primaryChannel());
          if (eP && typeof eP.pushUndoEntry === 'function') eP.pushUndoEntry({ kind: 'policy', by: 'panel', summary: 'policy ' + polBefore + ' -> ' + pol, inverse: { before: polBefore, after: pol } });
        } catch (ePU) {}
        bLog('[chloe] actuation policy: ' + pol + (pol === 'ask' ? ' (autonomous beats/check-ins/lull will hold for approval)' : pol === 'deny' ? ' (no proactive output)' : ' (proactive output fires freely)'));
        return Promise.resolve({ ok: true, value: { actPolicy: pol } });
      }
      case 'act.approve': {
        var eA = engineFor(args && args.channelId); if (!eA) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eA.approveAct !== 'function') return Promise.resolve({ ok: false, reason: 'approvals need the latest engine — reload the panel and Stop+Start the bot' });
        var alwaysA = !!(args && args.always);
        return eA.approveAct((args && args.id) || 'all', alwaysA, 'panel').then(function (r) {
          if (!r.approved.length) return { ok: false, reason: 'nothing held' + ((args && args.id && args.id !== 'all') ? ' with that id' : '') };
          // merge always-grants into cfg (dedupe identical action+resource+scope)
          if (r.grants && r.grants.length) {
            var cur = cfgGet('actGrants', []); if (!Array.isArray(cur)) cur = [];
            r.grants.forEach(function (g) {
              if (!cur.some(function (e) { return e && e.action === g.action && e.resource === g.resource && e.scope === g.scope; })) cur.push(g);
            });
            cfgSet('actGrants', cur); patchEngines({ actGrants: cur });
          }
          return { ok: true, value: { approved: r.approved, classes: r.classes, granted: (r.grants || []).length } };
        });
      }
      case 'act.dismiss': {
        var eD = engineFor(args && args.channelId); if (!eD) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eD.dismissAct !== 'function') return Promise.resolve({ ok: false, reason: 'approvals need the latest engine — reload the panel and Stop+Start the bot' });
        return eD.dismissAct((args && args.id) || 'all', 'panel').then(function (r) {
          if (!r.dismissed.length) return { ok: false, reason: 'nothing held' };
          return { ok: true, value: { dismissed: r.dismissed } };
        });
      }
      case 'act.revokeGrant': {
        var ra = String((args && args.action) || '').toLowerCase();
        var rr = String((args && args.resource) || '');
        var curG = cfgGet('actGrants', []); if (!Array.isArray(curG)) curG = [];
        var kept = curG.filter(function (g) { return !(g && g.action === ra && (rr === '*' || g.resource === rr)); });
        if (kept.length === curG.length) return Promise.resolve({ ok: false, reason: 'no matching grant' });
        var removed = curG.filter(function (g) { return g && g.action === ra && (rr === '*' || g.resource === rr); });
        cfgSet('actGrants', kept); patchEngines({ actGrants: kept });
        // A6: record the revocation so undo can restore the exact grants.
        try {
          var eR = engineFor((args && args.channelId) || primaryChannel());
          if (eR && typeof eR.pushUndoEntry === 'function') eR.pushUndoEntry({ kind: 'grant-remove', by: 'panel', summary: 'revoked ' + removed.length + ' grant(s) (' + ra + ' @ ' + rr + ')', inverse: { grants: removed } });
        } catch (eRU) {}
        bLog('[chloe] grant revoked: ' + ra + ' @ ' + rr);
        return Promise.resolve({ ok: true, value: { revoked: curG.length - kept.length } });
      }
      case 'act.why': {
        var eW = engineFor(args && args.channelId); if (!eW) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eW.actWhy !== 'function') return Promise.resolve({ ok: false, reason: 'why-silent needs the latest engine — reload the panel and Stop+Start the bot' });
        return eW.actWhy().then(function (w) { return { ok: true, value: w }; });
      }
      case 'act.whatif': {
        var pW = String((args && args.policy) || '').toLowerCase();
        if (pW !== 'allow' && pW !== 'ask' && pW !== 'deny') return Promise.resolve({ ok: false, reason: 'policy must be allow|ask|deny' });
        var eX = engineFor(args && args.channelId); if (!eX) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eX.actWhatIf !== 'function') return Promise.resolve({ ok: false, reason: 'what-if needs the latest engine — reload the panel and Stop+Start the bot' });
        return eX.actWhatIf(pW).then(function (r) { return { ok: r.ok !== false, value: r }; });
      }
      // ---- Skills v2 (bundle v63): panel = trusted mods, so run passes mod:true ----
      case 'skills.list': {
        var eSL = engineFor(args && args.channelId); if (!eSL) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eSL.listSkillCatalog !== 'function') return Promise.resolve({ ok: false, reason: 'skills need the latest engine — reload the panel and Stop+Start the bot' });
        return eSL.listSkillCatalog().then(function (cat) { return { ok: true, value: cat }; });
      }
      case 'skills.run': {
        var eSR = engineFor(args && args.channelId); if (!eSR) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eSR.runSkill !== 'function') return Promise.resolve({ ok: false, reason: 'skills need the latest engine — reload the panel and Stop+Start the bot' });
        var sref = String((args && args.name) || '').trim();
        if (!sref) return Promise.resolve({ ok: false, reason: 'a skill name is required' });
        return eSR.runSkill(sref, String((args && args.input) || ''), { authorId: 'panel', authorName: 'panel', mod: true }).then(function (r) {
          return r.ok ? { ok: true, value: { ack: r.ack } } : { ok: false, reason: r.reason };
        });
      }
      case 'skill.add': {
        var eSA = engineFor(args && args.channelId); if (!eSA) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eSA.addSkill !== 'function') return Promise.resolve({ ok: false, reason: 'skills need the latest engine — reload the panel and Stop+Start the bot' });
        return eSA.addSkill(String((args && args.name) || ''), String((args && args.triggers) || ''), String((args && args.text) || ''), 'panel').then(function (r) {
          return r.ok ? { ok: true, value: r.value } : { ok: false, reason: r.reason };
        });
      }
      case 'skill.drop': {
        var eSD = engineFor(args && args.channelId); if (!eSD) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eSD.dropSkill !== 'function') return Promise.resolve({ ok: false, reason: 'skills need the latest engine — reload the panel and Stop+Start the bot' });
        return eSD.dropSkill(String((args && args.name) || '')).then(function (n) {
          return n ? { ok: true, value: { dropped: n } } : { ok: false, reason: 'no skill with that name' };
        });
      }
      // ---- A6/A7: undo + clearance ----------------------------------------------
      // Undo pops the channel stack engine-side; global side-effects (policy/grants/
      // modList) come back as persist descriptors the queen applies here.
      case 'act.undo': {
        var eU = engineFor(args && args.channelId); if (!eU) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eU.undoLastApplied !== 'function') return Promise.resolve({ ok: false, reason: 'undo needs the latest engine — reload the panel and Stop+Start the bot' });
        return eU.undoLastApplied().then(function (r) {
          if (!r.ok) return { ok: false, reason: r.reason };
          if (r.persist) {
            if (r.persist.actPolicy !== undefined) { var __up = (r.persist.actPolicy === 'ask' || r.persist.actPolicy === 'deny') ? r.persist.actPolicy : 'allow'; cfgSet('actPolicy', __up); patchEngines({ actPolicy: __up }); }
            if (r.persist.actGrants !== undefined) { cfgSet('actGrants', r.persist.actGrants); patchEngines({ actGrants: r.persist.actGrants }); }
            if (r.persist.modList !== undefined) { var __um = cleanModListIds(r.persist.modList); cfgSet('modList', __um); patchEngines({ modList: __um }); }
            // A8: quarantine-release undo — restore live sets + re-hold the released ones.
            ['beats', 'autoModRules', 'procRules'].forEach(function (qk) {
              if (r.persist[qk] !== undefined) {
                if (r.persist[qk] == null) { try { GM_deleteValue(NS + 'cfg:' + qk); } catch (eQB) {} }
                else cfgSet(qk, r.persist[qk]);
                var __pe = {}; __pe[qk] = r.persist[qk]; patchEngines(__pe);
              }
            });
            if (r.persist.restash !== undefined) restashQuarantine(r.persist.restash);
          }
          bLog('[chloe] undid: ' + r.summary);
          return { ok: true, value: { undone: r.summary } };
        });
      }
      case 'clearance.get': {
        var eC = engineFor(args && args.channelId); if (!eC) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eC.clearanceOf !== 'function') return Promise.resolve({ ok: false, reason: 'clearance needs the latest engine — reload the panel and Stop+Start the bot' });
        return eC.clearanceOf(String((args && args.id) || '')).then(function (t) { return { ok: true, value: t }; });
      }
      case 'clearance.elevate': {
        var eE = engineFor(args && args.channelId); if (!eE) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eE.elevateUser !== 'function') return Promise.resolve({ ok: false, reason: 'clearance needs the latest engine — reload the panel and Stop+Start the bot' });
        return eE.elevateUser(String((args && args.id) || ''), String((args && args.name) || ''), 'panel', {}).then(function (r) {
          if (!r.ok) return { ok: false, reason: r.reason };
          if (r.persist && r.persist.modList !== undefined) { var __em = cleanModListIds(r.persist.modList); cfgSet('modList', __em); patchEngines({ modList: __em }); }
          bLog('[chloe] elevated ' + (String((args && args.name) || '') || String((args && args.id) || '')) + ' to ' + r.tier);
          return { ok: true, value: { tier: r.tier } };
        });
      }
      case 'clearance.demote': {
        var eM = engineFor(args && args.channelId); if (!eM) return Promise.resolve({ ok: false, reason: 'no channel set' });
        if (typeof eM.demoteUser !== 'function') return Promise.resolve({ ok: false, reason: 'clearance needs the latest engine — reload the panel and Stop+Start the bot' });
        return eM.demoteUser(String((args && args.id) || ''), 'panel', {}).then(function (r) {
          if (!r.ok) return { ok: false, reason: r.reason };
          if (r.persist && r.persist.modList !== undefined) { var __dm = cleanModListIds(r.persist.modList); cfgSet('modList', __dm); patchEngines({ modList: __dm }); }
          bLog('[chloe] demoted ' + (String((args && args.name) || '') || String((args && args.id) || '')) + ' to ' + r.tier);
          return { ok: true, value: { tier: r.tier } };
        });
      }
      // T4 logging helper: console.log + pushEvent so messages appear in BOTH the browser console
      // and the panel feed (classified as MODERATION by the [chloe.T4] prefix).
      // T4: Discord ban + local prune. Local prune (block + purge) always runs whether or not the
      // Discord server ban succeeds — so the operator always gets a clean local state. A failed or
      // unavailable Discord ban is logged but never blocks the purge.
      case 'mod.permaban': {
        var pid = String((args && args.id) || '').trim();
        if (!/^\d{15,25}$/.test(pid)) return Promise.resolve({ ok: false, reason: 'target must be a Discord user id' });
        var pname = String((args && args.name) || pid);
        var preason = (args && args.reason) || 'Chloe permaban';
        if (!pid) return Promise.resolve({ ok: false, reason: 'no target' });
        var e7 = engineFor(args && args.channelId); if (!e7) return Promise.resolve({ ok: false, reason: 'no channel set' });
        var sure = false;
        try { sure = window.confirm('PRUNE "' + pname + '"?\n\nThis permanently blocks their user ID and deletes everything Chloe remembers about them. This cannot be undone.'); } catch (e) { sure = false; }
        if (!sure) { bLog('[chloe.T4] prune of ' + pname + ' cancelled'); return Promise.resolve({ ok: false, reason: 'cancelled' }); }
        // Local prune only: block the user ID + purge memory.
        // Discord server-level ban intentionally disabled. To re-enable, see ROADMAP.md v0.76.9.
        return e7.blockUser({ id: pid, name: pname, reason: preason, byModId: 'panel' }).then(function () {
          return e7.purge(pid, { targetName: pname });
        }).then(function (pr) {
          if (!pr || !pr.ok) { bLog('[chloe.T4] PURGE NOT VERIFIED for ' + pname + ': ' + (pr && pr.reason)); return { ok: false, reason: (pr && pr.reason) || 'purge failed' }; }
          return e7.appendModLog({ action: 'local-prune', targetId: pid, name: pname, byModId: 'panel', reason: preason, at: Date.now() }).then(function () {
            bLog('[chloe.T4] prune complete for ' + pname + ' (blocked + purged)');
            return { ok: true, value: { purged: true, verified: true, name: pname } };
          });
        });
      }
      case 'rescue':
        { brainMeter.reset(); var rN = 0, rAcks = 0, rCards = 0; var rJobs = [];
          eachEngine(function (e) { try { if (e && typeof e.rescueStuck === 'function') { var rR = e.rescueStuck('manual rescue from the panel'); rN++; if (rR && typeof rR.then === 'function') rJobs.push(Promise.resolve(rR).then(function (rv) { try { var vv = rv && rv.value; if (vv) { rAcks += (vv.sweptAcks || 0); rCards += (vv.sweptCards || 0); } } catch (eA) {} }, function () {})); } } catch (rE) { traceErr('rescue', 'engine rescue failed (' + ((rE && rE.message) || rE) + ')'); } });
          trace('rescue', 'manual rescue: brain breaker reset, ' + rN + ' engine(s) cleared');
          if (!rJobs.length) return Promise.resolve({ ok: true, value: { engines: rN } });
          return Promise.all(rJobs).then(function () { return { ok: true, value: { engines: rN, sweptAcks: rAcks, sweptCards: rCards } }; }); }
      default:                return Promise.resolve({ ok: false, reason: 'unknown command: ' + cmd });
    }
  }
  function onPanelEvent(ev) {
    var d = ev.data;
    if (!d || d.__chloe !== 1) return;
    if (!ORIGIN_OK.test(ev.origin)) { trace('link', 'rejected chloe-shaped message from disallowed origin ' + ev.origin); return; }
    // capture/refresh the control page window so the engine can call its brain
    if (!pageSource) trace('link', 'control page connected from ' + ev.origin);
    pageSource = ev.source; pageOrigin = ev.origin;
    if (d.kind === 'callres') { var cb = callPending.get(d.nonce); if (cb) { callPending.delete(d.nonce); cb(d); } return; }
    if (d.kind !== 'req') return;
    var nonce = d.nonce, source = ev.source, origin = ev.origin;
    // The page now fans a request out to several candidate frames so it reaches us regardless of
    // embed topology. If more than one copy reaches this listener, handle the FIRST and drop the
    // rest SILENTLY — sending a second (e.g. {ok:true,value:null}) reply could win the race on the
    // page and clobber the real result (this broke Validate Token: res.value was null).
    if (nonce) {
      if (seenReqNonces.has(nonce)) return;   // duplicate fan-out copy: ignore, the first copy replies
      seenReqNonces.add(nonce);
      if (seenReqNonces.size > 400) { var it = seenReqNonces.values().next(); if (!it.done) seenReqNonces.delete(it.value); }
    }
    var linkAt = Date.now(); linkStats.inflight = { cmd: d.cmd, at: linkAt };
    linkStats.counts[d.cmd] = (linkStats.counts[d.cmd] || 0) + 1;
    Promise.resolve().then(function () { return dispatch(d.cmd, d.args); })
      .then(function (res) { res = res || { ok: false, reason: 'no result' }; res.__chloe = 1; res.kind = 'res'; res.nonce = nonce; var ms = Date.now() - linkAt; var out = (res && res.ok) ? 'replied-ok' : 'replied-fail'; linkStats.lastCmd = d.cmd; linkStats.lastAt = linkAt; linkStats.lastMs = ms; linkStats.lastOutcome = out; linkStats.inflight = null; linkTraceSlow(d.cmd, ms, out); sendRes(source, origin, res); })
      .catch(function (err) { var ms2 = Date.now() - linkAt; linkStats.lastCmd = d.cmd; linkStats.lastAt = linkAt; linkStats.lastMs = ms2; linkStats.lastOutcome = 'replied-error'; linkStats.inflight = null; linkTraceSlow(d.cmd, ms2, 'replied-error'); traceErr('dispatch', '"' + d.cmd + '" failed: ' + String(err && err.message || err)); sendRes(source, origin, { __chloe: 1, kind: 'res', nonce: nonce, ok: false, reason: String(err && err.message || err) }); });
  }

  function onTabPageHide(ev) { if (!ev.persisted) shutdown(); }
  try { window.addEventListener('pagehide', onTabPageHide); } catch (e) {}
  helloTimer = setInterval(function () { try { pushEvent('hello', { version: VERSION, role: RUN_MODE, at: Date.now(), running: (function () { try { var es = ensureEngines(); for (var i = 0; i < es.length; i++) { if (es[i].isRunning && es[i].isRunning()) return true; } return false; } catch (e) { return null; } })(), link: linkSnapshot() }); } catch (e) {} }, 15000);
  // ---- menu (fallback / token entry; token must be set in the trusted surface) --------
  function promptToken() {
    var t = prompt('Paste the BOT token (Developer Portal > Bot). Stored in this browser only.');
    if (t == null) return; t = t.trim(); cfgSet('token', t);
    var s = tokenShape(t); bLog('[chloe] token saved — shape: ' + JSON.stringify(s));
    if (s.placeholder || s.parts !== 3) bLog('[chloe] WARNING: does not look like a bot token (expect ~70+ chars, 3 dot-parts).');
  }
  function resetState(silent) {
    if (!silent && !confirm('Reset state (cursor, roster, ring, stuck reactions) for ALL channels? Token is NOT touched.')) return Promise.resolve();
    var chain = Promise.resolve();
    channelList().forEach(function (ch) {
      var pfx = prefixFor(ch), st = makeStore(pfx);
      chain = chain.then(function () {
        return st.listIndex().then(function (ids) {
          (ids || []).forEach(function (id) { GM_deleteValue(NS + pfx + 'u:' + id); });
          // clear archived ("historical friend") users too, via their index
          var archIdx = []; try { var aj = JSON.parse(GM_getValue(NS + pfx + 'arch:index:' + ch, '[]')) || []; archIdx = Array.isArray(aj) ? aj : []; } catch (e) {}
          archIdx.forEach(function (id) { GM_deleteValue(NS + pfx + 'arch:' + ch + ':u:' + id); });
          // every per-channel state key (kept in sync with the engine's *_KEY set) so a reset is a true clean slate.
          // NOTE: pending-reply/runlock/poll/procmode are operational, not memory — a reset must not
          // resurrect a reply, keep a dead run-lock, or leave a poll/mode behind. Memory keys
          // (consolidate/chansum/epi/affect/work/delib/goals/persona/ethereal) are intentionally kept.
          // aipass: + thoughtcard:cmd/feed are intentionally kept too (F4 verdict): the ledger
          // re-records on the next pass (a stale `!chloe timers` line until then is cosmetic) and
          // kept card pointers avoid orphaning the live Discord card — dangle-safe anyway via 404→fresh.
          ['cursor:' + ch, 'roster:index', 'speaker:ring:' + ch, 'rhythm:' + ch, 'mood:' + ch,
           'intent:' + ch, 'reminders:' + ch, 'afk:' + ch, 'highlights:' + ch, 'quotes:' + ch, 'karma:' + ch, 'starboard:' + ch, 'reports:' + ch, 'counting:' + ch, 'giveaway:' + ch, 'tempban:' + ch, 'ticket:' + ch, 'quip:' + ch, 'blather:' + ch, 'airlock:' + ch, 'reacttally:' + ch, 'watch:' + ch, 'alias:' + ch, 'skillgate:' + ch, 'switch:' + ch,   // R4: alias map + skill gates reset with the channel
           'quarantine:afk:' + ch, 'quarantine:highlights:' + ch, 'quarantine:quotes:' + ch, 'quarantine:karma:' + ch, 'quarantine:starboard:' + ch, 'quarantine:reports:' + ch, 'quarantine:counting:' + ch, 'quarantine:giveaway:' + ch, 'quarantine:ticket:' + ch, 'quarantine:quip:' + ch, 'quarantine:blather:' + ch, 'quarantine:airlock:' + ch, 'quarantine:watch:' + ch,
           'quarantine:alias:' + ch, 'quarantine:skillgate:' + ch,   // R4: quarantine blobs are transient diagnostics, never kept
           'abuse:' + ch,
           'lull:' + ch, 'checkins:' + ch, 'beats:lastrun:' + ch, 'selfintents:' + ch, 'ownlines:' + ch, 'feedback:' + ch, 'todos:' + ch, 'skills:' + ch, 'arch:index:' + ch,
           'games:' + ch, 'wordle:' + ch, 'wordlestats:' + ch,
           'pendingact:' + ch, 'approveonce:' + ch, 'actsnooze:' + ch, 'actlog:' + ch,
           'undostack:' + ch,
           'pending-reply:' + ch, 'runlock:' + ch, 'poll:' + ch, 'procmode:' + ch,
           'modlog', 'backfill:' + ch, 'blocklist'].forEach(function (k) { GM_deleteValue(NS + pfx + k); });
          GM_deleteValue(NS + 'cfg:backfillDone:' + ch);
          GM_deleteValue(NS + 'cfg:backfillArm:' + ch);   // B12: a reset clears pending per-channel pulls too
        });
      });
    });
    return chain.then(function () { eachEngine(function (e) { e.stop(); }); engines = {}; lastPoll = null; bLog('[chloe] state reset for all channels.'); });
  }
  // ---- factory reset (wipes EVERYTHING including cfg, keeps token by default) ----------
  function factoryReset() {
    // Capture the channel list BEFORE anything is wiped: the cfg wipe below removes
    // channels/dmChannels/channelId, after which channelList() returns primary-only
    // and non-primary per-channel keys would survive the reset (L2 wipe-ordering hole).
    var frChannels = channelList();
    // First do the standard state reset (partitions, cursors, rings...)
    return resetState(true).then(function () {
      // v176: the IndexedDB doc store is NOT GM storage — a factory reset must wipe it explicitly
      // (Reset state deliberately keeps memory, docs included; factory reset keeps nothing but the token).
      return DOC_STORE_IDB.clearAll().then(function (n) {
        bLog('[chloe] factory reset: cleared ' + n + ' saved doc(s) from the IndexedDB doc store.');
      }, function (e) {
        bLog('[chloe] factory reset: doc-store clear failed (' + ((e && e.message) || e) + ') — IndexedDB unavailable here.');
      });
    }).then(function () {
      // Then wipe all cfg keys except the token (keeps the bot connected).
      // R6 rotate-45: this used to be a private second copy of BACKUP_CFG_KEYS
      // (they had already drifted by 7 legacy/notice keys); now it derives from
      // the single source of truth plus the reset-only extras, so the two can
      // never drift apart — same wiped set as before, verified headless.
      var keep = ['token', 'botUserId', 'botName'];   // v194: + bot identity (public, derivable from the token) — wiping it started the engines deaf to @mentions
      var allCfg = BACKUP_CFG_KEYS.concat(['noticeMsgId', 'noticePinned', 'gateEmoji', 'gatePings', 'gateEveryone', 'gateLinks', 'gateChannelLinks']);
      allCfg.forEach(function (k) {
        if (keep.indexOf(k) < 0) GM_deleteValue(NS + 'cfg:' + k);
      });
      // Wipe top-level non-cfg keys (seminject, deviceClock, guildId cache, bus token, queen lease)
      GM_deleteValue(NS + 'seminject:map');
      GM_deleteValue(NS + 'deviceClock');
      GM_deleteValue(NS + 'blocklist');   // primary channel blocklist (prefix '')
      // guildId: keys are per-channel — wipe them all via the captured pre-wipe list
      frChannels.forEach(function (ch) { GM_deleteValue(NS + 'guildId:' + ch); });
      // Per-channel keys (v0.90.21 — same hole as export: exact-name lists can't enumerate
      // per-channel suffixes, so a reset left stale engageMode:<id> behind).
      frChannels.forEach(function (ch) { GM_deleteValue(NS + 'cfg:engageMode:' + ch); GM_deleteValue(NS + 'cfg:channelLang:' + ch); GM_deleteValue(NS + 'cfg:thoughtsFeed:' + ch); GM_deleteValue(NS + 'cfg:chanGate:' + ch); });
      eachEngine(function (e) { e.stop(); }); engines = {}; lastPoll = null;
      bLog('[chloe] factory reset complete — all state and config cleared (token + bot identity kept).');
      return { ok: true };
    });
  }

  // ---- storage report + GC (v172): what lives in GM storage, grouped, plus the
  // explicit cleanup actions the panel's Storage & cleanup card drives. The report
  // enumerates via GM_listValues when available (Tampermonkey) and falls back to the
  // known per-channel key sets otherwise. Sizes are approximate (JSON-encoded bytes).
  function storageGroupOf(s) {
    if (s.indexOf('cfg:') === 0) return 'Settings (cfg)';
    if (s.indexOf('arch:') === 0) return 'Archived user records + archive indexes';
    if (s.indexOf(':u:') >= 0 || s.indexOf('u:') === 0) return 'User records (hot roster)';
    if (s.indexOf('linkcache:') >= 0) return 'Link caches (metadata only — no image bytes)';
    if (s.indexOf('news:') >= 0) return 'News state + queues';
    if (s.indexOf('modlog') >= 0) return 'Mod logs';
    if (s.indexOf('roster:index') >= 0) return 'Indexes';
    return 'Other channel/ephemeral state';
  }
  function storageByteLen(v) {
    try { if (typeof v === 'string') return v.length; var j = JSON.stringify(v); return j ? j.length : 0; } catch (e) { return 0; }
  }
  function storageReport() {
    var groups = {}, totalKeys = 0, totalBytes = 0, listed = false;
    function add(key) {
      var s = String(key); if (s.indexOf(NS) !== 0) return;
      var v = null; try { v = GM_getValue(s, null); } catch (e) {}
      if (v == null) return;
      var g = storageGroupOf(s.slice(NS.length)), b = storageByteLen(v);
      if (!groups[g]) groups[g] = { name: g, keys: 0, bytes: 0 };
      groups[g].keys++; groups[g].bytes += b; totalKeys++; totalBytes += b;
    }
    try {
      if (typeof GM_listValues === 'function') { var ks = GM_listValues(); if (Array.isArray(ks) && ks.length) { listed = true; ks.forEach(add); } }
    } catch (e) {}
    if (!listed) {   // fallback: known keys per channel + roster/archive index contents
      channelList().forEach(function (ch) {
        var pfx = prefixFor(ch);
        [pfx + 'roster:index', pfx + 'arch:index:' + ch, pfx + 'linkcache:' + ch, pfx + 'news:' + ch, pfx + 'modlog', pfx + 'cursor:' + ch].forEach(function (k) { add(NS + k); });
        try { var idx = JSON.parse(GM_getValue(NS + pfx + 'roster:index', '[]')) || []; (Array.isArray(idx) ? idx : []).forEach(function (id) { add(NS + pfx + 'u:' + id); }); } catch (e) {}
        try { var aidx = JSON.parse(GM_getValue(NS + pfx + 'arch:index:' + ch, '[]')) || []; (Array.isArray(aidx) ? aidx : []).forEach(function (id) { add(NS + pfx + 'arch:' + ch + ':u:' + id); }); } catch (e) {}
      });
    }
    var groupList = Object.keys(groups).map(function (g) { return groups[g]; }).sort(function (a, b) { return b.bytes - a.bytes; });
    var engs = []; try { engs = ensureEngines() || []; } catch (e) {}
    return Promise.all(engs.map(function (e) { return (e && typeof e.storageDiag === 'function') ? Promise.resolve().then(function () { return e.storageDiag(); }).then(function (d) { return d; }, function () { return null; }) : Promise.resolve(null); })).then(function (diags) {
      return { ok: true, value: { listed: listed, totalKeys: totalKeys, totalBytes: totalBytes, groups: groupList, engines: diags.filter(Boolean), at: Date.now() } };
    });
  }
  function storageGc(action, args) {
    args = args || {};
    var engs = []; try { engs = ensureEngines() || []; } catch (e) {}
    function onEngines(fn) {
      if (!engs.length) return Promise.resolve({ ok: false, reason: 'no channel engines (set a channel first)' });
      return Promise.all(engs.map(function (e, i) {
        return Promise.resolve().then(function () { return fn(e); }).then(function (r) { return { channel: String((e && e.channelId) || (args.channelId) || i), result: r }; }, function (err) { return { channel: String(i), error: String((err && err.message) || err) }; });
      })).then(function (results) { return { ok: true, value: { action: action, results: results } }; });
    }
    switch (action) {
      case 'linkcache-prune': return onEngines(function (e) { return e.pruneLinkCacheNow(); });
      case 'linkcache-clear': return onEngines(function (e) { return e.clearLinkCache(); });
      case 'news-prune': return onEngines(function (e) { return e.gcNewsState(); });
      case 'archive-drop-old': {
        var days = Math.round(Number(args.maxAgeDays));
        if (!isFinite(days) || days < 30) days = 180; if (days > 3650) days = 3650;
        return onEngines(function (e) { return e.gcArchive(days * 86400000); });
      }
      case 'modlog-clear': {   // no in-memory modlog cache in the engine (read-modify-write per append), so a GM delete is final; this also resets the hash chain
        var n = 0;
        channelList().forEach(function (ch) { try { GM_deleteValue(NS + prefixFor(ch) + 'modlog'); n++; } catch (e) {} });
        return Promise.resolve({ ok: true, value: { action: action, channels: n } });
      }
      case 'docs-clear': {   // v176: wipe the IndexedDB doc store (every user) + engine fallback buckets
        return DOC_STORE_IDB.clearAll().then(function (cleared) {
          return onEngines(function (e) { return (typeof e.clearAllDocs === 'function') ? e.clearAllDocs() : { ok: false, reason: 'engine too old for docs clear' }; }).then(function (r) {
            return { ok: true, value: { action: action, idbCleared: cleared, engines: (r.value && r.value.results) || [] } };
          });
        }, function (e) { return { ok: false, reason: 'doc store clear failed: ' + ((e && e.message) || e) }; });
      }
      default: return Promise.resolve({ ok: false, reason: 'unknown storage action "' + action + '"' });
    }
  }
  // ---- export: collect all known GM keys into a snapshot object ----------------------
  // v0.90.18: single source of truth for which cfg keys may cross the backup boundary.
  // exportState writes exactly these; sanitizeImport (below) accepts exactly these —
  // nothing else, notably never the token. One list so the two can never drift apart.
  var BACKUP_CFG_KEYS = [
      'botUserId','botName','botAliases','botRoleIds','channelId','channels','dmChannels','addressMode','engageMode',
      'volunteer','greet','backfill','memberCheck','image','imageQueueMax','imageMemory','imageEnhanceOffer','ackReactions','singleParagraph','toolsEnabled','linkLookupPrefetch','linkImageVision','converseEngine','judgeReactions','volunteerProbability','volunteerWhitelistOnly','volunteerWhitelist',
      'lullFiller','checkins','lullPatienceMs','lullMinGapMs','checkinMinInteractions',
      'checkinAbsenceMs','checkinPerUserGapMs','checkinGapMs','checkinFavorites','checkinBlacklist','checkinPing','egressObserve','replyReference','longTextImage','modlogCats','requireReason','cmdMatrix','cmdCooldownMode','counting',
      'factMemory','moodAware','channelSummary','adaptivePace',
      'workingMemory','idleDeliberation','attentionManager','selfKnowledge','cleanOutput',
      'translate','deviceTime','exactTokens','episodeGraph','idleConsolidation','goalObjects',
      'reflection','episodicMemory','ownAffect','proceduralModes',
      'reactionSummon','hamRadio','autoMod','autoModRules','linkAllow','inviteBlock','karma','starboard','commandPrefixes','beats','procRules','newsFeeds','newsPrompt','newsPodcastPrompt','newsPostTemplate','greetPrompt','lullPrompt','checkinPrompt','recapPrompt','newsInContext','newsReview','newsEnrichMeta','linkPrefetchWeb','bgTasks','docMemory',
      'actPolicy','actGrants',
      'modList','serverMemberCount','timeAware','timezoneOffsetMins','personality','laneBudgets',
      'character','personaAnchor','noticeText','dmReplies','dmSessions','poolSize',
      'sendBudgetMs','sendMinGapMs','requestTokenBudget','typingRefreshMs','pollBusyCeilMs',
      'spawnBackoffMs','strikeDecayMs','strikeLadder','warnCfg','antiRaid','queenDeadAfterMs','archiveStale',
      'reactionTracking','reactionAutoHighlight','gate:emoji','gate:pings','gate:everyone',
      'gate:links','gate:channelLinks','autoResume','todoMaxPerUser','todoTextMax'
    ];
  // ---- R3: anti-raid config normalizer (wiring-side; mirrors engine setAntiRaid
  // strictness so onPoll/sanitize/dispatch agree on one shape). Returns the
  // clean object or null when the input is not a salvageable antiRaid value.
  function cleanAntiRaidCfg(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    var ms = (v.mentionSpam && typeof v.mentionSpam === 'object' && !Array.isArray(v.mentionSpam)) ? v.mentionSpam : {};
    function lvl(x, dflt) { var n = Math.floor(Number(x)); if (!isFinite(n) || n < 0) return dflt; return Math.min(n, 50); }
    var out = { mentionSpam: { warn: lvl(ms.warn, 5), timeout: lvl(ms.timeout, 10), softban: lvl(ms.softban, 0) }, deleteRepeats: -1, deleteDelayMs: 0 };
    var r = Math.floor(Number(v.deleteRepeats));
    if (r === -1 || (r >= 2 && r <= 10)) out.deleteRepeats = r;
    var d = Number(v.deleteDelayMs);
    if (isFinite(d) && d >= 0) out.deleteDelayMs = Math.min(Math.round(d), 300000);
    return out;
  }
  // AV-R4: tolerant backup key match — snake_case imports map to the canonical
  // camelCase BACKUP_CFG_KEYS entry (hand-written or older-snake backups keep
  // restoring). Unknown keys still drop (reported in dropped, never imported).
  function snakeToCamelKey(k) { return String(k).replace(/_([a-z0-9])/g, function (m, c) { return String(c).toUpperCase(); }); }
  function tolerantCfgKey(k, allowed) {
    if (allowed[k]) return k;
    var c = snakeToCamelKey(k);
    if (c !== k && allowed[c]) return c;
    return null;
  }
  function exportState() {
    var snap = { _version: VERSION, _exported: new Date().toISOString(), _note: 'Chloe-bot state backup. Token is NOT included. Import via the panel System tab.' };
    // cfg keys (BACKUP_CFG_KEYS — everything except the token, which is never listed there)
    var cfgKeys = BACKUP_CFG_KEYS;
    var cfg = {};
    cfgKeys.forEach(function (k) { var v = GM_getValue(NS + 'cfg:' + k, null); if (v != null) cfg[k] = v; });
    // Per-channel keys (v0.90.21 — fixes the pre-existing hole where engageMode:<id> never
    // survived backup: exact-name allowlists can't enumerate per-channel suffixes, so snapshot
    // them dynamically for the known channels).
    channelList().forEach(function (ch) {
      ['engageMode:', 'channelLang:', 'thoughtsFeed:'].forEach(function (p) {
        var v = GM_getValue(NS + 'cfg:' + p + ch, null);
        if (v != null) cfg[p + ch] = v;
      });
      // B12: per-channel backfill flags (booleans only) — without these a restore
      // with the global flag on re-walks every channel from scratch.
      ['backfillDone:', 'backfillArm:'].forEach(function (p) {
        var bv = GM_getValue(NS + 'cfg:' + p + ch, null);
        if (bv === true || bv === false) cfg[p + ch] = bv;
      });
      var cg = GM_getValue(NS + 'cfg:chanGate:' + ch, null);
      if (cg && typeof cg === 'object' && !Array.isArray(cg) && (cg.speak === false || cg.read === false || cg.remember === false)) cfg['chanGate:' + ch] = cg;
    });
    snap.cfg = cfg;
    // top-level keys
    var tl = {};
    var tlKeys = ['seminject:map','deviceClock'];
    tlKeys.forEach(function (k) { var v = GM_getValue(NS + k, null); if (v != null) tl[k] = v; });
    channelList().forEach(function (ch) { var v = GM_getValue(NS + 'guildId:' + ch, null); if (v != null) tl['guildId:' + ch] = v; });
    snap.topLevel = tl;
    // per-channel store data
    var channels = {};
    channelList().forEach(function (ch) {
      var pfx = prefixFor(ch);
      var chData = {};
      // roster index + all user partitions. The snapshot keeps the RAW stored value
      // verbatim (canonical form is the JSON string the store wrote): parsing it into
      // the snapshot meant an import wrote the array back raw, and the NEXT export
      // misparsed it (JSON.parse coerces the array to a bare number string) — the
      // roster silently emptied on every second backup cycle, orphaning user
      // partitions. A copy is still parsed for partition enumeration only.
      var rawRoster = null;
      var idx = []; try { rawRoster = GM_getValue(NS + pfx + 'roster:index', null); var pj = JSON.parse(rawRoster === null ? '[]' : rawRoster) || []; idx = Array.isArray(pj) ? pj : []; } catch (e) {}
      chData['roster:index'] = (rawRoster === null || rawRoster === undefined) ? idx : rawRoster;
      idx.forEach(function (id) { var v = GM_getValue(NS + pfx + 'u:' + id, null); if (v != null) chData['u:' + id] = v; });
      // archive index + archive partitions (same verbatim rule as the roster index)
      var rawArch = null;
      var archIdx = []; try { rawArch = GM_getValue(NS + pfx + 'arch:index:' + ch, null); archIdx = JSON.parse(rawArch === null ? '[]' : rawArch) || []; if (!Array.isArray(archIdx)) archIdx = []; } catch (e) {}
      if (archIdx.length) {
        chData['arch:index:' + ch] = (rawArch === null || rawArch === undefined) ? archIdx : rawArch;
        archIdx.forEach(function (id) { var v = GM_getValue(NS + pfx + 'arch:' + ch + ':u:' + id, null); if (v != null) chData['arch:' + ch + ':u:' + id] = v; });
      }
      // per-channel state keys
      ['cursor:'+ch,'speaker:ring:'+ch,'rhythm:'+ch,'mood:'+ch,'intent:'+ch,'reminders:'+ch,
       'afk:'+ch,'highlights:'+ch,'quotes:'+ch,'karma:'+ch,'starboard:'+ch,'reports:'+ch,'reacttally:'+ch,'lull:'+ch,'checkins:'+ch,
       'beats:lastrun:'+ch,'modlog','chansum:'+ch,'epi:'+ch,'affect:'+ch,'work:'+ch,'news:'+ch,
       'delib:'+ch,'procmode:'+ch,'charmem','goals','consolidate:'+ch,'backfill:'+ch,'selfintents:'+ch,'ownlines:'+ch,'feedback:'+ch,'todos:'+ch,'skills:'+ch,
       'games:'+ch,'wordle:'+ch,'wordlestats:'+ch,'counting:'+ch,'giveaway:'+ch,'tempban:'+ch,'quip:'+ch,'blather:'+ch,'airlock:'+ch,'actlog:'+ch,'aipass:'+ch,'thoughtcard:cmd','thoughtcard:feed','watch:'+ch,
        'alias:'+ch,'skillgate:'+ch,'switch:'+ch   // R4: alias map + skill gates ride export (store-direct, engine cleans on read)
      ].forEach(function (k) { var v = GM_getValue(NS + pfx + k, null); if (v != null) chData[k] = v; });
      channels[ch] = chData;
    });
    snap.channels = channels;
    return snap;
  }

  // ---- import firewall (v0.90.18) -------------------------------------------------------
  // Backups are operator-handled files (downloaded, shared, re-imported months later),
  // so the import boundary is untrusted input. importState used to write every key raw:
  // a crafted or stale file could overwrite the token (via cfg.token, topLevel
  // 'cfg:token', or the channels primary-prefix alias), plant a modList string (isMod
  // does substring matching on non-arrays — privilege escalation), or time-travel
  // enums. This pure function (headless-tested) returns only safe data + a drop list.
  var IMPORT_ENGAGE = ['normal', 'open', 'locked'];
  var IMPORT_ADDR = ['mention', 'name', 'both'];
  var IMPORT_CH_EXACT = ['roster:index', 'modlog', 'charmem', 'goals'];
  var IMPORT_CH_PREFIX = ['cursor:', 'speaker:ring:', 'rhythm:', 'mood:', 'intent:', 'reminders:',
    'afk:', 'highlights:', 'quotes:', 'karma:', 'starboard:', 'reports:', 'reacttally:', 'lull:', 'checkins:', 'beats:lastrun:', 'chansum:',
    'epi:', 'affect:', 'work:', 'delib:', 'procmode:', 'consolidate:', 'backfill:', 'news:',
    'selfintents:', 'ownlines:', 'feedback:', 'todos:', 'skills:', 'switch:',
    'games:', 'wordle:', 'wordlestats:', 'counting:', 'giveaway:', 'tempban:', 'ticket:', 'quip:', 'blather:', 'airlock:', 'actlog:', 'aipass:', 'thoughtcard:', 'watch:', 'alias:', 'skillgate:'];
  function importKeyOk(k) {
    if (IMPORT_CH_EXACT.indexOf(k) >= 0) return true;
    for (var i = 0; i < IMPORT_CH_PREFIX.length; i++) { if (k.indexOf(IMPORT_CH_PREFIX[i]) === 0) return true; }
    if (/^u:\d+$/.test(k) || /^arch:index:\d+$/.test(k) || /^arch:\d+:u:\d+$/.test(k)) return true;
    return false;
  }
  function sanitizeImport(data) {
    var dropped = [];
    var allowed = {};
    BACKUP_CFG_KEYS.forEach(function (k) { allowed[k] = true; });
    var cfg = {}, src = (data && data.cfg && typeof data.cfg === 'object') ? data.cfg : {};
    Object.keys(src).forEach(function (k0) {
      var k = k0, v = src[k0];
      var mG = k.match(/^chanGate:(\d{15,25})$/);
      if (mG) {
        var gv = src[k];
        if (gv && typeof gv === 'object' && !Array.isArray(gv)) {
          var cleanG = {};
          ['speak', 'read', 'remember'].forEach(function (gt) { if (gv[gt] === false) cleanG[gt] = false; });
          if (Object.keys(cleanG).length) { cfg[k] = cleanG; return; }
        }
        dropped.push('cfg:' + k); return;
      }
      var mPC = k.match(/^(engageMode|channelLang|thoughtsFeed):(\d{15,25})$/);   // per-channel keys (v0.90.21 —
      if (mPC) {                                                      // exact-name allowlists can't enumerate these)
        if (mPC[1] === 'engageMode') { if (IMPORT_ENGAGE.indexOf(src[k]) >= 0) cfg[k] = src[k]; else dropped.push('cfg:' + k); return; }
        var __ln = (typeof ChloeT0 !== 'undefined' && ChloeT0.LANG_NAMES) || {};
        if (mPC[1] === 'channelLang') { if (__ln[src[k]]) cfg[k] = src[k]; else dropped.push('cfg:' + k); return; }
        if (mPC[1] === 'thoughtsFeed') { if (/^\d{15,25}$/.test(String(src[k] || ''))) cfg[k] = String(src[k]); else dropped.push('cfg:' + k); return; }
        dropped.push('cfg:' + k); return;
      }
      var mBF = k.match(/^(backfillDone|backfillArm):(\d{15,25})$/);   // B12: per-channel backfill flags (booleans only, else drop)
      if (mBF) { if (typeof src[k] === 'boolean') cfg[k] = src[k]; else dropped.push('cfg:' + k); return; }
      // AV-R4: snake_case tolerant match for BACKUP_CFG_KEYS (unknowns still drop).
      if (!allowed[k]) { var __tk = tolerantCfgKey(k, allowed); if (__tk) k = __tk; }
      if (k === 'token' || !allowed[k]) { dropped.push('cfg:' + k); return; }   // never the token, never unknown keys
      if (k === 'addressMode') { if (IMPORT_ADDR.indexOf(v) >= 0) cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'engageMode' || k.indexOf('engageMode:') === 0) { if (IMPORT_ENGAGE.indexOf(v) >= 0) cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'modList') { if (Array.isArray(v)) cfg[k] = v.filter(function (x) { return typeof x === 'string' && x; }); else dropped.push('cfg:' + k); return; }
      if (k === 'botRoleIds') { if (Array.isArray(v)) cfg[k] = v.filter(function (x) { return /^\d{8,32}$/.test(String(x)); }).map(String); else dropped.push('cfg:' + k); return; }
      if (k === 'judgeReactions') {
        if (Array.isArray(v)) {
          var cj = [];
          v.forEach(function (x) {
            var s = String(x || '').trim().slice(0, 32);
            if (!s || cj.indexOf(s) >= 0 || cj.length >= 12) return;
            if (!/[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(s) && !/[\u2600-\u27BF\u2B00-\u2BFF\uFE0F]/.test(s) && !/^<a?:\w+:\d+>$/.test(s)) return;
            cj.push(s);
          });
          cfg[k] = cj;
        } else dropped.push('cfg:' + k);
        return;
      }
      if (k === 'checkinFavorites' || k === 'checkinBlacklist' || k === 'volunteerWhitelist') { if (Array.isArray(v)) cfg[k] = v.filter(function (x) { return /^\d{8,32}$/.test(String(x).trim()); }).map(function (x) { return String(x).trim(); }).slice(0, 200); else dropped.push('cfg:' + k); return; }
      if (k === 'volunteerProbability') {   // P14: finite number clamped 0..1 (junk dropped, never a surprise 0 = silence)
        if (typeof v === 'number' && isFinite(v)) cfg[k] = Math.max(0, Math.min(1, v)); else dropped.push('cfg:' + k); return;
      }
      if (k === 'laneBudgets') {   // AV-R1: {lane: tokens} per-lane caps (junk lanes dropped, never a surprise 0)
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var __lb = {}, __lok = false;
          Object.keys(v).forEach(function (lk) {
            var n = Number(v[lk]);
            if (typeof lk === 'string' && lk && lk.length <= 32 && isFinite(n) && n >= 0 && n <= 5000) { __lb[lk] = Math.floor(n); __lok = true; }
          });
          if (__lok) cfg[k] = __lb; else dropped.push('cfg:' + k);
        } else dropped.push('cfg:' + k); return;
      }
      if (k === 'actPolicy') { if (v === 'allow' || v === 'ask' || v === 'deny') cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'actGrants') {
        if (typeof ChloeModAudit !== 'undefined' && ChloeModAudit.validateGrants && Array.isArray(v)) cfg[k] = ChloeModAudit.validateGrants(v);
        else if (Array.isArray(v)) cfg[k] = [];
        else dropped.push('cfg:' + k);
        return;
      }
      // Reach-out timing knobs: finite numbers inside the dispatch clamps, else the entry is dropped.
      var REACH_BOUNDS = { lullPatienceMs: [3600000, 604800000], lullMinGapMs: [3600000, 1209600000], checkinAbsenceMs: [21600000, 2592000000], checkinGapMs: [3600000, 1209600000], checkinPerUserGapMs: [86400000, 7776000000], checkinMinInteractions: [1, 100] };
      if (k in REACH_BOUNDS) { var rb = REACH_BOUNDS[k]; if (typeof v === 'number' && isFinite(v) && v >= rb[0] && v <= rb[1]) cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'commandPrefixes') { if (Array.isArray(v)) cfg[k] = v.filter(function (x) { return typeof x === 'string' && x; }); else dropped.push('cfg:' + k); return; }
      if (k === 'autoModRules' || k === 'beats' || k === 'procRules') { if (Array.isArray(v)) cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'linkAllow') { if (Array.isArray(v)) cfg[k] = v.filter(function (x) { return typeof x === 'string' && x; }).slice(0, 200); else dropped.push('cfg:' + k); return; }
      if (k === 'inviteBlock') {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          cfg[k] = { on: !!v.on, bypass: (Array.isArray(v.bypass) ? v.bypass : []).filter(function (x) { return /^\d{8,32}$/.test(String(x)); }).slice(0, 200) };
        } else dropped.push('cfg:' + k);
        return;
      }
      if (k === 'modlogCats') {   // P11: object of six category booleans (absent key = all on; never throws)
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var __mc = {};
          var __cats = ['member', 'config', 'reports', 'safety', 'audit', 'admin'];
          for (var __mi = 0; __mi < __cats.length; __mi++) { var __ck = __cats[__mi]; __mc[__ck] = (v[__ck] === false) ? false : true; }
          cfg[k] = __mc;
        } else dropped.push('cfg:' + k);
        return;
      }
      if (k === 'longTextImage') {   // P16: {on, threshold 500..4000} (junk dropped, never a surprise off)
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var lth2 = Math.round(Number(v.threshold)); if (!isFinite(lth2)) lth2 = 1500;
          cfg[k] = { on: v.on !== false, threshold: Math.max(500, Math.min(4000, lth2)) };
        } else dropped.push('cfg:' + k);
        return;
      }
      if (k === 'cmdMatrix') {   // P12: per-verb {off, channels[], users[], restrict} (null/absent = open; unknown verbs kept, engine ignores)
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var __cm2 = {};
          Object.keys(v).forEach(function (vk) {
            var ve = v[vk];
            if (!ve || typeof ve !== 'object' || Array.isArray(ve)) return;
            function __cmj(a) { return (Array.isArray(a) ? a : []).filter(function (x) { return /^\d{8,32}$/.test(String(x)); }).map(String).slice(0, 200); }
            __cm2[vk] = { off: ve.off === true, channels: __cmj(ve.channels), users: __cmj(ve.users), restrict: (/^\d{8,32}$/.test(String(ve.restrict || '')) ? String(ve.restrict) : null) };
          });
          cfg[k] = __cm2;
        } else dropped.push('cfg:' + k);
        return;
      }
      if (k === 'cmdCooldownMode') {   // R10: per-verb 'stall' (null/absent = all discard; unknown verbs kept, engine ignores)
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var __cdm2 = {};
          Object.keys(v).forEach(function (vk) { if (v[vk] === 'stall') __cdm2[vk] = 'stall'; });
          cfg[k] = __cdm2;
        } else dropped.push('cfg:' + k);
        return;
      }
      if (k === 'counting') {   // P5: {on, base} (absent = off/base-10)
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var __cbn = Number(v.base); if ([2, 8, 10, 16, 36].indexOf(__cbn) < 0) __cbn = 10;
          cfg[k] = { on: !!v.on, base: __cbn };
        } else dropped.push('cfg:' + k);
        return;
      }
      if (k === 'karma') {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var __ka = (Array.isArray(v.add) ? v.add : []).filter(function (x) { return typeof x === 'string' && x && x.length <= 16; }).slice(0, 50);
          var __kd = (Array.isArray(v.del) ? v.del : []).filter(function (x) { return typeof x === 'string' && x && x.length <= 16; }).slice(0, 50);
          var __kb = (Array.isArray(v.block) ? v.block : []).filter(function (x) { var sid = String(x == null ? '' : x); if (sid.length < 8 || sid.length > 32) return false; for (var qi = 0; qi < sid.length; qi++) if (sid[qi] < '0' || sid[qi] > '9') return false; return true; }).map(function (x) { return String(x); }).slice(0, 200);
          cfg[k] = { on: !!v.on, add: __ka, del: __kd, block: __kb };
        } else dropped.push('cfg:' + k);
        return;
      if (k === 'starboard') {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var __sc = String(v.channel || '');
          if (__sc && !/^\d{8,32}$/.test(__sc)) { dropped.push('cfg:' + k); return; }
          var __st = (typeof v.threshold === 'number') ? v.threshold : 5;
          var __se = String(v.emote || '').trim().slice(0, 16) || '⭐';
          var __sk = (typeof v.karmaGain === 'number') ? v.karmaGain : 3;
          if (!(__st >= 1 && __st <= 100) || !(__sk >= 0 && __sk <= 100)) { dropped.push('cfg:' + k); return; }
          cfg[k] = { channel: __sc, threshold: Math.floor(__st), emote: __se, karmaGain: Math.floor(__sk) };
        } else dropped.push('cfg:' + k);
        return;
      }
      }
      if (k === 'newsFeeds') { var __nv = validateNewsFeeds(v, null); if (__nv.ok) cfg[k] = __nv.feeds; else dropped.push('cfg:' + k); return; }
      if (k === 'newsPrompt' || k === 'newsPodcastPrompt') { if (v == null) cfg[k] = null; else if (typeof v === 'string' && v.length <= 2000) cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'newsPostTemplate') { if (v == null) cfg[k] = null; else if (typeof v === 'string' && v.length <= 500) cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'greetPrompt' || k === 'lullPrompt' || k === 'checkinPrompt' || k === 'recapPrompt') { if (v == null) cfg[k] = null; else if (typeof v === 'string' && v.length <= 2000) cfg[k] = (!v.trim() ? null : v); else dropped.push('cfg:' + k); return; }
      if (k === 'requireReason') { if (typeof v === 'boolean') cfg[k] = v; else dropped.push('cfg:' + k); return; }
      if (k === 'warnCfg') { if (v && typeof v === 'object' && !Array.isArray(v)) { var __wc = { allowCustom: v.allowCustom === true, toggleDm: v.toggleDm !== false, showMod: v.showMod === true, warnChannel: (typeof v.warnChannel === 'string' && /^\d{15,25}$/.test(v.warnChannel)) ? v.warnChannel : null }; var __wk = Object.keys(v); if (__wk.length && (__wk.some(function (x) { return ['allowCustom','toggleDm','showMod','warnChannel'].indexOf(x) < 0; }) || (('allowCustom' in v) && typeof v.allowCustom !== 'boolean') || (('toggleDm' in v) && typeof v.toggleDm !== 'boolean') || (('showMod' in v) && typeof v.showMod !== 'boolean'))) dropped.push('cfg:' + k); else cfg[k] = __wc; } else dropped.push('cfg:' + k); return; }
      if (k === 'antiRaid') { var __ar = cleanAntiRaidCfg(v); if (__ar) cfg[k] = __ar; else dropped.push('cfg:' + k); return; }
      cfg[k] = v;
    });
    var topLevel = {}, tls = (data && data.topLevel && typeof data.topLevel === 'object') ? data.topLevel : {};
    Object.keys(tls).forEach(function (k) {
      if (k === 'seminject:map') { if (tls[k] && typeof tls[k] === 'object') topLevel[k] = tls[k]; else dropped.push('top:' + k); return; }
      if (k === 'deviceClock' || /^guildId:\d+$/.test(k)) { topLevel[k] = tls[k]; return; }
      dropped.push('top:' + k);
    });
    var channels = {}, chs = (data && data.channels && typeof data.channels === 'object') ? data.channels : {};
    Object.keys(chs).forEach(function (ch) {
      if (!/^\d+$/.test(ch) || !chs[ch] || typeof chs[ch] !== 'object') { dropped.push('ch:' + ch); return; }
      var clean = {};
      Object.keys(chs[ch]).forEach(function (k) {
        if (!importKeyOk(k)) { dropped.push(ch + ':' + k); return; }
        var cv = chs[ch][k];
        // Canonical store form for the two index keys is the JSON string: older
        // snapshots (and hand-made ones) may carry the parsed array instead, which
        // the live store cannot read back — normalize on the way in.
        if ((k === 'roster:index' || /^arch:index:\d+$/.test(k)) && Array.isArray(cv)) cv = JSON.stringify(cv);
        // R4/R7: alias map + skill gates + switch must be plain objects (arrays/junk drop;
        // entry-level rot is cleaned by the engine on first read).
        if ((k.indexOf('alias:') === 0 || k.indexOf('skillgate:') === 0 || k.indexOf('switch:') === 0) && (!cv || typeof cv !== 'object' || Array.isArray(cv))) { dropped.push(ch + ':' + k); return; }
        clean[k] = cv;
      });
      channels[ch] = clean;
    });
    // v176: saved docs ride the backup under `docs` (absent in pre-v176 backups). Strict shape
    // firewall like every other import surface: snowflake userIds, kind allowlist, size caps,
    // <=5000 docs; anything else drops (named in `dropped`). `hasDocs` distinguishes "backup
    // carried a doc store (possibly empty)" from "old backup, leave the live store alone".
    var docs = [], hasDocs = !!(data && Object.prototype.hasOwnProperty.call(data, 'docs'));
    if (hasDocs) {
      var srcDocs = Array.isArray(data.docs) ? data.docs : null;
      if (!srcDocs) { dropped.push('docs:not-an-array'); hasDocs = false; }
      else {
        srcDocs.slice(0, 5000).forEach(function (d, di) {
          function dropDoc(why) { dropped.push('docs[' + di + ']:' + why); }
          if (!d || typeof d !== 'object' || Array.isArray(d)) { dropDoc('shape'); return; }
          var id = String(d.id || ''), uid = String(d.userId || '');
          if (!id || id.length > 80) { dropDoc('id'); return; }
          if (!/^\d{15,25}$/.test(uid)) { dropDoc('userId'); return; }
          var kind = String(d.kind || 'memory');
          if (['memory', 'scratch', 'report'].indexOf(kind) < 0) { dropDoc('kind'); return; }
          var body = (typeof d.body === 'string') ? d.body : '';
          if (!body || body.length > 60000) { dropDoc('body'); return; }
          var tags = [];
          if (Array.isArray(d.tags)) d.tags.slice(0, 8).forEach(function (t) { var ct = String(t || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40); if (ct && tags.indexOf(ct) < 0) tags.push(ct); });
          var cleanDoc = {
            id: id, userId: uid,
            channelId: String(d.channelId || '').slice(0, 40),
            title: String(d.title || 'untitled doc').replace(/\s+/g, ' ').trim().slice(0, 120) || 'untitled doc',
            kind: kind, body: body, tags: tags,
            createdAt: (typeof d.createdAt === 'number' && isFinite(d.createdAt)) ? d.createdAt : 0,
            updatedAt: (typeof d.updatedAt === 'number' && isFinite(d.updatedAt)) ? d.updatedAt : 0
          };
          if (typeof d.sourceTaskId === 'string' && d.sourceTaskId) cleanDoc.sourceTaskId = d.sourceTaskId.slice(0, 60);
          if (typeof d.messageId === 'string' && d.messageId) cleanDoc.messageId = d.messageId.slice(0, 40);
          if (typeof d.authorName === 'string' && d.authorName) cleanDoc.authorName = d.authorName.slice(0, 60);
          docs.push(cleanDoc);
        });
        if (srcDocs.length > 5000) dropped.push('docs:truncated-at-5000');
      }
    }
    return { cfg: cfg, topLevel: topLevel, channels: channels, dropped: dropped, docs: docs, hasDocs: hasDocs };
  }

  // ---- A2: import dry-run + admission quarantine -------------------------------
  var QUARANTINE_STORE_KEY = 'import-quarantine';
  function quarantineStash() {
    var q = null;
    try { q = GM_getValue(NS + QUARANTINE_STORE_KEY, null); } catch (e) {}
    if (!q || typeof q !== 'object' || Array.isArray(q)) return null;
    var out = { at: Number(q.at) || 0 };
    ['beats', 'autoModRules', 'procRules'].forEach(function (k) {
      if (Array.isArray(q[k])) out[k] = q[k];
    });
    if (!out.beats && !out.autoModRules && !out.procRules) return null;
    return out;
  }
  function quarantineSummary() {
    var q = quarantineStash();
    if (!q) return null;
    var o = { at: q.at };
    ['beats', 'autoModRules', 'procRules'].forEach(function (k) { o[k] = Array.isArray(q[k]) ? q[k].length : 0; });
    return o;
  }
  // A8: undo of a quarantine release/drop re-holds sets. Merges VALIDATED arrays
  // only (Rule R — the undo stack is self-written, still validated on the way
  // back in); creates the stash if none. Shared by the onPoll touched consumer
  // and wiring act.undo. Returns true when anything was re-held.
  function restashQuarantine(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    var kinds = ['beats', 'autoModRules', 'procRules'].filter(function (k) { return Array.isArray(obj[k]); });
    if (!kinds.length) return false;
    var stash = quarantineStash() || { at: Date.now() };
    kinds.forEach(function (k) { stash[k] = obj[k].slice(); });
    if (!stash.at) stash.at = Date.now();
    try { GM_setValue(NS + QUARANTINE_STORE_KEY, stash); return true; } catch (eRS) { return false; }
  }
  // Dry-run: the exact classification a real import would apply, nothing written.
  function previewImport(data) {
    if (!data || typeof data !== 'object') return { ok: false, reason: 'invalid backup data' };
    var clean = sanitizeImport(data);
    var cur = {};
    Object.keys(clean.cfg).forEach(function (k) { try { var v = GM_getValue(NS + 'cfg:' + k, null); if (v != null) cur[k] = v; } catch (e) {} });
    var cls = (typeof ChloeModAudit !== 'undefined' && ChloeModAudit.classifyImport)
      ? ChloeModAudit.classifyImport(clean, cur)
      : { writes: [], quarantine: {}, skipped: [], dropped: clean.dropped, channels: Object.keys(clean.channels), topLevel: Object.keys(clean.topLevel) };
    function qn(k) { return (cls.quarantine && cls.quarantine[k]) ? cls.quarantine[k].length : 0; }
    return { ok: true, value: {
      version: data._version || null, exported: data._exported || null,
      writes: cls.writes.length,
      writeKeys: cls.writes.slice(0, 12).map(function (w) { return w.k; }),
      quarantined: { beats: qn('beats'), autoModRules: qn('autoModRules'), procRules: qn('procRules') },
      skipped: cls.skipped.length, skippedKeys: (cls.skipped || []).slice(0, 12),
      dropped: cls.dropped.length, droppedKeys: (cls.dropped || []).slice(0, 40),   // P18: the check lists WHAT was dropped, not just how many
      channels: cls.channels.length, topLevel: cls.topLevel.length
    } };
  }

  // ---- import: restore a snapshot (merges cfg, restores channel data) -----------------
  function importState(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return Promise.resolve({ ok: false, reason: 'invalid backup data' });
    try {
      var clean = sanitizeImport(data);   // firewall: allowlisted keys, typed enums, no token
      var cur2 = {};
      Object.keys(clean.cfg).forEach(function (k) { try { var v = GM_getValue(NS + 'cfg:' + k, null); if (v != null) cur2[k] = v; } catch (e2) {} });
      var cls2 = (typeof ChloeModAudit !== 'undefined' && ChloeModAudit.classifyImport)
        ? ChloeModAudit.classifyImport(clean, cur2)
        : { writes: Object.keys(clean.cfg).map(function (k) { return { k: k }; }), quarantine: {}, skipped: [], dropped: clean.dropped, channels: Object.keys(clean.channels), topLevel: [] };
      // Real cfg writes — never the quarantined rule/behavior sets.
      cls2.writes.forEach(function (w) { GM_setValue(NS + 'cfg:' + w.k, clean.cfg[w.k]); });
      // Admission quarantine: stash incoming rule sets for review, keep prior holds.
      var qkinds = Object.keys(cls2.quarantine || {});
      if (qkinds.length) {
        var prevQ = quarantineStash() || { at: Date.now() };
        var nextQ = { at: Date.now() };
        ['beats', 'autoModRules', 'procRules'].forEach(function (k) {
          if (cls2.quarantine[k]) nextQ[k] = cls2.quarantine[k];
          else if (Array.isArray(prevQ[k])) nextQ[k] = prevQ[k];
        });
        try { GM_setValue(NS + QUARANTINE_STORE_KEY, nextQ); } catch (eQ) { noteSwallowed('quarantine write', eQ); }
      }
      // top-level keys
      var tl = clean.topLevel;
      Object.keys(tl).forEach(function (k) { GM_setValue(NS + k, tl[k]); });
      // per-channel data
      var channels = clean.channels;
      Object.keys(channels).forEach(function (ch) {
        var pfx = prefixFor(ch);
        var chData = channels[ch];
        Object.keys(chData).forEach(function (k) { GM_setValue(NS + pfx + k, chData[k]); });
      });
      eachEngine(function (e) { e.stop(); }); engines = {}; lastPoll = null;
      if (clean.dropped.length) bLog('[chloe] import: dropped ' + clean.dropped.length + ' unrecognized/unsafe key(s): ' + clean.dropped.slice(0, 10).join(', '));
      if (qkinds.length) bLog('[chloe] import: held ' + qkinds.join(', ') + ' for review — release in the System tab (quarantine) or drop them');
      if (data._version && data._version !== VERSION) bLog('[chloe] import: backup is v' + data._version + ', bridge is v' + VERSION + ' — proceeding with sanitized data; re-check settings if anything looks off');
      bLog('[chloe] state imported from backup (v' + (data._version || '?') + ', exported ' + (data._exported || '?') + '). Restart to apply.');
      var finalValue = { version: data._version, exported: data._exported, dropped: clean.dropped.length, quarantined: qkinds, quarantine: quarantineSummary() };
      if (!clean.hasDocs) return Promise.resolve({ ok: true, value: finalValue });   // pre-v176 backup: live doc store untouched
      // v176: the backup carried a doc store — replace wholesale (clear, then re-put; each put
      // rebuilds that doc's token rows). Failures degrade to docsImported:null + a log line,
      // never a failed import (the GM restore above already landed).
      return DOC_STORE_IDB.clearAll().then(function () {
        var chain = Promise.resolve(0);
        (clean.docs || []).forEach(function (d) {
          chain = chain.then(function (n) {
            return DOC_STORE_IDB.put(d).then(function () { return n + 1; }, function () { return n; });
          });
        });
        return chain.then(function (n2) {
          finalValue.docsImported = n2;
          bLog('[chloe] import: restored ' + n2 + ' saved doc(s) into the doc store.');
          return { ok: true, value: finalValue };
        });
      }, function (e) {
        finalValue.docsImported = null;
        bLog('[chloe] import: doc-store restore failed (' + ((e && e.message) || e) + ') — IndexedDB unavailable here; saved docs were NOT restored.');
        return { ok: true, value: finalValue };
      });
    } catch (err) {
      return Promise.resolve({ ok: false, reason: 'import failed: ' + (err && err.message) });
    }
  }

  // Warm the exact tokenizer in the background so the first reply is already precise.
  if (cfgGet('exactTokens', true)) { try { tokLoader.preload(); } catch (e) {} }

  console.log('[chloe-wiring ' + VERSION + '] wired as ' + RUN_MODE + '. token set:', hasToken(),
    '| channel set:', !!cfgGet('channelId', ''));

  function shutdown() {
    try { if (helloTimer) clearInterval(helloTimer); } catch (e) {}
    try { if (gatewayClient) gatewayClient.stop(); } catch (e) {}
    try { eachEngine(function (e) { e.stop(); }); } catch (e) {}
    try { window.removeEventListener('pagehide', onTabPageHide); } catch (e) {}
  }
  return {
    onPanelEvent: onPanelEvent,
    shutdown: shutdown,
    getRole: function () { return RUN_MODE; },
    getVersion: function () { return VERSION; },
    promptToken: promptToken,
    resetState: resetState,
    dispatch: dispatch
  };
}
