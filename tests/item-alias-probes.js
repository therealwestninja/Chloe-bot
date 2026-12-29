// R4 alias + beats-run + skill gates — panel + live wire legs.
// Run: page_eval {path:"src/tests/item-alias-probes.js"}. Returns {pass, checks}.
// Net-zero: alias.list / skillgate.get are read-only; beats.run + skillgate.set
// exercised via REFUSALS only (unknown id / bad op / unknown skill — no writes,
// no modlog lines). A stale shell (pre-v142) answers 'unknown command' — legs
// then prove loud failure + unchanged live state instead of new behavior
// (re-run after user Stop+Start).
// Restores: lastSkillGates/lastAliasMap/lastBeatsText, input paint, __hamHold.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || detail === 0 ? detail : '') }); if (!ok) { try { console.error('[wire:ALIAS]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
return (async function () {
try {
  window.__hamHold = true;   // park the 5s refresh while we drive forced states
  const ids = ['aliasList', 'aliasNameInput', 'aliasExpInput', 'aliasAddBtn',
    'skillBeatsList', 'skillGateSummary', 'gateGroupSel', 'gateKindSel', 'gateIdInput', 'gateBanBtn', 'gateUnbanBtn'];
  const missing = ids.filter(id => !byId(id));
  ck('A0-exists', missing.length === 0, missing.length ? ('missing: ' + missing.join(',')) : 'R4 card parts present');

  // snapshot live-driven state, restore at the end
  const keepGates = (typeof lastSkillGates !== 'undefined') ? lastSkillGates : null;
  const keepAlias = (typeof lastAliasMap !== 'undefined') ? lastAliasMap : null;
  const keepBeats = (typeof lastBeatsText !== 'undefined') ? lastBeatsText : '';

  // A1 — forced render + degrade (no wire)
  if (!missing.length) {
    try {
      lastAliasMap = { quiz: { expansion: 'skills search {args}' }, hi: { expansion: 'skills' } };
      renderAliases();
      const at = byId('aliasList').textContent || '';
      ck('A1-alias', /quiz/.test(at) && /skills search/.test(at), 'alias rows painted');
      lastBeatsText = '- lull (due in 5m)\n- daily (due in 1h)';
      renderBeats();
      const bt = byId('skillBeatsList').textContent || '';
      const runBtns = byId('skillBeatsList').querySelectorAll('button');
      ck('A1-beats', /lull/.test(bt) && runBtns.length === 2 && runBtns[0].textContent === 'Run-Now', 'beat rows + Run-Now painted');
      lastSkillGates = { skills: { recaplore: { enabled: false } }, groups: { review: { channels: ['1'], users: [] } } };
      renderGateSummary();
      const gt = byId('skillGateSummary').textContent || '';
      ck('A1-gates', /review/.test(gt) && /recaplore/.test(gt), 'gate summary painted');
      lastAliasMap = null; lastBeatsText = ''; lastSkillGates = null;
      renderAliases(); renderBeats(); renderGateSummary();
      ck('A1-degrade', /unavailable/.test(byId('aliasList').textContent || '') && /unavailable/.test(byId('skillBeatsList').textContent || '') && /unavailable/.test(byId('skillGateSummary').textContent || ''), 'notes shown without values (old engine)');
    } catch (e) { ck('A1-render', false, String((e && e.message) || e)); }
    try { lastSkillGates = keepGates; lastAliasMap = keepAlias; lastBeatsText = keepBeats; } catch (e) {}
  } else { ck('A1-alias', false, 'no card'); ck('A1-beats', false, 'no card'); ck('A1-gates', false, 'no card'); ck('A1-degrade', false, 'no card'); }

  // A2 — status echo (aliasCounts + skillgates per channel)
  let st0 = null;
  try { st0 = await call('status', null, 15000); } catch (e) { st0 = null; }
  const base = (st0 && st0.ok && st0.value) ? st0.value : null;
  ck('A2-status', !!base, 'status answers');
  if (base) {
    const hasEcho = (base.aliasCounts && typeof base.aliasCounts === 'object') && (base.skillgates && typeof base.skillgates === 'object');
    ck('A2-echo', hasEcho || !/142/.test(String(base.botVersion || base.version || '')), 'aliasCounts+skillgates echo (' + (hasEcho ? 'v142 live' : 'stale shell, tolerated') + ')');
  } else { ck('A2-echo', false, 'no status'); }

  // A3 — live legs, shell-aware (read-only + refusals only, zero writes)
  const ch = (typeof selChannel === 'function') ? selChannel() : null;
  let al = null;
  try { al = await call('alias.list', { channelId: ch }, 15000); } catch (e) { al = null; }
  const live = !!(al && al.ok && al.value);
  const stale = !!(al && !al.ok && /unknown command/.test(al.reason || ''));
  ck('A3-wire', live || stale, live ? 'alias.list answers' : ('stale shell: ' + ((al && al.reason) || 'no wire')));
  if (live) {
    ck('A3-shape', al.value.aliases && typeof al.value.aliases === 'object' && typeof al.value.count === 'number', 'map + count echo');
    let sg = null;
    try { sg = await call('skillgate.get', { channelId: ch }, 15000); } catch (e) { sg = null; }
    ck('A3-gates', !!(sg && sg.ok && sg.value && sg.value.gates && Array.isArray(sg.value.custom) && typeof sg.value.beats === 'string'), 'gates + custom + beats echo');
    let br = null;
    try { br = await call('beats.run', { channelId: ch, id: 'no-such-beat-xyz' }, 15000); } catch (e) { br = null; }
    ck('A3-run-refuse', !!(br && !br.ok && /no beat/.test(br.reason || '')), 'unknown beat refused (' + ((br && (br.reason || br.error)) || 'no wire') + ')');
    let bo = null;
    try { bo = await call('skillgate.set', { channelId: ch, op: 'frobnicate' }, 15000); } catch (e) { bo = null; }
    ck('A3-badop', !!(bo && !bo.ok && /op must be/.test(bo.reason || '')), 'bad op refused (' + ((bo && (bo.reason || bo.error)) || 'no wire') + ')');
    let un = null;
    try { un = await call('skillgate.set', { channelId: ch, op: 'enable', name: 'nope-not-real', on: true }, 15000); } catch (e) { un = null; }
    ck('A3-unknown', !!(un && !un.ok && /no skill/.test(un.reason || '')), 'unknown skill refused (' + ((un && (un.reason || un.error)) || 'no wire') + ')');
    let ad = null;
    try { ad = await call('alias.add', { channelId: ch, name: 'BAD NAME!', expansion: 'skills' }, 15000); } catch (e) { ad = null; }
    ck('A3-badname', !!(ad && !ad.ok), 'bad alias name refused (' + ((ad && (ad.reason || ad.error)) || 'no wire') + ')');
    // no writes happened: count unchanged
    let al2 = null;
    try { al2 = await call('alias.list', { channelId: ch }, 15000); } catch (e) { al2 = null; }
    ck('A3-netzero', !!(al2 && al2.ok && al2.value.count === al.value.count), 'count ' + al.value.count + ' -> ' + ((al2 && al2.ok && al2.value.count) ?? '?'));
    try { lastSkillGates = keepGates; lastAliasMap = keepAlias; lastBeatsText = keepBeats; renderAliases(); renderBeats(); renderGateSummary(); } catch (e) {}
  } else if (stale) {
    let sv = null;
    try { sv = await call('skillgate.get', { channelId: ch }, 15000); } catch (e) { sv = null; }
    ck('A3-stale-refuse', !!(sv && !sv.ok && /unknown command/.test(sv.reason || '')), 'skillgate.get refused loud (' + ((sv && sv.reason) || 'no wire') + ')');
    let al2 = null;
    try { al2 = await call('alias.list', { channelId: ch }, 15000); } catch (e) { al2 = null; }
    ck('A3-stale-untouched', !(al2 && al2.ok), 'no alias state served by the stale shell');
    ck('A3-netzero', true, 'nothing to restore (nothing changed)');
    try { lastSkillGates = keepGates; lastAliasMap = keepAlias; lastBeatsText = keepBeats; } catch (e) {}
  } else { ck('A3-shape', false, 'no wire'); ck('A3-gates', false, 'no wire'); ck('A3-run-refuse', false, 'no wire'); ck('A3-badop', false, 'no wire'); ck('A3-unknown', false, 'no wire'); ck('A3-badname', false, 'no wire'); ck('A3-netzero', false, 'no wire'); }

  try { window.__hamHold = false; } catch (e2) {}
} catch (e) { ck('A0-no-throw', false, String((e && e.message) || e)); try { window.__hamHold = false; } catch (e2) {} }
const pass = checks.every(c => c.ok);
return { pass, checks };
})();
