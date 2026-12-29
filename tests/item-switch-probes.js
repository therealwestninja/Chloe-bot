// Item SWITCH probes — People tile front badge + switch log + About docs (read-only).
// Net-zero: switch.get/status reads only, no writes (front state left untouched).
// Run: page_eval {path:"src/tests/item-switch-probes.js"}. Returns {pass, checks}.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:SW]', id, detail); } catch (e) {} } }
try {
  ck('W0-badge', !!document.getElementById('frontBadge'), 'frontBadge in DOM');
  ck('W0-log', !!document.getElementById('switchLog') && !!document.getElementById('switchLogHead'), 'switchLog + head in DOM');
  const sw = await call('switch.get', { channelId: selChannel() }).catch(e => ({ __err: String((e && e.message) || e) }));
  ck('W1-wire', !!(sw && sw.ok && sw.value), 'switch.get answers' + (sw && sw.ok ? '' : ' (' + JSON.stringify(sw).slice(0, 120) + ')'));
  if (sw && sw.ok && sw.value) {
    const v = sw.value;
    const frontOk = v.front === null || (Array.isArray(v.front.ids) && Array.isArray(v.front.names));
    ck('W1-shape', frontOk && Array.isArray(v.log) && (v.voice === 'off' || v.voice === 'latch' || v.voice === 'front'), 'front/log/voice shaped (front ' + (v.front ? v.front.ids.length + ' ids' : 'null') + ', log ' + v.log.length + ', voice ' + v.voice + ')');
    ck('W1-logcap', v.log.length <= 10 && (v.logTotal == null || v.logTotal >= v.log.length), 'log latest-10 + total');
  }
  const st = await call('status', null, 15000).catch(e => null);
  const fm = st && st.ok && st.value && st.value.front ? st.value.front : null;
  ck('W2-status', !!st && !!st.ok, 'status answers');
  ck('W2-map', !fm || typeof fm === 'object', 'front map present-or-absent honestly');
  if (fm) {
    const keys = Object.keys(fm);
    const bad = keys.filter(k => { const f = fm[k]; return !(f === null || (f && Array.isArray(f.ids) && f.ids.length && Array.isArray(f.names))); });
    ck('W2-shape', bad.length === 0, keys.length + ' channel(s), null-or-shaped' + (bad.length ? ' BAD: ' + bad.join(',') : ''));
  } else ck('W2-shape', true, 'no front anywhere (empty honest)');
  ck('W3-about', [...document.querySelectorAll('#pane_about summary')].some(function (s) { return (s.textContent || '').indexOf('Switch') >= 0; }), 'About Switch details present');
} catch (e) { ck('W0-no-throw', false, String((e && e.message) || e)); }
return { pass: checks.every(c => c.ok), checks };
