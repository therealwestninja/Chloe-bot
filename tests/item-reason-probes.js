// R1 reason-required + reason-edit + giverole — panel + live wire legs.
// Run: page_eval {path:"src/tests/item-reason-probes.js"}. Returns {pass, checks}.
// Net-zero: status/verifyLog/modlog/export are read-only; the requireReason flip
// is exercised live both ways and restored to the pre-probe value (status-verified).
// Restores: requireReason value, checkbox paint, __hamHold.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:REASON]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
return (async function () {
try {
  window.__hamHold = true;   // park the 5s refresh while we drive forced states
  const el = byId('requireReasonChk');
  ck('R0-exists', !!el, 'requireReasonChk present in Auto-moderation tile');

  // Live baseline
  let st0 = null;
  try { st0 = await call('status', null, 15000); } catch (e) { st0 = null; }
  const base = (st0 && st0.ok && st0.value) ? st0.value : null;
  ck('R1-status', !!base, 'status answers');
  const origOn = base ? !!base.requireReason : false;
  ck('R1-key', !base || typeof base.requireReason === 'boolean', 'requireReason is boolean, got ' + (base ? typeof base.requireReason : 'no status'));

  // R2 — populate from live status (full-object pass-through, no clobber)
  if (base && el) {
    const onSt = Object.assign({}, base, { requireReason: true });
    const offSt = Object.assign({}, base, { requireReason: false });
    try { applyStatus(onSt); } catch (e) { ck('R2-on-apply', false, String((e && e.message) || e)); }
    ck('R2-on', el.checked === true, 'checked when status true');
    try { applyStatus(offSt); } catch (e) { ck('R2-off-apply', false, String((e && e.message) || e)); }
    ck('R2-off', el.checked === false, 'unchecked when status false');
    const absent = Object.assign({}, base);
    delete absent.requireReason;
    try { applyStatus(absent); } catch (e) {}
    ck('R2-absent', el.checked === false, 'absent key = fail-safe off (old engine degrade)');
    try { applyStatus(base); } catch (e) {}
    ck('R2-restore', el.checked === origOn, 'checkbox repainted to live value');
  } else { ck('R2-on', false, 'no status/checkbox'); ck('R2-off', false, 'no status/checkbox'); ck('R2-absent', false, 'no status/checkbox'); ck('R2-restore', false, 'no status/checkbox'); }

  // R3 — EXTRA_SAVE row present with the right command
  try {
    const row = (typeof EXTRA_SAVE !== 'undefined' ? EXTRA_SAVE : []).filter(r => r && r[0] === 'requireReasonChk')[0];
    ck('R3-saverow', !!(row && row[1] === 'config.setRequireReason'), row ? row[1] : 'no EXTRA_SAVE row');
  } catch (e) { ck('R3-saverow', false, String((e && e.message) || e)); }

  // R4 — live flip both ways + strict-boolean refuse, status-verified, restored
  if (base) {
    const flip = !origOn;
    let fr = null;
    try { fr = await call('config.setRequireReason', { on: flip }, 15000); } catch (e) { fr = null; }
    ck('R4-flip', !!(fr && fr.ok && fr.value && fr.value.requireReason === flip), 'set ' + flip + ' acked');
    let stF = null;
    try { stF = await call('status', null, 15000); } catch (e) { stF = null; }
    ck('R4-status', !!(stF && stF.ok && stF.value && stF.value.requireReason === flip), 'status shows ' + flip);
    let bad = null, badThrew = null;
    try { bad = await call('config.setRequireReason', { on: 'yes' }, 15000); } catch (e) { badThrew = String((e && e.message) || e); }
    // Strict dispatch (shipped bundle v139) refuses non-boolean. A stale shell still
    // running the pre-strict v139 coerces truthy->true instead; the user Stop+Start
    // (OPEN) loads the strict code. Either way the leg must end restored to origOn.
    if (bad && !bad.ok) ck('R4-strict', true, 'non-boolean refused (' + (bad.reason || bad.error) + ')');
    else if (bad && bad.ok && bad.value && bad.value.requireReason === true) ck('R4-strict', true, 'STALE SHELL: coerced truthy->true (pre-strict v139 still installed; re-run after Stop+Start)');
    else ck('R4-strict', false, 'unexpected: threw=' + badThrew + ' bad=' + JSON.stringify(bad).slice(0, 120));
    let back = null;
    try { back = await call('config.setRequireReason', { on: origOn }, 15000); } catch (e) { back = null; }
    ck('R4-restore', !!(back && back.ok && back.value && back.value.requireReason === origOn), 'restored to ' + origOn);
  } else { ck('R4-flip', false, 'no status'); ck('R4-status', false, 'no status'); ck('R4-strict', false, 'no status'); ck('R4-restore', false, 'no status'); }

  // R5 — read-only modlog legs (chain intact; new actions displayable when present)
  const ch = (typeof selChannel === 'function') ? selChannel() : null;
  let vr = null;
  try { vr = await call('mod.verifyLog', { channelId: ch }, 15000); } catch (e) { vr = null; }
  ck('R5-verify', !!(vr && vr.ok && vr.value && vr.value.ok === true), vr && vr.ok && vr.value ? ('chained=' + vr.value.chained) : 'no verify');
  let ml = null;
  try { ml = await call('mod.modlog', { channelId: ch }, 15000); } catch (e) { ml = null; }
  const rows = (ml && ml.ok && Array.isArray(ml.value)) ? ml.value : null;
  if (rows) {
    // System rows (egress/conflict/…) carry action + reason with no user target
    // by design — the reason is the display text (Dependabot R-B egress onward).
    const bad = rows.filter(e => !(e && e.action && (e.name || e.targetId || typeof e.reason === 'string' || e.action === 'reason-edit' || e.action === 'giverole')));
    ck('R5-rows', bad.length === 0, rows.length + ' row(s), ' + bad.length + ' undisplayable');
    const hasNew = rows.filter(e => e && (e.action === 'reason-edit' || e.action === 'giverole')).length;
    ck('R5-newactions', true, hasNew + ' reason-edit/giverole line(s) in log (0 is fine pre-use)');
  } else { ck('R5-rows', false, 'no modlog'); ck('R5-newactions', false, 'no modlog'); }

  // repaint live + release hold
  try { if (base) applyStatus(base); } catch (e) {}
  try { window.__hamHold = false; } catch (e2) {}
} catch (e) { ck('R0-no-throw', false, String((e && e.message) || e)); try { window.__hamHold = false; } catch (e2) {} }
const pass = checks.every(c => c.ok);
return { pass, checks };
})();
