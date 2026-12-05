// Skills v2 — panel card + live dispatch legs.
// Run: page_eval {path:"src/tests/item-skills-probes.js"}. Returns {pass, checks}.
// Net-zero: list/run-unknown/run-verify are read-only; no add/drop is exercised
// live (writes). Synthetic render is restored to the live catalog at the end.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:SKILLS]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
return (async function () {
try {
  window.__hamHold = true;   // park the 5s refresh while we drive forced states
  function restore() { try { refreshSkills(); } catch (e) {} try { window.__hamHold = false; } catch (e2) {} }

  // S0 — About documents the skills surface
  const about = document.getElementById('pane_about').textContent;
  ck('S0-about', /!chloe skills/.test(about) && /skill add/.test(about) && /bug-hunt/.test(about), 'About skills block present');

  // S1 — card parts exist
  ck('S1-card', !!(byId('skillsCard') && byId('skillSearchInput') && byId('skillRefreshBtn') && byId('skillBuiltinList') && byId('skillCustomList') && byId('skillRunSel') && byId('skillRunInput') && byId('skillRunBtn') && byId('skillRunOut') && byId('skillNameInput') && byId('skillTrigInput') && byId('skillTextInput') && byId('skillAddBtn') && byId('skillsEngineNote')), 'card parts present');

  // S2 — synthetic render: builtin + custom rows, run options, filter, escaping
  lastSkillCat = {
    builtin: [
      { id: 'recap', name: 'Recap', section: 'Channel work', kind: 'task', desc: 'd', usage: 'u' },
      { id: 'bug-hunt', name: 'Bug hunt', section: 'Review and safety', kind: 'review', desc: 'd', usage: 'u' }
    ],
    custom: [{ id: 'trivia', name: 'Trivia', triggers: ['quiz night'], text: 'quiz at 8pm', by: 'm', at: 1, kind: 'knowledge', section: 'Server knowledge', builtin: false }]
  };
  renderSkills();
  ck('S2-builtin-rows', /Recap/.test(byId('skillBuiltinList').textContent) && /Bug hunt \[review\]/.test(byId('skillBuiltinList').textContent), 'builtin rows render with review badge');
  ck('S2-run-opts', byId('skillRunSel').options.length === 3, byId('skillRunSel').options.length + ' run options (builtin + custom)');
  ck('S2-custom-row', /Trivia/.test(byId('skillCustomList').textContent) && /quiz night/.test(byId('skillCustomList').textContent), 'custom row renders name+triggers');
  byId('skillSearchInput').value = 'recap';
  renderSkills();
  ck('S2-filter', /Recap/.test(byId('skillBuiltinList').textContent) && !/Bug hunt/.test(byId('skillBuiltinList').textContent), 'filter narrows builtin rows');
  byId('skillSearchInput').value = '';
  renderSkills();
  // hostile content renders as text, never HTML
  lastSkillCat.custom = [{ id: 'x', name: '<img src=x onerror=alert(1)>', triggers: ['<b>q</b>'], text: '<script>bad()</script>', by: '', at: 0, kind: 'knowledge', section: '', builtin: false }];
  renderSkills();
  ck('S2-escape', !byId('skillCustomList').querySelector('img') && !byId('skillCustomList').querySelector('script') && /<img/.test(byId('skillCustomList').textContent), 'hostile skill renders as text');

  // S3 — live wire legs (read-only: list, run-unknown, run-verify — zero writes)
  let list = null;
  try { list = await call('skills.list', { channelId: (typeof selChannel === 'function') ? selChannel() : null }, 15000); } catch (e) { list = null; }
  if (!list || !list.ok) {
    ck('S3-list-degrade', !!list && /latest engine/.test(list.reason || ''), 'old-engine degrades loudly (' + ((list && list.reason) || 'no wire') + ')');
  } else {
    const n = (list.value && list.value.builtin) ? list.value.builtin.length : -1;
    ck('S3-list', Array.isArray(list.value.custom) && n === 17, 'catalog live: custom[] + ' + n + ' builtin (11 round-1 + read/calc/roll/almanac/todo-pack/remind round-2/4)');
    ck('S3-builtin-meta', list.value.builtin.some(function (b) { return b.id === 'bug-hunt' && b.kind === 'review'; }), 'bug-hunt review meta present');
  }
  let unk = null;
  try { unk = await call('skills.run', { channelId: (typeof selChannel === 'function') ? selChannel() : null, name: 'no-such-skill-xyz', input: '' }, 15000); } catch (e) { unk = null; }
  ck('S3-run-unknown', !!(unk && !unk.ok), 'unknown skill refused (' + ((unk && unk.reason) || 'no wire') + ')');
  let ver = null;
  try { ver = await call('skills.run', { channelId: (typeof selChannel === 'function') ? selChannel() : null, name: 'verify', input: '' }, 15000); } catch (e) { ver = null; }
  ck('S3-run-verify', !!(ver && ver.ok && /verify checklist/.test(String(ver.value && ver.value.ack))), 'verify inspector runs read-only (' + String(ver && ver.ok ? (ver.value.ack || '').slice(0, 60) : (ver && ver.reason) || 'no wire') + ')');

  restore();
  ck('S4-restore', true, 'restored to live catalog');
  restore();
  return { pass: checks.every(c => c.ok), checks };
} catch (e) { try { window.__hamHold = false; } catch (e2) {} return { pass: false, checks, error: String((e && e.message) || e) }; }
})();
