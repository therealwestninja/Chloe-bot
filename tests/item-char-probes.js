// Item CHAR probes — character import helpers (pure) + fetchRetry (injected) + ingest sink.
// No network, no live writes. CHARSTATE/DOM touched by C5 are snapshotted + restored.
// Run: page_eval {path:"src/tests/item-char-probes.js"}. Returns {pass, checks}.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:CHAR]', id, detail); } catch (e) {} } }
const charStateBk = JSON.stringify(CHARSTATE);
const charListEl = document.getElementById('charList');
const charListBk = charListEl ? charListEl.innerHTML : null;
const charCardBk = document.getElementById('charListCard') ? document.getElementById('charListCard').style.display : null;
const charStatusBk = document.getElementById('charStatus') ? document.getElementById('charStatus').textContent : null;
function restore() {
  try { const s = JSON.parse(charStateBk); Object.keys(CHARSTATE).forEach(k => delete CHARSTATE[k]); Object.assign(CHARSTATE, s); } catch (e) {}
  if (charListEl && charListBk !== null) charListEl.innerHTML = charListBk;
  if (charCardBk !== null) document.getElementById('charListCard').style.display = charCardBk;
  if (charStatusBk !== null) document.getElementById('charStatus').textContent = charStatusBk;
}
try {
  // C1 — file-id extraction: all three link forms + bare id + rejects
  const id24 = 'abcdef1234567890abcdef12';
  ck('C1-share-link', charExtractFileId('https://perchance.org/foo?data=xyz~' + id24 + '.gz') === id24 + '.gz', 'share link');
  ck('C1-uploads-link', charExtractFileId('https://user.uploads.dev/file/' + id24) === id24 + '.gz', 'uploads link');
  ck('C1-bare-id', charExtractFileId(id24) === id24 + '.gz' && charExtractFileId(id24 + '.gz') === id24 + '.gz', 'bare id ± suffix');
  ck('C1-rejects', charExtractFileId('hello') === null && charExtractFileId('abc123') === null && charExtractFileId('') === null, 'junk rejected');
  // C2 — lenient JSON: strict, scavenged, hopeless
  ck('C2-strict', JSON.stringify(charParseJsonLoose('{"a":1}')) === '{"a":1}', 'strict parse');
  ck('C2-scavenge', JSON.stringify(charParseJsonLoose('prefix {"a":2} trailing')) === '{"a":2}', 'scavenged');
  ck('C2-hopeless', charParseJsonLoose('no braces at all') === null, 'null on junk');
  // C3 — normalize: folds, defaults, skips presets, never mutates input
  const inp = { systemMessage: 'be kind', generalWritingInstructions: '@roleplay1', reminderMessage: 'smile' };
  const snap = JSON.stringify(inp);
  const n = charNormalize(inp);
  ck('C3-fold', n.instruction.includes('be kind') && n.instruction.includes('Keep in mind: smile') && !n.instruction.includes('@roleplay1'), 'fold+skip: ' + n.instruction.slice(0, 60));
  ck('C3-default-name', n.name === 'Unnamed', 'default name');
  ck('C3-pure', JSON.stringify(inp) === snap, 'input unmutated');
  // C4 — fetchRetry with injected transport (no waiting: sleep resolves instantly)
  const noSleep = () => Promise.resolve();
  const mkRes = (ok, status) => ({ ok, status, headers: { get: () => null } });
  let calls = 0;
  const flaky = () => { calls++; return Promise.resolve(calls < 3 ? mkRes(false, 500) : mkRes(true, 200)); };
  const r1 = await fetchRetry('http://x', { fetchImpl: flaky, sleep: noSleep, baseMs: 1, capMs: 2 });
  ck('C4-retry-then-ok', r1.ok && calls === 3, 'ok after 3 attempts');
  let calls404 = 0;
  const r404 = await fetchRetry('http://x', { fetchImpl: () => { calls404++; return Promise.resolve(mkRes(false, 404)); }, sleep: noSleep });
  ck('C4-404-fast', !r404.ok && calls404 === 1, 'non-retryable handed back');
  let netCalls = 0;
  const rNet = await fetchRetry('http://x', { fetchImpl: () => { netCalls++; return netCalls < 2 ? Promise.reject(new Error('down')) : Promise.resolve(mkRes(true, 200)); }, sleep: noSleep });
  ck('C4-net-retry', rNet.ok && netCalls === 2, 'network blip retried');
  // C5 — ingest sink: good object populates, junk fails clean
  const good = charIngestObject({ name: 'Probe', roleInstruction: 'be brief' }, 'probe');
  ck('C5-ingest-ok', good === true && CHARSTATE.chars.length === 1 && CHARSTATE.chars[0].name === 'Probe', 'one char picked up');
  const bad = charIngestObject(null, 'probe');
  ck('C5-ingest-null', bad === false, 'null rejected');
  const empty = charIngestObject({ nope: 1 }, 'probe');
  ck('C5-ingest-empty', empty === false, 'charless rejected');
  // C6 — PK sample: system+members, proxy_tags→brackets, display wins, unknown→extra
  const pkIn = { system: { name: 'Starfall', description: 'a plural system' }, members: [
    { name: 'ash', display_name: 'Ash', description: 'brave', avatar_url: 'https://x/y.png', pronouns: 'they/them', color: 'ff0000', proxy_tags: [{ prefix: '[', suffix: ']' }] },
    { name: 'quiet-one' }
  ] };
  const pkSnap = JSON.stringify(pkIn);
  const pk = (typeof parsePkSystem === 'function') ? parsePkSystem(pkIn) : null;
  ck('C6-pk-shape', !!pk && pk.ok === true && pk.members.length === 2, 'parsed 2 rows');
  ck('C6-pk-names', !!pk && pk.ok && pk.members[0].name === 'Ash' && pk.members[1].name === 'quiet-one', 'display wins, fallback ok');
  ck('C6-pk-brackets', !!pk && pk.ok && JSON.stringify(pk.members[0].brackets) === JSON.stringify(['[text]']), 'proxy_tags→[text]');
  ck('C6-pk-extra', !!pk && pk.ok && pk.members[0].extra && pk.members[0].extra.pronouns === 'they/them', 'unknown→extra');
  ck('C6-pk-pure', JSON.stringify(pkIn) === pkSnap, 'input unmutated');
  // C7 — Tupper sample: members+groups resolve, brackets pairs, legacy tuppers compat
  const tuIn = { members: [
    { name: 'Rook', nick: 'Rookery', description: 'schemes', avatar_url: 'https://x/r.png', brackets: ['[', ']', '>', ''], group_id: 7, tag: 'rook', birthday: '2000-01-01', posts: 5 }
  ], groups: [{ id: 7, name: 'Crows' }] };
  const tu = (typeof parseTupperExport === 'function') ? parseTupperExport(tuIn) : null;
  ck('C7-tu-shape', !!tu && tu.ok === true && tu.members.length === 1, 'parsed 1 row');
  ck('C7-tu-name', !!tu && tu.ok && tu.members[0].name === 'Rook', 'name wins over nick');
  ck('C7-tu-brackets', !!tu && tu.ok && JSON.stringify(tu.members[0].brackets) === JSON.stringify(['[text]', '>text']), 'two pairs');
  ck('C7-tu-group', !!tu && tu.ok && tu.members[0].extra && tu.members[0].extra.group === 'Crows', 'group_id resolved, first-wins');
  const tuLeg = (typeof parseTupperExport === 'function') ? parseTupperExport({ tuppers: [{ name: 'Old', brackets: ['{', '}'] }] }) : null;
  ck('C7-tu-legacy', !!tuLeg && tuLeg.ok === true && tuLeg.members.length === 1 && tuLeg.members[0].name === 'Old', 'legacy tuppers compat');
  // C8 — hostile proto: dropped, never assigned
  const evil = JSON.parse('{"system":{"name":"E"},"members":[{"name":"M","__proto__":{"polluted":"yes"},"constructor":{"x":1}}]}');
  const ev = (typeof parsePkSystem === 'function') ? parsePkSystem(evil) : null;
  ck('C8-proto', !!ev && ev.ok && (!ev.members[0].extra || ev.members[0].extra.polluted === undefined) && ({}).polluted === undefined, 'proto dropped, Object clean');
  // C9 — bracket-missing: present-but-bad row dropped w/ counts; absent-brackets row imports
  const badPairs = (typeof bracketPairsOf === 'function') ? bracketPairsOf(['text', 42, '']) : null;
  ck('C9-bad-pairs', !!badPairs && badPairs.pairs.length === 0, 'bad pairs yield none');
  const pkMix = (typeof parsePkSystem === 'function') ? parsePkSystem({ system: { name: 'S' }, members: [{ name: 'Bad', brackets: ['text'] }, { name: 'Fine' }] }) : null;
  ck('C9-mixed', !!pkMix && pkMix.ok && pkMix.members.length === 1 && pkMix.members[0].name === 'Fine' && /1/.test(pkMix.notes.join(' ')), 'bad row dropped w/ counts');
  // C10 — caps: overlong tag/bracket-side dropped w/ counts; 200-row cap
  const big = { members: [{ name: 'T1', brackets: ['[', ']'], tag: new Array(150).join('t') }] };
  const bigR = (typeof parseTupperExport === 'function') ? parseTupperExport(big) : null;
  ck('C10-tagcap', !!bigR && bigR.ok === false && /nothing importable/.test(bigR.reason || '') && /tag/.test(bigR.reason || ''), 'overlong tag refused w/ counts: ' + ((bigR && bigR.reason) || ''));
  const many = { system: { name: 'Big' }, members: [] };
  for (let i = 0; i < 250; i++) many.members.push({ name: 'm' + i });
  const manyR = (typeof parsePkSystem === 'function') ? parsePkSystem(many) : null;
  ck('C10-rowcap', !!manyR && manyR.ok && manyR.members.length === 200 && /250/.test(manyR.notes.join(' ')), 'first 200 win w/ counts');
  // C11 — no-mutation across both parsers
  ck('C11-pure', JSON.stringify(tuIn) === JSON.stringify({ members: [{ name: 'Rook', nick: 'Rookery', description: 'schemes', avatar_url: 'https://x/r.png', brackets: ['[', ']', '>', ''], group_id: 7, tag: 'rook', birthday: '2000-01-01', posts: 5 }], groups: [{ id: 7, name: 'Crows' }] }), 'tupper input unmutated');
  // C12 — ingest integration: PK/Tupper pastes populate CHARSTATE + honest status
  const ingPk = charIngestObject(pkIn, 'probe-pk');
  ck('C12-ingest-pk', ingPk === true && CHARSTATE.chars.length === 2 && CHARSTATE.chars[0].brackets.length === 1, 'pk ingested w/ brackets');
  ck('C12-notes-pk', Array.isArray(CHARSTATE.importNotes) && /Pluralkit/.test(CHARSTATE.importNotes.join(' ')), 'pk notes recorded');
  const ingTu = charIngestObject(tuIn, 'probe-tu');
  ck('C12-ingest-tu', ingTu === true && CHARSTATE.chars.length === 1 && CHARSTATE.chars[0].name === 'Rook', 'tupper ingested');
  const ingEmpty = charIngestObject({ members: [] }, 'probe-empty');
  ck('C12-ingest-empty', ingEmpty === false && /nothing importable/i.test(document.getElementById('charStatus').textContent), 'empty honest');
  // C13 — docs: About +3 lines + tile note name PK/Tupper
  ck('C13-about', [...document.querySelectorAll('#pane_about .note')].some(function (el) { return /Pluralkit|Tupperbox/.test(el.textContent || ''); }), 'About names PK/Tupper');
  ck('C13-tile', /Pluralkit|Tupperbox/.test(document.querySelector('#charDrop') ? document.querySelector('#charDrop').parentElement.textContent : ''), 'tile names PK/Tupper');
} catch (e) { ck('C0-no-throw', false, String((e && e.message) || e)); }
restore();
const pass = checks.every(c => c.ok);
return { pass, checks };
