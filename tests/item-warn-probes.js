// R2 warnings points + threshold actions — panel + live wire legs.
// Run: page_eval {path:"src/tests/item-warn-probes.js"}. Returns {pass, checks}.
// Net-zero: warn.list is read-only; cfg flips ride both ways then restore;
// thresholds add/del in pairs (add→del the same row). A stale shell (pre-v140)
// answers 'unknown command' — legs then prove loud failure + unchanged live
// state instead of new behavior (re-run after user Stop+Start).
// Restores: warnCfg values, thresholds, checkbox paint, __hamHold.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || detail === 0 ? detail : '') }); if (!ok) { try { console.error('[wire:WARN]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
return (async function () {
try {
  window.__hamHold = true;   // park the 5s refresh while we drive forced states
  const ids = ['warnAllowCustomChk', 'warnDmChk', 'warnShowModChk', 'warnChannelInput', 'warnChannelSaveBtn',
    'warnActPtsInput', 'warnActActionSel', 'warnActDurInput', 'warnActAddBtn', 'warnActBox',
    'warnLookupInput', 'warnLookupBtn', 'warnLookupResult', 'warnEngineNote'];
  const missing = ids.filter(id => !byId(id));
  ck('W0-exists', missing.length === 0, missing.length ? ('missing: ' + missing.join(',')) : 'card parts present');

  // W1 — forced render + degrade (no wire)
  if (!missing.length) {
    renderWarnCard({ warnCfg: { allowCustom: true, toggleDm: false, showMod: true, warnChannel: '400000000000000006' },
      actions: [{ points: 2, action: 'ignore', durationMs: null }, { points: 5, action: 'timeout', durationMs: 600000 }] });
    const rows = byId('warnActBox').querySelectorAll('[data-warn-del]');
    ck('W1-render', byId('warnAllowCustomChk').checked === true && byId('warnDmChk').checked === false &&
      byId('warnShowModChk').checked === true && byId('warnChannelInput').value === '400000000000000006' &&
      rows.length === 2 && byId('warnEngineNote').hidden === true, 'checkboxes+channel+2 rows painted, note hidden');
    renderWarnCard(null);
    ck('W1-degrade', byId('warnEngineNote').hidden === false, 'note shown without value (old engine)');
  } else { ck('W1-render', false, 'no card'); ck('W1-degrade', false, 'no card'); }

  // W2 — applyStatus populate (full-object pass-through, no clobber)
  let st0 = null;
  try { st0 = await call('status', null, 15000); } catch (e) { st0 = null; }
  const base = (st0 && st0.ok && st0.value) ? st0.value : null;
  ck('W2-status', !!base, 'status answers');
  if (base && !missing.length) {
    const onSt = Object.assign({}, base, { warnCfg: { allowCustom: true, toggleDm: false, showMod: true, warnChannel: '1' } });
    try { applyStatus(onSt); } catch (e) { ck('W2-on-apply', false, String((e && e.message) || e)); }
    ck('W2-on', byId('warnAllowCustomChk').checked === true && byId('warnDmChk').checked === false, 'checkboxes follow status object');
    const nullSt = Object.assign({}, base, { warnCfg: null });
    byId('warnAllowCustomChk').checked = true;   // poison, then prove null leaves it alone
    try { applyStatus(nullSt); } catch (e) {}
    ck('W2-null', byId('warnAllowCustomChk').checked === true, 'null warnCfg leaves paint alone (old engine / never set)');
    try { applyStatus(base); } catch (e) {}
    ck('W2-restore', true, 'repainted to live status');
  } else { ck('W2-on', false, 'no status/card'); ck('W2-null', false, 'no status/card'); ck('W2-restore', false, 'no status/card'); }

  // W3 — live legs, shell-aware
  const ch = (typeof selChannel === 'function') ? selChannel() : null;
  let wl = null;
  try { wl = await call('warn.list', { channelId: ch }, 15000); } catch (e) { wl = null; }
  const live = !!(wl && wl.ok && wl.value);
  const stale = !!(wl && !wl.ok && /unknown command/.test(wl.reason || ''));
  ck('W3-wire', live || stale, live ? 'warn.list answers' : ('stale shell: ' + ((wl && wl.reason) || 'no wire')));
  if (live) {
    const cfg0 = wl.value.warnCfg || {};
    ck('W3-shape', typeof cfg0.allowCustom === 'boolean' && Array.isArray(wl.value.actions), 'warnCfg booleans + actions array');
    // cfg flip both ways, status-verified, restored
    const flip = !cfg0.allowCustom;
    let fr = null;
    try { fr = await call('warn.setCfg', { channelId: ch, patch: { allowCustom: flip } }, 15000); } catch (e) { fr = null; }
    ck('W3-flip', !!(fr && fr.ok && fr.value && fr.value.warnCfg && fr.value.warnCfg.allowCustom === flip), 'allowCustom->' + flip + ' acked');
    let bad = null;
    try { bad = await call('warn.setCfg', { channelId: ch, patch: { allowCustom: 'yes' } }, 15000); } catch (e) { bad = null; }
    ck('W3-strict', !!(bad && !bad.ok), 'non-boolean refused (' + ((bad && (bad.reason || bad.error)) || 'no wire') + ')');
    // threshold add->del pair (net-zero)
    let ad = null;
    try { ad = await call('warn.actions', { channelId: ch, op: 'add', points: 9999, action: 'warn', durationMs: null }, 15000); } catch (e) { ad = null; }
    const added = !!(ad && ad.ok && ad.value && ad.value.actions && ad.value.actions.some(a => a.points === 9999));
    ck('W3-add', added, added ? '9999/warn added' : ('add failed: ' + ((ad && (ad.reason || ad.error)) || 'no wire')));
    if (added) {
      let li = null;
      try { li = await call('warn.actions', { channelId: ch, op: 'list' }, 15000); } catch (e) { li = null; }
      const n = li && li.ok && li.value ? (li.value.findIndex(a => a.points === 9999) + 1) : 0;
      let dl = null;
      try { dl = await call('warn.actions', { channelId: ch, op: 'del', n: n }, 15000); } catch (e) { dl = null; }
      ck('W3-del', n > 0 && !!(dl && dl.ok), 'added row #' + n + ' deleted again');
    } else ck('W3-del', false, 'add failed, nothing to delete');
    // lookup leg (self: use the mod id running this probe)
    let lk = null;
    try { lk = await call('warn.list', { channelId: ch, userId: '100000000000000001' }, 15000); } catch (e) { lk = null; }
    ck('W3-lookup', !!(lk && lk.ok && lk.value && lk.value.summary && typeof lk.value.summary.points === 'number'), 'summary readable');
    // restore cfg
    let back = null;
    try { back = await call('warn.setCfg', { channelId: ch, patch: { allowCustom: !!cfg0.allowCustom, toggleDm: !!cfg0.toggleDm, showMod: !!cfg0.showMod, warnChannel: cfg0.warnChannel || null } }, 15000); } catch (e) { back = null; }
    ck('W3-restore', !!(back && back.ok), 'cfg restored');
    try { await call('warn.list', { channelId: ch }, 15000).then(function (r) { if (r && r.ok && r.value) renderWarnCard(r.value); }); } catch (e) {}
  } else if (stale) {
    // stale shell: prove the save path fails LOUD and live state is untouched
    let sv = null;
    try { sv = await call('warn.setCfg', { channelId: ch, patch: { allowCustom: true } }, 15000); } catch (e) { sv = null; }
    ck('W3-stale-refuse', !!(sv && !sv.ok && /unknown command/.test(sv.reason || '')), 'setCfg refused loud (' + ((sv && sv.reason) || 'no wire') + ')');
    let st1 = null;
    try { st1 = await call('status', null, 15000); } catch (e) { st1 = null; }
    ck('W3-stale-untouched', !(st1 && st1.ok && st1.value && st1.value.warnCfg), 'live status still carries no warnCfg');
    ck('W3-restore', true, 'nothing to restore (nothing changed)');
  } else { ck('W3-flip', false, 'no wire'); ck('W3-strict', false, 'no wire'); ck('W3-add', false, 'no wire'); ck('W3-del', false, 'no wire'); ck('W3-lookup', false, 'no wire'); ck('W3-restore', false, 'no wire'); }

  try { if (base) applyStatus(base); } catch (e) {}
  try { window.__hamHold = false; } catch (e2) {}
} catch (e) { ck('W0-no-throw', false, String((e && e.message) || e)); try { window.__hamHold = false; } catch (e2) {} }
const pass = checks.every(c => c.ok);
return { pass, checks };
})();
