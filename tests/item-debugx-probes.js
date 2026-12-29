// Factory-debug live legs: dispatch break-legs (safe refusals, no writes) + read-only transport drives.
// Run: page_eval {path:"src/tests/item-debugx-probes.js"}. Returns {pass, checks}.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:DX]', id, detail); } catch (e) {} } }
try {
  const ch = selChannel();
  // D1: switch.get bad channel -> named refusal, no throw (break-leg; engineFor null path)
  let d1 = null;
  try { d1 = await call('switch.get', { channelId: '999000000000000000' }, 15000); } catch (e) { d1 = { threw: true }; }
  ck('D1-switch-badch', !!(d1 && d1.ok === false && /no channel/i.test(d1.reason || '')), 'bad channel refused (' + ((d1 && (d1.reason || d1.error)) || 'no wire') + ')');
  // D2: warn.actions del unknown id -> refused named, no write
  let d2 = null;
  try { d2 = await call('warn.actions', { channelId: ch, op: 'del', id: 987654 }, 15000); } catch (e) { d2 = null; }
  ck('D2-warn-delunknown', !!(d2 && d2.ok === false && d2.reason), 'unknown threshold del refused (' + ((d2 && (d2.reason || d2.error)) || 'no wire') + ')');
  // D3: alias.del unknown -> refused named, no write
  let d3 = null;
  try { d3 = await call('alias.del', { channelId: ch, name: 'nope-not-real-alias' }, 15000); } catch (e) { d3 = null; }
  ck('D3-alias-delunknown', !!(d3 && d3.ok === false && d3.reason), 'unknown alias del refused (' + ((d3 && (d3.reason || d3.error)) || 'no wire') + ')');
  // D4: read-only native transports, driven live (events + emotes are GET-only)
  let d4e = null;
  try { d4e = await call('status', null, 15000); } catch (e) { d4e = null; }
  const capable = !!(d4e && d4e.ok && d4e.value && d4e.value.nativeCapable);
  ck('D4-capable', capable, 'engine reports nativeCapable (' + capable + ')');
  // D5: skillgate.get bad channel -> honest (shaped or named refusal, never throw/undefined)
  let d5 = null;
  try { d5 = await call('skillgate.get', { channelId: '999000000000000000' }, 15000); } catch (e) { d5 = { threw: true }; }
  ck('D5-gates-badch', !!d5 && !d5.threw && (d5.ok === false || (d5.ok === true && d5.value !== undefined)), 'bad channel honest (' + JSON.stringify(d5 && (d5.ok ? 'shaped' : (d5.reason || d5.error)) || 'no wire').slice(0, 100) + ')');
  // D6: status front map regression lock (null-or-shaped per channel)
  const fm = (d4e && d4e.ok && d4e.value && d4e.value.front) ? d4e.value.front : null;
  const bad = fm ? Object.keys(fm).filter(k => { const f = fm[k]; return !(f === null || (f && Array.isArray(f.ids) && f.ids.length && Array.isArray(f.names))); }) : ['no-map'];
  ck('D6-front-lock', !!fm && bad.length === 0, fm ? (Object.keys(fm).length + ' channel(s), null-or-shaped' + (bad.length ? ' BAD:' + bad.join(',') : '')) : 'front map missing');
} catch (e) { ck('D0-no-throw', false, String((e && e.message) || e)); }
return { pass: checks.every(c => c.ok), checks };
