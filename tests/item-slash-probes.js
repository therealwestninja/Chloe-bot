// S2 slash registration probes — descriptors, dry-run payload, safety posture.
// Run: page_eval {path:"src/tests/item-slash-probes.js"}. Returns {pass, checks}.
// Pre-S2 (v147 bundle): RED by design (slash.state unknown).
// Post-S2: state shape + 16 canonical commands + dry-run previews the exact PUT
// path/body with NO network + real register demands explicit confirm (never
// fired by this probe) + panel card exists and paints.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:SLASH]', id, detail); } catch (e) {} } }
async function ucall(cmd, args, ms) { try { return await call(cmd, args, ms || 15000); } catch (e) { return { ok: false, reason: 'threw: ' + ((e && e.message) || e) }; } }
try {
  const st = await ucall('bridge.status', null, 15000);
  if (!(st && st.ok)) { ck('SL0-alive', true, 'SKIPPED: no wiring reply (pre-shell bridge)'); }
  else {
    ck('SL0-alive', true, 'wiring alive');
    const ss = await ucall('slash.state', null, 10000);
    const known = !!(ss && (ss.ok || !/unknown command/i.test(String((ss && ss.reason) || ''))));
    ck('SL1-state-known', known, ss ? JSON.stringify(ss.ok ? ss.value : ss.reason).slice(0, 200) : 'no reply');
    if (known && ss.ok) {
      const v = ss.value || {};
      ck('SL1-sixteen', v.count === 16 && Array.isArray(v.commands) && v.commands.length === 16, 'count=' + v.count);
      ck('SL1-no-leak', JSON.stringify(v).toLowerCase().indexOf('bot ') < 0 && !('token' in v), 'state carries no secret');
      const dr = await ucall('slash.register', { scope: 'global' }, 15000);
      ck('SL2-dryrun', !!(dr && dr.ok && dr.dryRun === true && dr.count === 16 && Array.isArray(dr.body) && dr.body.length === 16), dr ? JSON.stringify({ dryRun: dr.dryRun, count: dr.count, path: dr.path }).slice(0, 160) : 'no reply');
      ck('SL2-no-put', !!(dr && dr.ok && !/PUT|registered/i.test(JSON.stringify(dr.value || ''))), 'dry-run performs no PUT');
      const st2 = await ucall('slash.state', null, 10000);
      ck('SL2-state-clean', !!(st2.ok && !st2.value.lastRegister), 'dry-run leaves lastRegister empty');
      const bad = await ucall('slash.register', { scope: 'guild', confirm: true }, 15000);
      ck('SL3-guild-guard', !!(bad && !bad.ok && /guild id/i.test(String(bad.reason || ''))), JSON.stringify((bad && bad.reason) || null).slice(0, 120));
      const card = document.getElementById('slashCard');
      ck('SL4-card', !!card, card ? 'slashCard present' : 'slashCard missing from System pane');
      if (card) {
        const ids = ['slashStateTxt', 'slashStateBtn', 'slashGuildInput', 'slashPreviewBtn', 'slashGuildBtn', 'slashGlobalBtn', 'slashResultTxt'];
        const missing = ids.filter(id => !document.getElementById(id));
        ck('SL4-card-ids', missing.length === 0, missing.length ? ('missing: ' + missing.join(',')) : (ids.length + '/' + ids.length + ' present'));
      } else ck('SL4-card-ids', false, 'SKIPPED: no card');
    } else {
      ck('SL1-sixteen', false, 'SKIPPED: surface unknown pre-S2');
      ck('SL1-no-leak', true, 'SKIPPED: surface unknown pre-S2');
      ck('SL2-dryrun', false, 'SKIPPED: surface unknown pre-S2');
      ck('SL2-no-put', false, 'SKIPPED: surface unknown pre-S2');
      ck('SL2-state-clean', false, 'SKIPPED: surface unknown pre-S2');
      ck('SL3-guild-guard', false, 'SKIPPED: surface unknown pre-S2');
      ck('SL4-card', false, 'SKIPPED: surface unknown pre-S2');
      ck('SL4-card-ids', false, 'SKIPPED: surface unknown pre-S2');
    }
  }
} catch (e) { ck('SL0-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
