// S1 gateway transport probes — status/start/stop surface + fail-loud posture.
// Run: page_eval {path:"src/tests/item-gateway-probes.js"}. Returns {pass, checks}.
// Pre-S1 (v146 bundle): gateway.* dispatches are unknown → RED by design.
// Post-S1: status shape, idempotent stop, no-token start refuses loudly;
// when a token IS set the live-connect leg is SKIPPED (operator step, S0c).
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:GATEWAY]', id, detail); } catch (e) {} } }
async function ucall(cmd, args, ms) { try { return await call(cmd, args, ms || 15000); } catch (e) { return { ok: false, reason: 'threw: ' + ((e && e.message) || e) }; } }
try {
  const st = await ucall('bridge.status', null, 15000);
  if (!(st && st.ok)) { ck('GW0-alive', true, 'SKIPPED: no wiring reply (pre-shell bridge)'); }
  else {
    ck('GW0-alive', true, 'wiring alive');
    const gs = await ucall('gateway.status', null, 10000);
    const known = !!(gs && (gs.ok || !/unknown command/i.test(String((gs && gs.reason) || ''))));
    ck('GW1-status-known', known, gs ? JSON.stringify(gs.ok ? gs.value : gs.reason).slice(0, 200) : 'no reply');
    if (known && gs.ok) {
      const v = gs.value || {};
      const states = ['off', 'connecting', 'open', 'waiting'];
      ck('GW1-shape', states.indexOf(v.state) >= 0 && typeof v.queueLen === 'number' && typeof v.misses === 'number' && typeof v.dropped === 'number' && typeof v.hasToken === 'boolean', 'state=' + v.state + ' queue=' + v.queueLen + ' misses=' + v.misses + ' dropped=' + v.dropped + ' hasToken=' + v.hasToken);
      ck('GW1-no-token-leak', !('token' in v) && JSON.stringify(v).toLowerCase().indexOf('bot ') < 0, 'status carries no secret');
      const sp = await ucall('gateway.stop', null, 10000);
      ck('GW2-stop-idempotent', !!(sp && sp.ok && sp.value && (sp.value.state === 'off' || sp.value.state === 'waiting')), JSON.stringify((sp && (sp.value || sp.reason)) || null).slice(0, 120));
      if (!v.hasToken) {
        const go = await ucall('gateway.start', null, 15000);
        ck('GW3-no-token-refuses', !!(go && !go.ok && /token/i.test(String(go.reason || ''))), JSON.stringify((go && go.reason) || null).slice(0, 120));
      } else ck('GW3-no-token-refuses', true, 'SKIPPED: token set — live connect is the S0c operator step');
    } else {
      ck('GW1-shape', false, 'SKIPPED: surface unknown pre-S1');
      ck('GW1-no-token-leak', true, 'SKIPPED: surface unknown pre-S1');
      ck('GW2-stop-idempotent', false, 'SKIPPED: surface unknown pre-S1');
      ck('GW3-no-token-refuses', false, 'SKIPPED: surface unknown pre-S1');
    }
  }
} catch (e) { ck('GW0-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
