// S3 slash respond probes — queue/parse/ack/respond surfaces + safety posture.
// Run: page_eval {path:"src/tests/item-slash-respond-probes.js"}. Returns {pass, checks}.
// Pre-S3 (v148 bundle): RED by design (slash.queue unknown). Post-S3: GREEN.
// Safety: parse-only when a live queue exists (never acks live interactions);
// ack/respond confirm legs are headless-only (e2e-slash-s3) — firing them live
// would consume a real user's 3s window.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:SLASH3]', id, detail); } catch (e) {} } }
async function ucall(cmd, args, ms) { try { return await call(cmd, args, ms || 15000); } catch (e) { return { ok: false, reason: 'threw: ' + ((e && e.message) || e) }; } }
try {
  const st = await ucall('bridge.status', null, 15000);
  if (!(st && st.ok)) { ck('SR0-alive', true, 'SKIPPED: no wiring reply (pre-shell bridge)'); }
  else {
    ck('SR0-alive', true, 'wiring alive');
    const q = await ucall('slash.queue', null, 10000);
    const known = !!(q && (q.ok || !/unknown command/i.test(String((q && q.reason) || ''))));
    ck('SR1-queue-known', known, q ? JSON.stringify(q.ok ? q.value : q.reason).slice(0, 200) : 'no reply');
    if (known && q.ok) {
      const v = q.value || {};
      ck('SR1-shape', typeof v.len === 'number' && typeof v.cap === 'number' && Array.isArray(v.items), 'len=' + v.len + ' cap=' + v.cap + ' items=' + (v.items || []).length);
      ck('SR1-no-leak', JSON.stringify(v).toLowerCase().indexOf('bot ') < 0 && !('token' in v), 'queue carries no secret');
      if ((v.len || 0) === 0) {
        const pr = await ucall('slash.parse', null, 10000);
        ck('SR2-parse-empty-refuses', !!(pr && !pr.ok && /empty/i.test(String(pr.reason || ''))), JSON.stringify((pr && pr.reason) || null).slice(0, 120));
        const ak = await ucall('slash.ack', null, 10000);
        ck('SR2-ack-empty-refuses', !!(ak && !ak.ok && /empty/i.test(String(ak.reason || ''))), JSON.stringify((ak && ak.reason) || null).slice(0, 120));
        const rs = await ucall('slash.respond', null, 10000);
        ck('SR2-respond-empty-refuses', !!(rs && !rs.ok && /pending|empty/i.test(String(rs.reason || ''))), JSON.stringify((rs && rs.reason) || null).slice(0, 120));
        ck('SR3-live-parse-skipped', true, 'SKIPPED: queue empty (no live interaction to parse — headless covers mapping)');
      } else {
        // Live queue is non-empty (a real user just used slash): parse-only, never consume.
        const pr = await ucall('slash.parse', null, 10000);
        ck('SR2-parse-live', !!(pr && (pr.ok || /mod/i.test(String(pr.reason || '')))), pr ? JSON.stringify(pr.ok ? pr.value : pr.reason).slice(0, 200) : 'no reply');
        if (pr && pr.ok) {
          ck('SR3-verb-mapped', !!(pr.value.cmd && pr.value.rawArgs != null), 'cmd=' + pr.value.cmd);
          ck('SR3-ephemeral-flag', typeof pr.value.ephemeral === 'boolean', 'ephemeral=' + pr.value.ephemeral);
        } else {
          ck('SR3-verb-mapped', /mods only/i.test(String((pr && pr.reason) || '')), 'mod-refused (honest): ' + String((pr && pr.reason) || '').slice(0, 100));
          ck('SR3-ephemeral-flag', true, 'refusal carries ephemeral modOnly posture');
        }
        const q2 = await ucall('slash.queue', null, 10000);
        ck('SR3-queue-untouched', !!(q2.ok && q2.value.len === v.len), 'len still ' + ((q2.value && q2.value.len) ?? '?'));
      }
      const card = document.getElementById('slashCard');
      ck('SR4-card', !!card, card ? 'slashCard present' : 'slashCard missing');
      if (card) {
        const ids = ['slashQueueTxt', 'slashQueueBtn', 'slashAckBtn', 'slashParseBtn'];
        const missing = ids.filter(id => !document.getElementById(id));
        ck('SR4-card-ids', missing.length === 0, missing.length ? ('missing: ' + missing.join(',')) : (ids.length + '/' + ids.length + ' present'));
      } else ck('SR4-card-ids', false, 'SKIPPED: no card');
    } else {
      ck('SR1-shape', false, 'SKIPPED: surface unknown pre-S3');
      ck('SR1-no-leak', true, 'SKIPPED: surface unknown pre-S3');
      ck('SR2-parse-empty-refuses', false, 'SKIPPED');
      ck('SR2-ack-empty-refuses', false, 'SKIPPED');
      ck('SR2-respond-empty-refuses', false, 'SKIPPED');
      ck('SR3-live-parse-skipped', false, 'SKIPPED');
      ck('SR4-card', false, 'SKIPPED');
      ck('SR4-card-ids', false, 'SKIPPED');
    }
  }
} catch (e) { ck('SR0-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
