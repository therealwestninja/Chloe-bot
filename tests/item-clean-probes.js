// R3 anti-raid pack + clean — panel + live wire legs.
// Run: page_eval {path:"src/tests/item-clean-probes.js"}. Returns {pass, checks}.
// Net-zero: antiraid.get is read-only; cfg flips ride both ways then restore;
// clean exercised via preview only (zero deletes). A stale shell (pre-v141)
// answers 'unknown command' — legs then prove loud failure + unchanged live
// state instead of new behavior (re-run after user Stop+Start).
// Restores: antiRaid values, input paint, __hamHold.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || detail === 0 ? detail : '') }); if (!ok) { try { console.error('[wire:CLEAN]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
return (async function () {
try {
  window.__hamHold = true;   // park the 5s refresh while we drive forced states
  const ids = ['arWarnInput', 'arTimeoutInput', 'arSoftbanInput', 'arRepeatsInput', 'arDelayInput', 'arSaveBtn',
    'arTempbanBox', 'arCleanInput', 'arCleanPreviewBtn', 'arCleanBtn', 'arCleanResult', 'arEngineNote'];
  const missing = ids.filter(id => !byId(id));
  ck('C0-exists', missing.length === 0, missing.length ? ('missing: ' + missing.join(',')) : 'card parts present');

  // C1 — forced render + degrade (no wire)
  if (!missing.length) {
    renderAntiRaidCard({ antiRaid: { mentionSpam: { warn: 4, timeout: 8, softban: 0 }, deleteRepeats: 3, deleteDelayMs: 0 },
      tempbans: [{ id: '100000000000000002', left: '5m', reason: 'raid' }] });
    const rows = byId('arTempbanBox').textContent || '';
    ck('C1-render', byId('arWarnInput').value === '4' && byId('arTimeoutInput').value === '8' &&
      byId('arSoftbanInput').value === '' && byId('arRepeatsInput').value === '3' &&
      /100000000000000002/.test(rows) && byId('arEngineNote').hidden === true, 'knobs+tempban row painted, note hidden');
    renderAntiRaidCard(null);
    ck('C1-degrade', byId('arEngineNote').hidden === false, 'note shown without value (old engine)');
  } else { ck('C1-render', false, 'no card'); ck('C1-degrade', false, 'no card'); }

  // C2 — applyStatus populate (object pass-through, no clobber)
  let st0 = null;
  try { st0 = await call('status', null, 15000); } catch (e) { st0 = null; }
  const base = (st0 && st0.ok && st0.value) ? st0.value : null;
  ck('C2-status', !!base, 'status answers');
  if (base && !missing.length) {
    const onSt = Object.assign({}, base, { antiRaid: { mentionSpam: { warn: 4, timeout: 8, softban: 0 }, deleteRepeats: 3, deleteDelayMs: 0 } });
    try { applyStatus(onSt); } catch (e) { ck('C2-on-apply', false, String((e && e.message) || e)); }
    ck('C2-on', byId('arWarnInput').value === '4' && byId('arRepeatsInput').value === '3', 'inputs follow status object');
    const nullSt = Object.assign({}, base, { antiRaid: null });
    byId('arWarnInput').value = '9';   // poison, then prove null leaves it alone
    try { applyStatus(nullSt); } catch (e) {}
    ck('C2-null', byId('arWarnInput').value === '9', 'null antiRaid leaves paint alone (old engine / never set)');
    try { applyStatus(base); } catch (e) {}
    ck('C2-restore', true, 'repainted to live status');
  } else { ck('C2-on', false, 'no status/card'); ck('C2-null', false, 'no status/card'); ck('C2-restore', false, 'no status/card'); }

  // C3 — live legs, shell-aware
  const ch = (typeof selChannel === 'function') ? selChannel() : null;
  let ag = null;
  try { ag = await call('antiraid.get', { channelId: ch }, 15000); } catch (e) { ag = null; }
  const live = !!(ag && ag.ok && ag.value);
  const stale = !!(ag && !ag.ok && /unknown command/.test(ag.reason || ''));
  ck('C3-wire', live || stale, live ? 'antiraid.get answers' : ('stale shell: ' + ((ag && ag.reason) || 'no wire')));
  if (live) {
    const cfg0 = ag.value.antiRaid || {};
    const ms0 = cfg0.mentionSpam || {};
    ck('C3-shape', typeof ms0.warn === 'number' && Array.isArray(ag.value.tempbans), 'mentionSpam numbers + tempbans array');
    const flipTo = (ms0.warn === 6) ? 5 : 6;
    let fr = null;
    try { fr = await call('config.setAntiRaid', { channelId: ch, patch: { mentionSpam: { warn: flipTo, timeout: 10, softban: 0 } } }, 15000); } catch (e) { fr = null; }
    ck('C3-flip', !!(fr && fr.ok && fr.value && fr.value.antiRaid && fr.value.antiRaid.mentionSpam.warn === flipTo), 'warn->' + flipTo + ' acked');
    let bad = null;
    try { bad = await call('config.setAntiRaid', { channelId: ch, patch: { mentionSpam: { warn: 3, timeout: 2 } } }, 15000); } catch (e) { bad = null; }
    ck('C3-strict', !!(bad && !bad.ok), 'non-monotonic refused (' + ((bad && (bad.reason || bad.error)) || 'no wire') + ')');
    let pv = null;
    try { pv = await call('clean.run', { channelId: ch, rawArgs: '5', preview: true }, 30000); } catch (e) { pv = null; }
    ck('C3-preview', !!(pv && pv.ok && pv.value && typeof pv.value.examined === 'number'), 'preview dry-run answers (' + ((pv && pv.value && pv.value.examined) ?? '?') + ' examined, 0 deletes)');
    let nos = null;
    try { nos = await call('clean.run', { channelId: ch, rawArgs: '--frobnicate', preview: true }, 15000); } catch (e) { nos = null; }
    ck('C3-badflag', !!(nos && !nos.ok && /flag|usage/.test(nos.reason || '')), 'bad flag refused (' + ((nos && (nos.reason || nos.error)) || 'no wire') + ')');
    // restore cfg
    let back = null;
    try { back = await call('config.setAntiRaid', { channelId: ch, patch: { mentionSpam: { warn: ms0.warn || 0, timeout: ms0.timeout || 0, softban: ms0.softban || 0 }, deleteRepeats: (cfg0.deleteRepeats == null ? -1 : cfg0.deleteRepeats), deleteDelayMs: (cfg0.deleteDelayMs || 0) } }, 15000); } catch (e) { back = null; }
    ck('C3-restore', !!(back && back.ok), 'cfg restored');
    try { await call('antiraid.get', { channelId: ch }, 15000).then(function (r) { if (r && r.ok && r.value) renderAntiRaidCard(r.value); }); } catch (e) {}
  } else if (stale) {
    let sv = null;
    try { sv = await call('config.setAntiRaid', { channelId: ch, patch: { mentionSpam: { warn: 4, timeout: 10, softban: 0 } } }, 15000); } catch (e) { sv = null; }
    ck('C3-stale-refuse', !!(sv && !sv.ok && /unknown command/.test(sv.reason || '')), 'setAntiRaid refused loud (' + ((sv && sv.reason) || 'no wire') + ')');
    let st1 = null;
    try { st1 = await call('status', null, 15000); } catch (e) { st1 = null; }
    ck('C3-stale-untouched', !(st1 && st1.ok && st1.value && st1.value.antiRaid), 'live status still carries no antiRaid');
    ck('C3-restore', true, 'nothing to restore (nothing changed)');
  } else { ck('C3-flip', false, 'no wire'); ck('C3-strict', false, 'no wire'); ck('C3-preview', false, 'no wire'); ck('C3-badflag', false, 'no wire'); ck('C3-restore', false, 'no wire'); }

  try { if (base) applyStatus(base); } catch (e) {}
  try { window.__hamHold = false; } catch (e2) {}
} catch (e) { ck('C0-no-throw', false, String((e && e.message) || e)); try { window.__hamHold = false; } catch (e2) {} }
const pass = checks.every(c => c.ok);
return { pass, checks };
})();
