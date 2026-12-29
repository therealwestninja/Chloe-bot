// Item fold probes — collapsible cards + DM access note. Restores fold store,
// tile fold state, and the timeline. Returns {pass, checks}.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:FOLD]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
const storeBk = localStorage.getItem('chloe.tiles.folded.v1');
const feedEl = byId('chatLog');
const feedBk = feedEl ? feedEl.innerHTML : null;
function foldedTiles() {
  return [...document.querySelectorAll('.tiles .tile')].filter(function (t) { return t.getAttribute('data-collapsed') === '1'; });
}
function restore() {
  try {
    if (storeBk === null) localStorage.removeItem('chloe.tiles.folded.v1');
    else localStorage.setItem('chloe.tiles.folded.v1', storeBk);
  } catch (e) {}
  try {
    var s = JSON.parse(storeBk || '{}');
    [...document.querySelectorAll('.tiles .tile')].forEach(function (t) {
      var box = t.parentElement, pane = box ? box.closest('.pane') : null;
      var on = !!(pane && s[pane.id] && s[pane.id][tileKey(t)]);
      if (on) t.setAttribute('data-collapsed', '1'); else t.removeAttribute('data-collapsed');
      if (t.foldBtn) t.foldBtn.textContent = on ? '+' : '–';
    });
    paintFoldAllBtn();
  } catch (e) {}
  try { if (feedEl && feedBk !== null) feedEl.innerHTML = feedBk; } catch (e) {}
}
try {
  // F1 — every grid tile carries a fold button
  const tiles = [...document.querySelectorAll('.tiles .tile')];
  ck('F1-count', tiles.length > 30, tiles.length + ' tiles');
  ck('F1-btns', tiles.every(function (t) { return !!t.foldBtn; }), 'all have foldBtn');
  // F2 — toggle one tile: folds, persists, unfolds, clears
  const setupBox = byId('pane_setup').querySelector('.tiles');
  const first = [...setupBox.children].filter(function (t) { return t.classList && t.classList.contains('tile'); })[0];
  const key = tileKey(first), wasFolded = first.getAttribute('data-collapsed') === '1';
  first.foldBtn.click();
  ck('F2-fold', first.getAttribute('data-collapsed') === (wasFolded ? null : '1'), 'toggle flips');
  let s = {};
  try { s = JSON.parse(localStorage.getItem('chloe.tiles.folded.v1') || '{}'); } catch (e) {}
  ck('F2-store', !!(s.pane_setup && s.pane_setup[key]) === !wasFolded, 'store mirrors toggle');
  first.foldBtn.click();
  ck('F2-back', (first.getAttribute('data-collapsed') === '1') === wasFolded, 'toggle restores');
  // F3 — Fold all / Unfold all round-trip
  byId('foldAllBtn').click();
  ck('F3-all-folded', foldedTiles().length === tiles.length, foldedTiles().length + '/' + tiles.length + ' folded');
  ck('F3-label', byId('foldAllBtn').textContent === 'Unfold all', byId('foldAllBtn').textContent);
  byId('foldAllBtn').click();
  ck('F3-all-open', foldedTiles().length === 0, foldedTiles().length + ' still folded');
  ck('F3-label-back', byId('foldAllBtn').textContent === 'Fold all', byId('foldAllBtn').textContent);
  // F4 — DM access note names the real fix and the group-DM truth
  const dmNote = byId('dmAccessNote');
  ck('F4-note', !!dmNote && dmNote.textContent.indexOf('User Install') >= 0, 'User Install named');
  ck('F4-groupdm', !!dmNote && dmNote.textContent.indexOf('group DM') >= 0, 'group-DM truth stated');
  // F5 — About setup steps carry the DM truth (no stale invite-only story)
  const aboutTxt = byId('pane_about').textContent;
  ck('F5-userinstall', aboutTxt.indexOf('User Install') >= 0, 'About names User Install');
  ck('F5-nogroupdm', aboutTxt.indexOf('no invite-a-bot-to-a-group-DM') >= 0, 'About states no group-DM path');
  // F6 — h2 count untouched by folding (U4 guard would catch drift; assert here too): 56 with the S2 slash card
  ck('F6-h2', document.querySelectorAll('h2').length === 56, document.querySelectorAll('h2').length + ' h2s');
} catch (e) { ck('F0-no-throw', false, String((e && e.message) || e)); }
restore();
const pass = checks.every(c => c.ok);
return { pass, checks };
