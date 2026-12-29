// ─── ChloeDataUtils — deterministic data tools (vendored cheap wins) ───
// Vendored from scratch/discord-perchance-bot-main:
//   perchance/discord-bot-backend-main.pjs (lists + convert/search/image builders)
//   src/services/bridge.js + python/perchance_pipeline/service.py (engine allowlists,
//   query variants, visual-tag rules, hash-pick image fallback)
// Adapted to engine globals: pure, parser-safe JS (no imports, no DOM, no network,
// no Discord). No plugin calls — textAi/imageAi generation stays with the existing
// brain/paint path. Loaded BEFORE engine.js in the bundle (see src/tools/build-engine.js).
// Rule R: every entry point rebuilds defensively — stored/caller shapes are untrusted,
// all functions never throw except convert() on genuinely unknown formats (same as source).
var ChloeDataUtils = (function () {
  'use strict';

  // ---- constants (were apiConfig in the pjs) ----
  var MAX_INPUT_CHARS = 4000;
  var MAX_OUTPUT_CHARS = 1900;
  var MAX_FILE_CHARS = 500000;
  var DEFAULT_RESOLUTION = '768x768';
  var RESOLUTIONS = ['512x512', '512x768', '768x512', '768x768'];

  // ---- image prompt synthesis lists ----
  var IMAGE_STYLES = ['photorealistic', 'anime', 'watercolor', 'oil painting', 'pixel art',
    'cyberpunk neon', 'low poly 3D render', 'isometric', 'art nouveau', 'ink sketch',
    'cinematic film still', 'pastel dreamcore'];
  var IMAGE_MOODS = ['serene', 'epic', 'whimsical', 'mysterious', 'gloomy', 'uplifting',
    'chaotic', 'nostalgic', 'tranquil', 'awe inspiring'];
  var IMAGE_QUALITIES = ['masterpiece, ultra detailed, 8k', 'highly detailed, sharp focus, 4k',
    'intricate detail, award winning, octane render', 'crisp, vibrant colors, high resolution'];
  var IMAGE_COMPOSITIONS = ['rule of thirds composition', 'centered composition',
    'wide angle establishing shot', 'close up with shallow depth of field',
    'dramatic low angle', 'aerial top down view'];
  var IMAGE_LIGHTINGS = ['golden hour lighting', 'soft diffused studio lighting',
    'dramatic rim lighting', 'volumetric god rays', 'neon ambient glow', 'moody chiaroscuro'];
  var IMAGE_NEG_FALLBACK = 'blurry, low quality, deformed hands, extra fingers, watermark, text, logo, jpeg artifacts';

  // ---- image analysis tag taxonomy ----
  var ANALYSIS_FOCUS = ['main subject, pose and expression', 'scene and background details',
    'color palette and mood', 'lighting and shadows', 'composition and camera angle',
    'art style and medium', 'textures and materials', 'notable details and anomalies'];
  var ANALYSIS_SUBJECT_TAGS = ['portrait', 'figure study', 'animal', 'architecture', 'vehicle',
    'still life', 'crowd', 'object', 'creature', 'botanical'];
  var ANALYSIS_SCENE_TAGS = ['indoor', 'outdoor', 'urban', 'rural', 'underwater', 'outer space',
    'fantasy realm', 'industrial', 'forest', 'coastal', 'mountain', 'interior', 'night scene'];
  var ANALYSIS_MOOD_TAGS = ['calm', 'tense', 'joyful', 'melancholic', 'mysterious', 'nostalgic',
    'hopeful', 'ominous', 'whimsical', 'grand'];
  var ANALYSIS_STYLE_TAGS = ['realistic', 'impressionistic', 'anime', 'minimalist', 'surreal',
    'photographic', 'illustrated', 'vintage', 'conceptual', 'digital painting'];

  // ---- search analysis lists ----
  var KEYWORD_EXPANSIONS = ['tutorial', 'for beginners', 'step by step', 'examples',
    'best practices', 'cheat sheet', 'explained', 'vs', 'review', 'comparison', 'top 10',
    'documentation', 'alternatives', 'deep dive', 'FAQ', 'how it works', 'reddit', 'wiki'];
  var SEARCH_QUERY_TEMPLATES = ['%%QUERY%% %%EXPAND%%', '%%EXPAND%% for %%QUERY%%',
    'how to %%QUERY%% %%EXPAND%%', '%%QUERY%% vs %%EXPAND%%',
    '%%QUERY%% %%EXPAND%% guide', 'review of %%QUERY%% %%EXPAND%%'];
  // Backend engines (the 6 the pjs generator knows URLs for).
  var SEARCH_ENGINES = {
    google: 'https://www.google.com/search?q=',
    bing: 'https://www.bing.com/search?q=',
    ddg: 'https://duckduckgo.com/?q=',
    youtube: 'https://www.youtube.com/results?search_query=',
    github: 'https://github.com/search?q=',
    stackoverflow: 'https://stackoverflow.com/search?q='
  };
  // Extended routes (bridge.js synthesis: backend 6 + reddit/wikipedia/arxiv local rows).
  var SEARCH_URLS = {
    google: 'https://www.google.com/search?q=',
    bing: 'https://www.bing.com/search?q=',
    ddg: 'https://duckduckgo.com/?q=',
    youtube: 'https://www.youtube.com/results?search_query=',
    github: 'https://github.com/search?q=',
    stackoverflow: 'https://stackoverflow.com/search?q=',
    reddit: 'https://www.reddit.com/search/?q=',
    wikipedia: 'https://en.wikipedia.org/w/index.php?search=',
    arxiv: 'https://arxiv.org/search/?searchtype=all&query='
  };
  var ENGINE_ALIASES = { duckduckgo: 'ddg', wiki: 'wikipedia', so: 'stackoverflow' };

  var STOPWORDS = 'a an the of in on at with for and or but to from by as is are was were be been this that these those your you my me mine its very some any lot lots few into over under about like behind before after during while above below there here their our we they him her his then than too just more most out off up down how what when why which who whom whose do does did doing if then so not no it he she them can could would should may might must will shall am get got take make made use used new old good bad well also between among through within without';

  // ---- small helpers ----
  function randomPick(arr) {
    if (!arr || !arr.length) return '';
    return arr[Math.floor(Math.random() * arr.length)];
  }
  function sanitizeProse(str, max) {
    var s = String(str == null ? '' : str);
    s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
    s = s.replace(/<[^>]*>/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    var m = max || MAX_INPUT_CHARS;
    if (s.length > m) s = s.slice(0, m).replace(/\s+\S*$/, '') + ' …';
    return s;
  }
  function sanitizeCode(str, max) {
    var s = String(str == null ? '' : str);
    s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    var m = max || MAX_FILE_CHARS;
    if (s.length > m) s = s.slice(0, m);
    return s;
  }
  function clampInt(n, dflt, lo, hi) {
    var v;
    if (n == null || n === '' || typeof n === 'boolean') v = dflt;
    else { var f = Number(n); if (isFinite(f)) v = Math.floor(f); else if (f === Infinity) v = hi; else if (f === -Infinity) v = lo; else { v = parseInt(n, 10); if (isNaN(v)) v = dflt; } }
    return Math.max(lo, Math.min(hi, v));
  }
  function clampFloat(n, dflt, lo, hi) {
    var v = parseFloat(n);
    if (isNaN(v)) v = dflt;
    return Math.max(lo, Math.min(hi, v));
  }
  function truncateForDiscord(str, max) {
    var s = String(str == null ? '' : str);
    var m = max || MAX_OUTPUT_CHARS;
    if (s.length <= m) return s;
    return s.slice(0, m - 1) + '…';
  }
  function codeblock(s, lang) {
    var t = String(s == null ? '' : s).replace(/```/g, "'''");
    return '```' + String(lang || '') + '\n' + t + '\n```';
  }
  function markdownTable(rows) {
    var r = rows || [];
    if (!r.length) return '';
    var widths = [];
    var i, j;
    for (i = 0; i < r.length; i++) {
      for (j = 0; j < r[i].length; j++) widths[j] = Math.max(widths[j] || 0, String(r[i][j] == null ? '' : r[i][j]).length);
    }
    function esc(x) { return String(x == null ? '' : x).replace(/\|/g, '\\|').replace(/\n/g, ' '); }
    function line(row) {
      var parts = [];
      for (var k = 0; k < row.length; k++) {
        var cell = esc(row[k]);
        while (cell.length < widths[k]) cell += ' ';
        parts.push(cell);
      }
      return parts.join(' | ');
    }
    var out = '| ' + line(r[0]) + ' |';
    var sep = [];
    for (j = 0; j < widths.length; j++) sep.push(new Array(Math.max(widths[j], 1) + 1).join('-'));
    out += '\n| ' + sep.join(' | ') + ' |';
    for (i = 1; i < r.length; i++) out += '\n| ' + line(r[i]) + ' |';
    return out;
  }
  function fnv1a(str) {
    var h = 0x811c9dc5;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // ---- base64 / hex (Buffer when available — Node/harness — else browser path like the pjs) ----
  function toBase64(str) {
    var s = String(str == null ? '' : str);
    if (typeof Buffer !== 'undefined' && Buffer.from) return Buffer.from(s, 'utf8').toString('base64');
    var bytes = new TextEncoder().encode(s);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function fromBase64(str) {
    var s = String(str || '').trim().replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(s) || s.length % 4 === 1) throw new Error('invalid base64 input');
    if (typeof Buffer !== 'undefined' && Buffer.from) return Buffer.from(s, 'base64').toString('utf8');
    var bin = atob(s);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(arr);
  }
  function toHex(str) {
    var s = String(str == null ? '' : str);
    if (typeof Buffer !== 'undefined' && Buffer.from) return Buffer.from(s, 'utf8').toString('hex');
    var bytes = new TextEncoder().encode(s);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }
  function fromHex(str) {
    var s = String(str || '').replace(/\s+/g, '').toLowerCase();
    if (!/^[0-9a-f]*$/.test(s) || s.length % 2 !== 0) throw new Error('invalid hex input');
    if (typeof Buffer !== 'undefined' && Buffer.from) return Buffer.from(s, 'hex').toString('utf8');
    var arr = new Uint8Array(s.length / 2);
    for (var i = 0; i < s.length; i += 2) arr[i / 2] = parseInt(s.slice(i, i + 2), 16);
    return new TextDecoder().decode(arr);
  }

  // ---- CSV / JSON / Markdown ----
  function parseCSV(text) {
    var t = String(text || '').replace(/^\uFEFF/, '');
    var rows = [], row = [], field = '', inQ = false;
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (inQ) {
        if (c === '"') {
          if (t[i + 1] === '"') { field += '"'; i++; } else { inQ = false; }
        } else { field += c; }
      } else if (c === '"') {
        inQ = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && t[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else {
        field += c;
      }
    }
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    return rows;
  }
  function rowsToObjects(rows) {
    var r = rows || [];
    if (!r.length) return [];
    var headers = r[0].map(function (h) { return String(h).trim(); });
    return r.slice(1).map(function (cols) {
      var o = {};
      for (var i = 0; i < headers.length; i++) o[headers[i]] = cols[i] == null ? '' : String(cols[i]);
      return o;
    });
  }
  function jsonToCsv(obj) {
    var arr = Array.isArray(obj) ? obj : [obj];
    if (!arr.length) return '';
    var keys = [];
    var i, k;
    for (i = 0; i < arr.length; i++) {
      var o = arr[i];
      if (o && typeof o === 'object') for (k in o) if (o.hasOwnProperty(k) && keys.indexOf(k) < 0) keys.push(k);
    }
    function esc(v) {
      var s = v == null ? '' : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var lines = [keys.map(esc).join(',')];
    for (i = 0; i < arr.length; i++) {
      lines.push(keys.map(function (key) { return esc(arr[i] ? arr[i][key] : ''); }).join(','));
    }
    return lines.join('\n');
  }
  function jsonToMarkdownTable(obj) {
    var arr = Array.isArray(obj) ? obj : [obj];
    if (!arr.length) return '';
    var keys = [];
    var i, k;
    for (i = 0; i < arr.length; i++) {
      var o = arr[i];
      if (o && typeof o === 'object') for (k in o) if (o.hasOwnProperty(k) && keys.indexOf(k) < 0) keys.push(k);
    }
    var rows = [keys];
    for (i = 0; i < arr.length; i++) {
      rows.push(keys.map(function (key) { return arr[i] ? (arr[i][key] == null ? '' : String(arr[i][key])) : ''; }));
    }
    return markdownTable(rows);
  }
  function detectFormat(text) {
    var t = String(text || '').trim();
    if (!t) return 'text';
    if (t.charAt(0) === '{' || t.charAt(0) === '[') {
      try { JSON.parse(t); return 'json'; } catch (e) { return 'text'; }
    }
    var first = t.split('\n')[0];
    if (first.indexOf(',') >= 0) return 'csv';
    return 'text';
  }
  function convert(data, from, to) {
    var f = String(from || 'auto').toLowerCase();
    var t = String(to || 'text').toLowerCase();
    var input = String(data || '');
    if (f === 'auto') f = detectFormat(input);
    var objects = null, text = null;
    if (f === 'json') {
      var parsed = JSON.parse(input);
      if (Array.isArray(parsed)) objects = parsed;
      else if (parsed && typeof parsed === 'object') objects = [parsed];
      else text = String(parsed);
    } else if (f === 'csv') {
      objects = rowsToObjects(parseCSV(input));
    } else if (f === 'md') {
      text = input;
    } else if (f === 'base64') {
      text = fromBase64(input);
    } else if (f === 'hex') {
      text = fromHex(input);
    } else if (f === 'text') {
      text = input;
    } else {
      throw new Error('unknown from format: ' + f);
    }
    var table = objects != null ? objects : null;
    var plain = text != null ? text : JSON.stringify(objects);
    if (t === 'json') return JSON.stringify(table != null ? table : plain, null, 2);
    if (t === 'csv') return jsonToCsv(table != null ? table : plain);
    if (t === 'md') return table != null ? jsonToMarkdownTable(table) : plain;
    if (t === 'text') return table != null ? JSON.stringify(table, null, 2) : plain;
    if (t === 'base64') return toBase64(table != null ? JSON.stringify(table) : plain);
    if (t === 'hex') return toHex(table != null ? JSON.stringify(table) : plain);
    if (t === 'upper') return String(table != null ? JSON.stringify(table) : plain).toUpperCase();
    if (t === 'lower') return String(table != null ? JSON.stringify(table) : plain).toLowerCase();
    throw new Error('unknown to format: ' + t);
  }
  // fileConversionRun: same envelope as the pjs (discord flag wraps a fence-safe codeblock).
  function runFileConversion(params) {
    var p = params || {};
    var data = sanitizeCode(p.data, MAX_FILE_CHARS);
    if (!data) return { ok: false, action: 'fileConversion', format: 'text', error: 'missing required param: data' };
    var from = sanitizeProse(p.from, 20) || 'auto';
    var to = sanitizeProse(p.to, 20) || 'text';
    var discord = (p.discord === '1' || p.discord === 'true' || p.discord === 'yes' || p.discord === true);
    var lang = sanitizeProse(p.lang, 20);
    if (!lang) lang = (to === 'json') ? 'json' : (to === 'csv') ? 'csv' : '';
    try {
      var output = convert(data, from, to);
      var truncated = output.length > 50000;
      var shown = truncated ? output.slice(0, 50000) + '\n…[output truncated to 50000 chars]' : output;
      return { ok: true, action: 'fileConversion', format: 'text', from: from, to: to,
        inputChars: data.length, outputChars: output.length, truncated: truncated,
        discord: discord, lang: lang, output: shown };
    } catch (e) {
      return { ok: false, action: 'fileConversion', format: 'text',
        error: String((e && e.message) || e) };
    }
  }

  // ---- keywords / search ----
  function extractKeywords(str, n) {
    var stop = {};
    STOPWORDS.split(/\s+/).forEach(function (w) { stop[w] = true; });
    var words = String(str || '').toLowerCase().split(/[^a-z0-9#@.+-]+/).filter(function (w) { return w.length > 2 && !stop[w]; });
    var freq = {};
    var i;
    for (i = 0; i < words.length; i++) freq[words[i]] = (freq[words[i]] || 0) + 1;
    var seen = {}, uniq = [];
    for (i = 0; i < words.length; i++) if (!seen[words[i]]) { seen[words[i]] = true; uniq.push(words[i]); }
    uniq.sort(function (a, b) { return (freq[b] || 0) - (freq[a] || 0); });
    return uniq.slice(0, Math.max(1, n || 8));
  }
  function pickRandomN(pool, count, exclude) {
    var ex = {};
    (exclude || []).forEach(function (x) { ex[x] = true; });
    var bag = (pool || []).filter(function (v) { return !ex[String(v)]; }).map(String);
    for (var i = bag.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp;
    }
    return bag.slice(0, count);
  }
  function expandTemplate(query, expansion) {
    var tpl = randomPick(SEARCH_QUERY_TEMPLATES);
    return tpl.split('%%QUERY%%').join(query).split('%%EXPAND%%').join(expansion);
  }
  // buildSearchAnalysis: deterministic mirror of the pjs searchAnalysisRun (backend 6 engines).
  function buildSearchAnalysis(params) {
    var p = params || {};
    var query = sanitizeProse(p.query, 400);
    if (!query) return { ok: false, action: 'searchAnalysis', format: 'json', error: 'missing required param: query' };
    var engines = String(p.engine || 'all').toLowerCase().split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (engines.indexOf('all') >= 0) engines = ['google', 'bing', 'ddg', 'youtube', 'github', 'stackoverflow'];
    var count = clampInt(p.count, 5, 1, 10);
    var keywords = extractKeywords(query, count);
    var expansions = [];
    var i;
    for (i = 0; i < count; i++) expansions.push(randomPick(KEYWORD_EXPANSIONS));
    var queries = [];
    for (i = 0; i < engines.length; i++) {
      var base = SEARCH_ENGINES[engines[i]];
      if (!base) continue;
      var v1 = expandTemplate(query, randomPick(KEYWORD_EXPANSIONS));
      var v2 = '"' + query + '"';
      var v3 = query + ' ' + expansions[Math.floor(Math.random() * expansions.length)];
      queries.push({ engine: engines[i], url: base + encodeURIComponent(query), variants: [v1, v2, v3] });
    }
    return { ok: true, action: 'searchAnalysis', format: 'json',
      originalQuery: query, normalizedQuery: query, keywords: keywords,
      expansions: expansions, queries: queries, note: queries.length + ' search strategies formulated.' };
  }
  // Extended routing (bridge.js synthesis): normalize requested engines, merge backend
  // rows with local fallback URL rows, always covering reddit/wikipedia/arxiv.
  function normalizeEngines(engines, defaults) {
    var rawList = Array.isArray(engines) ? engines : String(engines || '').split(',').map(function (e) { return e.trim(); }).filter(Boolean);
    var dflt = defaults || ['google', 'ddg', 'github', 'reddit', 'youtube'];
    var out = [];
    var list = rawList.length ? rawList : dflt;
    for (var i = 0; i < list.length; i++) {
      var key = ENGINE_ALIASES[String(list[i]).toLowerCase()] || String(list[i]).toLowerCase();
      if (key === 'all') {
        Object.keys(SEARCH_URLS).forEach(function (k) { if (out.indexOf(k) < 0) out.push(k); });
      } else if (SEARCH_URLS[key] && out.indexOf(key) < 0) {
        out.push(key);
      }
    }
    return out.length ? out : ['google', 'ddg'];
  }
  function queryVariants(query, count) {
    return ['"' + query + '"', query + ' guide', query + ' examples',
      query + ' documentation', query + ' comparison', query + ' deep dive',
      query + ' troubleshooting', query + ' best practices', query + ' tutorial',
      query + ' faq'].slice(0, Math.max(1, Math.min(10, count || 5)));
  }
  function buildSearchRoutes(query, opts) {
    var o = opts || {};
    var q = sanitizeProse(query, 400);
    var engines = normalizeEngines(o.engines);
    var count = clampInt(o.count, 5, 1, 10);
    var backend = null;
    try {
      var res = buildSearchAnalysis({ query: q, engine: engines.filter(function (e) { return !!SEARCH_ENGINES[e]; }).join(',') || 'google', count: count });
      backend = (res && res.ok) ? res : null;
    } catch (e) { backend = null; }
    var byEngine = {};
    ((backend && backend.queries) || []).forEach(function (row) { if (row && row.engine) byEngine[String(row.engine)] = row; });
    var rows = engines.map(function (engine) {
      if (byEngine[engine]) return byEngine[engine];
      return { engine: engine, url: SEARCH_URLS[engine] + encodeURIComponent(q), variants: queryVariants(q, count) };
    });
    return { ok: true, action: 'searchAnalysis', originalQuery: q, queries: rows,
      keywords: extractKeywords(q, count), source: backend ? 'perchance' : 'local_fallback' };
  }

  // ---- image prompt synthesis + analysis builders (deterministic; no plugin calls) ----
  function synthesizeImagePrompt(subject, p) {
    var o = p || {};
    var clean = sanitizeProse(subject, 800);
    var style = sanitizeProse(o.style, 100) || randomPick(IMAGE_STYLES);
    var mood = sanitizeProse(o.mood, 100) || randomPick(IMAGE_MOODS);
    var quality = sanitizeProse(o.quality, 120) || randomPick(IMAGE_QUALITIES);
    var composition = sanitizeProse(o.composition, 120) || randomPick(IMAGE_COMPOSITIONS);
    var lighting = sanitizeProse(o.lighting, 120) || randomPick(IMAGE_LIGHTINGS);
    var tpl = Math.floor(Math.random() * 4);
    var prompt;
    if (tpl === 0) prompt = clean + ', in ' + style + ' style, ' + mood + ' mood, ' + quality + ', ' + composition + ', ' + lighting;
    else if (tpl === 1) prompt = 'A ' + mood + ' ' + style + ' rendition of ' + clean + '. ' + composition + '. ' + lighting + '. ' + quality + '.';
    else if (tpl === 2) prompt = style + ' artwork featuring ' + clean + '; ' + mood + ' atmosphere; ' + composition + '; ' + lighting + '; ' + quality;
    else prompt = 'Cinematic ' + style + ' scene of ' + clean + ', ' + mood + ', ' + lighting + ', ' + composition + ', ' + quality;
    var negative = sanitizeProse(o.negative, 400) || IMAGE_NEG_FALLBACK;
    var resolution = (RESOLUTIONS.indexOf(o.resolution) >= 0) ? o.resolution : DEFAULT_RESOLUTION;
    var seed = clampInt(o.seed, -1, -1, 999999999);
    var guidance = clampFloat(o.guidance, 7, 1, 30);
    return { subject: clean, prompt: prompt, negativePrompt: negative, resolution: resolution,
      seed: seed, guidance: guidance, style: style, mood: mood,
      quality: quality, composition: composition, lighting: lighting };
  }
  // Hash-pick fallback (bridge.js _localImagePrompt): stable style/mood per subject, no RNG.
  function localImagePrompt(options) {
    var o = options || {};
    var subject = String(o.subject || 'imaginative scene');
    var h = fnv1a(subject);
    var styles = ['cinematic film still', 'digital illustration', 'photorealistic', 'cyberpunk neon'];
    var moods = ['atmospheric', 'epic', 'serene', 'mysterious'];
    var style = o.style || styles[h % styles.length];
    var mood = o.mood || moods[(h >> 8) % moods.length];
    var prompt = subject + ', in ' + style + ' style, ' + mood + ' mood, crisp composition, dramatic lighting, high detail, 4k';
    return { ok: true, action: 'imageAi', mode: 'prompt', prompt: prompt,
      negativePrompt: IMAGE_NEG_FALLBACK, resolution: o.resolution || DEFAULT_RESOLUTION,
      style: style, mood: mood };
  }
  function buildAnalysisPrompt(desc, tagsStr, focus) {
    var lines = [];
    lines.push('Analyze the image described below and produce a detailed, structured visual analysis.');
    if (desc) lines.push('DESCRIPTION:\n' + desc);
    if (tagsStr) lines.push('CONTEXTUAL TAGS:\n' + tagsStr);
    lines.push('ANALYSIS FOCUS:\n' + (focus || []).join('\n'));
    lines.push('OUTPUT FORMAT:\nRespond with a JSON object using exactly these keys: subject, scene, mood, style, colors, lighting, composition, notableDetails, interpretation, suggestedTags (an array of 10 searchable tags). Output only the JSON.');
    return lines.join('\n\n');
  }
  function buildSuggestedSearches(keywords, count) {
    var kw = (keywords && keywords.length) ? keywords.join(' ') : 'image description';
    var out = [];
    for (var i = 0; i < (count || 5); i++) out.push(kw + ' ' + randomPick(KEYWORD_EXPANSIONS));
    return out;
  }
  function deriveVisualTags(description, userTags) {
    var lowered = String(description || '').toLowerCase();
    var rules = {
      portrait: ['portrait', 'face', 'character', 'person'],
      landscape: ['landscape', 'mountain', 'horizon', 'valley', 'forest', 'sea', 'ocean'],
      urban: ['city', 'street', 'neon', 'skyline', 'alley', 'building'],
      night: ['night', 'moon', 'midnight', 'stars', 'dark'],
      cinematic: ['cinematic', 'dramatic', 'rim light', 'film', 'wide angle'],
      fantasy: ['magic', 'dragon', 'rune', 'castle', 'mythic', 'fantasy'],
      scifi: ['cyberpunk', 'spaceship', 'mech', 'robot', 'neon', 'orbit']
    };
    var tags = [];
    var seen = {};
    (userTags || []).forEach(function (t) {
      var v = String(t).toLowerCase();
      if (v && !seen[v]) { seen[v] = true; tags.push(v); }
    });
    Object.keys(rules).forEach(function (label) {
      if (seen[label]) return;
      var needles = rules[label];
      for (var i = 0; i < needles.length; i++) {
        if (lowered.indexOf(needles[i]) >= 0) { tags.push(label); break; }
      }
    });
    return tags.slice(0, 20);
  }
  function buildImageAnalysis(params) {
    var p = params || {};
    var description = sanitizeProse(p.description, 4000);
    var userTags = String(p.tags || '').split(',').map(function (t) { return sanitizeProse(t, 60); }).filter(Boolean);
    if (Array.isArray(p.tags)) userTags = p.tags.map(function (t) { return sanitizeProse(t, 60); }).filter(Boolean);
    if (!description && userTags.length === 0) {
      return { ok: false, action: 'imageAnalysis', format: 'json', error: 'missing required param: description or tags' };
    }
    var keywords = extractKeywords(description, 8);
    function uniq(arr) {
      var seen = {}, out = [];
      arr.forEach(function (x) { if (x && !seen[x]) { seen[x] = true; out.push(x); } });
      return out;
    }
    var subjectTags = uniq(userTags.concat(pickRandomN(ANALYSIS_SUBJECT_TAGS, 3, userTags)));
    var sceneTags = pickRandomN(ANALYSIS_SCENE_TAGS, 3, userTags.concat(subjectTags));
    var moodTags = pickRandomN(ANALYSIS_MOOD_TAGS, 3, userTags.concat(sceneTags));
    var styleTags = pickRandomN(ANALYSIS_STYLE_TAGS, 3, userTags.concat(moodTags));
    var focus = pickRandomN(ANALYSIS_FOCUS, 3, []);
    var allTags = uniq(subjectTags.concat(sceneTags).concat(moodTags).concat(styleTags));
    var prompt = buildAnalysisPrompt(description, allTags.join(', '), focus);
    return { ok: true, action: 'imageAnalysis', format: 'json', description: description,
      keywords: keywords, tags: { subject: subjectTags, scene: sceneTags, mood: moodTags, style: styleTags },
      focus: focus, prompt: prompt, suggestedSearches: buildSuggestedSearches(keywords, 5),
      derivedTags: deriveVisualTags(description, userTags), descriptionBased: true,
      note: "Feed 'prompt' to a vision-capable model, or send it through textAi with task=json." };
  }

  return {
    MAX_INPUT_CHARS: MAX_INPUT_CHARS, MAX_OUTPUT_CHARS: MAX_OUTPUT_CHARS,
    MAX_FILE_CHARS: MAX_FILE_CHARS, DEFAULT_RESOLUTION: DEFAULT_RESOLUTION,
    IMAGE_STYLES: IMAGE_STYLES, IMAGE_MOODS: IMAGE_MOODS, IMAGE_QUALITIES: IMAGE_QUALITIES,
    IMAGE_COMPOSITIONS: IMAGE_COMPOSITIONS, IMAGE_LIGHTINGS: IMAGE_LIGHTINGS,
    IMAGE_NEG_FALLBACK: IMAGE_NEG_FALLBACK,
    ANALYSIS_FOCUS: ANALYSIS_FOCUS, ANALYSIS_SUBJECT_TAGS: ANALYSIS_SUBJECT_TAGS,
    ANALYSIS_SCENE_TAGS: ANALYSIS_SCENE_TAGS, ANALYSIS_MOOD_TAGS: ANALYSIS_MOOD_TAGS,
    ANALYSIS_STYLE_TAGS: ANALYSIS_STYLE_TAGS,
    KEYWORD_EXPANSIONS: KEYWORD_EXPANSIONS, SEARCH_QUERY_TEMPLATES: SEARCH_QUERY_TEMPLATES,
    SEARCH_ENGINES: SEARCH_ENGINES, SEARCH_URLS: SEARCH_URLS,
    sanitizeProse: sanitizeProse, sanitizeCode: sanitizeCode,
    clampInt: clampInt, clampFloat: clampFloat,
    truncateForDiscord: truncateForDiscord, codeblock: codeblock, markdownTable: markdownTable,
    parseCSV: parseCSV, rowsToObjects: rowsToObjects, jsonToCsv: jsonToCsv,
    jsonToMarkdownTable: jsonToMarkdownTable,
    toBase64: toBase64, fromBase64: fromBase64, toHex: toHex, fromHex: fromHex,
    detectFormat: detectFormat, convert: convert, runFileConversion: runFileConversion,
    extractKeywords: extractKeywords, pickRandomN: pickRandomN,
    buildSearchAnalysis: buildSearchAnalysis, normalizeEngines: normalizeEngines,
    queryVariants: queryVariants, buildSearchRoutes: buildSearchRoutes,
    synthesizeImagePrompt: synthesizeImagePrompt, localImagePrompt: localImagePrompt,
    buildAnalysisPrompt: buildAnalysisPrompt, buildSuggestedSearches: buildSuggestedSearches,
    deriveVisualTags: deriveVisualTags, buildImageAnalysis: buildImageAnalysis
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ChloeDataUtils;
