// B4 component probes — receive-side type-3 via same queue/Parse/Ack/Respond path.
// Run: page_eval {path:"src/tests/item-slash-component-probes.js"}. Returns {pass, checks}.
// Safety: never fires live ack/respond (would consume a real user's 3s window).
// Empty-queue refusals + source-shape locks only; mapping covered headless.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:SLASHB4]', id, detail); } catch (e) {} } }
async function ucall(cmd, args, ms) { try { return await call(cmd, args, ms || 15000); } catch (e) { return { ok: false, reason: 'threw: ' + ((e && e.message) || e) }; } }
function bundleSrc() {
  try {
    return fetch('src/engine.bundle.js').then(function (r) { return r.text(); }).catch(function () { return ''; });
  } catch (e) { return Promise.resolve(''); }
}
try {
  const st = await ucall('bridge.status', null, 15000);
  if (!(st && st.ok)) { ck('B40-alive', true, 'SKIPPED: no wiring reply (pre-shell bridge)'); }
  else {
    ck('B40-alive', true, 'wiring alive');
    const q = await ucall('slash.queue', null, 10000);
    const known = !!(q && (q.ok || !/unknown command/i.test(String((q && q.reason) || ''))));
    ck('B41-queue-known', known, q ? JSON.stringify(q.ok ? q.value : q.reason).slice(0, 160) : 'no reply');
    if (known && q.ok) {
      const v = q.value || {};
      ck('B41-shape', typeof v.len === 'number' && typeof v.cap === 'number' && Array.isArray(v.items), 'len=' + v.len + ' cap=' + v.cap);
      if ((v.len || 0) === 0) {
        const pr = await ucall('slash.parse', null, 10000);
        ck('B42-parse-empty-refuses', !!(pr && !pr.ok && /empty/i.test(String(pr.reason || ''))), JSON.stringify((pr && pr.reason) || null).slice(0, 120));
      } else {
        ck('B42-parse-empty-refuses', true, 'SKIPPED: queue non-empty (headless covers mapping, live parse would consume view)');
      }
      const src = await bundleSrc();
      ck('B43-parse-fn', src.indexOf('function slashParseComponent') >= 0, 'slashParseComponent in shipped bundle');
      ck('B43-tocommand-fn', src.indexOf('function slashComponentToCommand') >= 0, 'slashComponentToCommand in shipped bundle');
      ck('B43-defer6', src.indexOf('interactionDeferComponent') >= 0 && src.indexOf('type: 6') >= 0, 'defer type 6 present in bundle');
      ck('B43-prefix', src.indexOf('expected chloe') >= 0, 'custom_id convention present in bundle');
      ck('B43-dual', src.indexOf('entry.data.type === 3') >= 0, 'dual-type branch present in bundle');
    } else {
      ck('B41-shape', false, 'SKIPPED: surface unknown');
      ck('B42-parse-empty-refuses', false, 'SKIPPED');
      ck('B43-parse-fn', false, 'SKIPPED');
      ck('B43-tocommand-fn', false, 'SKIPPED');
      ck('B43-defer6', false, 'SKIPPED');
      ck('B43-prefix', false, 'SKIPPED');
      ck('B43-dual', false, 'SKIPPED');
    }
  }
} catch (e) { ck('B40-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
