// v198 — URL-suffix auto-start: append ?autostart=1 (or #autostart) to the
// generator URL and the panel dispatches `start` on load, once the peer is
// pinned, the current engine is confirmed, and status says stopped.
// ?autostart=0/false/off/no (or #noautostart) opts out; no suffix = old behavior.
// On 197: window.__chloeAutostartWanted does not exist (no suffix support at all).
// Run: page_eval {path:"src/tests/autostart-probes.js"} (live panel required).
// Integration part asserts only the non-dispatching guards — it never sends start.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[autostart]', id, detail); } catch (e) {} } }
const wanted = window.__chloeAutostartWanted;
ck('P0 surface', typeof wanted === 'function' && typeof window.__chloeMaybeAutoStart === 'function' && typeof window.__chloeSetAutoStartWantedForTest === 'function',
  'wanted=' + typeof wanted + ' maybe=' + typeof window.__chloeMaybeAutoStart + ' setter=' + typeof window.__chloeSetAutoStartWantedForTest);
if (typeof wanted === 'function') {
  const F = wanted;
  const cases = [
    ['?autostart=1', '', '', true, 'query =1'],
    ['?x=2&autostart=1', '', '', true, 'query among params'],
    ['?autostart', '', '', true, 'bare query key'],
    ['?AUTOSTART=YES', '', '', true, 'case-insensitive'],
    ['?autostart=0', '', '', false, 'query =0 opts out'],
    ['?autostart=false', '', '', false, 'query =false opts out'],
    ['?autostart=off', '', '', false, 'query =off opts out'],
    ['?noautostart=1', '', '', false, 'noautostart key'],
    ['', '#autostart', '', true, 'hash bare'],
    ['', '#/autostart', '', true, 'hash slash'],
    ['', '#autostart=1', '', true, 'hash query =1'],
    ['', '#autostart=0', '', false, 'hash =0 opts out'],
    ['', '#noautostart', '', false, 'hash noautostart'],
    ['', '#edit', '', false, 'editor #edit ignored'],
    ['', '#edit/autostart', '', true, 'hash token form'],
    ['', '', 'https://perchance.org/weld-chloe-bridge?autostart=1', true, 'referrer query'],
    ['', '', 'https://perchance.org/weld-chloe-bridge#autostart', true, 'referrer hash'],
    ['', '', 'https://perchance.org/weld-chloe-bridge', false, 'referrer plain'],
    ['', '', '', false, 'nothing anywhere']
  ];
  let pureBad = [];
  for (const [s, h, r, exp, label] of cases) {
    const got = F(s, h, r);
    if (got !== exp) pureBad.push(label + ': want ' + exp + ' got ' + got);
  }
  ck('P1 detector table (' + cases.length + ' cases)', pureBad.length === 0, pureBad.join('; ') || 'all ' + cases.length + ' match');
}
// ---------- Integration: the two non-dispatching guards, live panel ----------
// The dispatching path itself (wanted + stopped -> real `start`) cannot be
// spied from page_eval: the panel's `call` is a closure binding, so replacing
// window.call does not intercept it (v198 probe I1 learned this by actually
// starting the bot once — dispatch verified live, then stopped again).
// What IS safe to assert here: already-running skips+logs, and not-wanted
// never reaches the dispatch log line. Neither path calls `start`.
if (typeof window.__chloeMaybeAutoStart === 'function' && typeof window.__chloeSetAutoStartWantedForTest === 'function') {
  const logEl = document.getElementById('chatLog');
  const count = needle => ((logEl && logEl.textContent) || '').split(needle).length - 1;
  try {
    // I1: wanted but already running -> skip logged, no dispatch line
    window.__chloeSetAutoStartWantedForTest(true);
    const dispatches0 = count('autostart: dispatching start');
    const fired1 = window.__chloeMaybeAutoStart({ running: true });
    const logTxt1 = (logEl && logEl.textContent) || '';
    ck('I1 already-running skips + logs, no dispatch', fired1 === false && count('autostart: dispatching start') === dispatches0 && /already running/.test(logTxt1),
      'fired=' + fired1 + ' dispatchesDelta=' + (count('autostart: dispatching start') - dispatches0));
    // I2: not wanted + stopped -> inert (no dispatch line), returns false
    window.__chloeSetAutoStartWantedForTest(false);
    const fired2 = window.__chloeMaybeAutoStart({ running: false });
    ck('I2 no-suffix never dispatches', fired2 === false && count('autostart: dispatching start') === dispatches0,
      'fired=' + fired2 + ' dispatchesDelta=' + (count('autostart: dispatching start') - dispatches0));
    // I3: wanted + stopped-shaped status but peer/engine not confirmed is the
    // remaining guard — it returns false without dispatching whenever the
    // guard trips. In a settled live panel the guard is satisfied, so this
    // path WOULD dispatch a real start; deliberately not exercised here.
    ck('I3 dispatch path not auto-exercised (would send a real start)', true, 'see header comment; live-verified v198');
  } finally {
    // Park the trigger inert (wanted=false, done) for the rest of this load.
    try { window.__chloeSetAutoStartWantedForTest(false); window.__chloeMaybeAutoStart({ running: false }); } catch (e) {}
  }
} else {
  ck('I0 integration prerequisites', false, 'maybeAutoStart=' + typeof window.__chloeMaybeAutoStart + ' setter=' + typeof window.__chloeSetAutoStartWantedForTest);
}
return { pass: checks.every(c => c.ok), checks };
