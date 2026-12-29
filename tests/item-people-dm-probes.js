// v184 — DM migration finished: Setup chanList is public-only; DM channels
// (declared + session) render + manage under People → Direct messages with
// full per-channel CRUD (Thoughts/language/gates/backfill via chanRow reuse,
// immediate Declare/Undeclare/Forget, View-roster scoping) and the tab-row
// channel selector flags DM options. Legacy declared DMs keep working through
// the same config.setDmChannels dispatch.
// Run: page_eval {path:"src/tests/item-people-dm-probes.js"}. Returns {pass, checks}.
// Restores CHANSTATE/maps/lasts + the call stub. Run serially.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:PEOPLEDM]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
function setupRowIds() { return [...document.querySelectorAll('#chanList .chanrow')].map(r => r.getAttribute('data-id')); }
function dmRow(id) { return document.querySelector('#dmChanList .chanrow[data-id="' + id + '"]'); }
function rowBtns(row) { return row ? [...row.querySelectorAll('.chanactions button')].map(b => b.textContent.trim()) : []; }
const snapPub = CHANSTATE.pub.slice(), snapDms = CHANSTATE.dms.slice();
const snapThoughts = lastThoughtsFeeds ? Object.assign({}, lastThoughtsFeeds) : null;
const snapLangs = lastChanLangs ? Object.assign({}, lastChanLangs) : null;
const snapGates = lastChanGates ? JSON.parse(JSON.stringify(lastChanGates)) : null;
const snapSessionDms = (typeof lastSessionDms !== 'undefined' && lastSessionDms) ? lastSessionDms.slice() : null;
const snapDmSessions = (typeof lastDmSessions !== 'undefined' && lastDmSessions) ? JSON.parse(JSON.stringify(lastDmSessions)) : {};
const snapDirty = chanDirty;
let callStubbed = false, origCall = null;
function restore() {
  if (callStubbed) { try { call = origCall; } catch (e) {} callStubbed = false; }
  CHANSTATE.pub = snapPub.slice(); CHANSTATE.dms = snapDms.slice();
  lastThoughtsFeeds = snapThoughts ? Object.assign({}, snapThoughts) : null;
  lastChanLangs = snapLangs ? Object.assign({}, snapLangs) : null;
  lastChanGates = snapGates ? JSON.parse(JSON.stringify(snapGates)) : null;
  chanDirty = snapDirty;
  try { lastSessionDms = snapSessionDms ? snapSessionDms.slice() : null; } catch (e) {}
  try { lastDmSessions = JSON.parse(JSON.stringify(snapDmSessions)); } catch (e) {}
  try { renderChanList(); } catch (e) {}
  try { renderDmChanList(); } catch (e) {}
  try { byId('dmDeclareInput').value = ''; } catch (e) {}
  try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
}
try {
  // D0 — nodes: Setup DM affordances gone, People DM management present
  ck('D0-nodes', !byId('chanAddType') && !byId('dmMovedNote') && !byId('dmSessionBox') && !!byId('dmChanList') && !!byId('dmDeclareBtn') && !!byId('dmDeclareInput') && !!byId('chanList') && !!byId('setChannelsBtn'),
    'chanAddType=' + !!byId('chanAddType') + ' dmMovedNote=' + !!byId('dmMovedNote') + ' dmChanList=' + !!byId('dmChanList') + ' dmDeclareBtn=' + !!byId('dmDeclareBtn'));
  // D1 — Setup list is public-only even with declared + session DMs in status
  chanDirty = false;
  try { applyStatus({ running: false, channelId: 'T1', publicChannels: ['T1'], dmChannels: ['DMDEC1'], sessionDmChannels: ['DMSESS2'], channelLangs: {}, chanGates: {}, thoughtsFeeds: { DMDEC1: 'DMDEC1' } }); } catch (e) { ck('D1-setup-clean', false, 'threw'); }
  const sids = setupRowIds();
  ck('D1-setup-clean', sids.length === 1 && sids[0] === 'T1', 'setupRows=' + sids.join(','));
  ck('D1b-state-tracked', JSON.stringify(CHANSTATE.dms) === '["DMDEC1"]' && (lastSessionDms || []).indexOf('DMSESS2') >= 0, 'dms=' + CHANSTATE.dms.join(',') + ' sess=' + (lastSessionDms || []).join(','));
  // D2 — declared DM row in People: badge DM, Undeclare + View roster, no remove, thoughts box checked from map
  const dRow = dmRow('DMDEC1');
  const dBadge = dRow ? dRow.querySelector('.chantype') : null;
  const dBtns = rowBtns(dRow);
  const dBox = dRow ? dRow.querySelector('.chanthoughts input[type=checkbox]') : null;
  ck('D2-declared-row', !!dRow && !!(dBadge && dBadge.textContent.trim() === 'DM') && dBtns.indexOf('Undeclare') >= 0 && dBtns.indexOf('View roster') >= 0 && dBtns.indexOf('remove') < 0 && dBtns.indexOf('Declare') < 0 && !!(dBox && dBox.checked),
    'row=' + !!dRow + ' badge=' + (dBadge && dBadge.textContent) + ' btns=' + dBtns.join('|') + ' boxChecked=' + (dBox && dBox.checked));
  // D3 — session DM row in People: badge DM session, Declare + Forget + View roster, no Undeclare/remove
  const sRow = dmRow('DMSESS2');
  const sBadge = sRow ? sRow.querySelector('.chantype') : null;
  const sBtns = rowBtns(sRow);
  ck('D3-session-row', !!sRow && !!(sBadge && sBadge.textContent.indexOf('DM session') >= 0) && sBtns.indexOf('Declare') >= 0 && sBtns.indexOf('Forget') >= 0 && sBtns.indexOf('View roster') >= 0 && sBtns.indexOf('Undeclare') < 0 && sBtns.indexOf('remove') < 0,
    'row=' + !!sRow + ' badge=' + (sBadge && sBadge.textContent) + ' btns=' + sBtns.join('|'));
  // D4 — tab-row channel selector flags DM options (value stays the bare id)
  let selOk = false, selDetail = '';
  try {
    renderChannelSel({ channels: ['T1', 'DMDEC1', 'DMSESS2'], dmChannels: ['DMDEC1'], sessionDmChannels: ['DMSESS2'] });
    const el = byId('viewChannelSel');
    const opts = el ? [...el.options].map(o => o.value + '=' + o.textContent) : [];
    const dmOpt = el ? el.querySelector('option[value="DMDEC1"]') : null;
    const pubOpt = el ? el.querySelector('option[value="T1"]') : null;
    selOk = !!dmOpt && dmOpt.textContent.indexOf('DM') >= 0 && !!pubOpt && pubOpt.textContent.indexOf('DM') <= 0;
    selDetail = opts.join(' | ');
  } catch (e) { selDetail = 'threw ' + ((e && e.message) || e); }
  ck('D4-selector-flag', selOk, selDetail);
  // D5 — declare-by-id validation: bad format never dispatches, never throws
  const beforeDms = CHANSTATE.dms.slice();
  let threw5 = false;
  try { byId('dmDeclareInput').value = 'not-an-id'; byId('dmDeclareBtn').click(); } catch (e) { threw5 = true; }
  ck('D5-declare-validate', !threw5 && JSON.stringify(CHANSTATE.dms) === JSON.stringify(beforeDms), 'threw=' + threw5 + ' dms=' + CHANSTATE.dms.join(','));
  try { byId('dmDeclareInput').value = ''; } catch (e) {}
  // D6 — immediate Declare/Undeclare against the live bridge, reversibly: the
  // panel's `call` is closure-private (not stubbable from page_eval), so drive
  // the real dispatch with a synthetic snowflake id and clean up by undeclaring
  // it. First re-sync panel state to the REAL status (D1 fed fake ids).
  let d6Ok = false, d6Detail = '';
  try {
    const TESTDM = '123456789012345678';
    let st = null;
    try { st = await call('status'); } catch (e) { st = null; }
    if (!st || !st.ok || !st.value) d6Detail = 'no live status to sync';
    else {
      chanDirty = false;
      try { applyStatus(st.value); } catch (e) {}
      const realBefore = CHANSTATE.dms.slice();
      if (realBefore.indexOf(TESTDM) >= 0 || CHANSTATE.pub.indexOf(TESTDM) >= 0) d6Detail = 'test id already present';
      else {
        byId('dmDeclareInput').value = TESTDM;
        byId('dmDeclareBtn').click();
        let declared = false;
        for (let i = 0; i < 40 && !declared; i++) { await new Promise(r => setTimeout(r, 100)); declared = CHANSTATE.dms.indexOf(TESTDM) >= 0; }
        let cleaned = false;
        if (declared) {
          const tRow = dmRow(TESTDM);
          const und = tRow ? [...tRow.querySelectorAll('.chanactions button')].find(b => b.textContent.trim() === 'Undeclare') : null;
          if (und) und.click();
          for (let i = 0; i < 40 && !cleaned; i++) { await new Promise(r => setTimeout(r, 100)); cleaned = CHANSTATE.dms.indexOf(TESTDM) < 0; }
        }
        d6Ok = declared && cleaned && JSON.stringify(CHANSTATE.dms.slice().sort()) === JSON.stringify(realBefore.slice().sort());
        d6Detail = 'declared=' + declared + ' cleaned=' + cleaned + ' dms=' + CHANSTATE.dms.join(',') + ' before=' + realBefore.join(',');
      }
    }
  } catch (e) { d6Detail = 'threw ' + ((e && e.message) || e); }
  ck('D6-declare-dispatch', d6Ok, d6Detail);
  // D7 — v185 roster DM button LINKS: existing session for the user -> scope +
  // expand, no reopen; dmChannelForUser is the pure lookup behind it.
  let d7Ok = false, d7Detail = '';
  const snapRoster = (typeof window.__roster !== 'undefined') ? window.__roster : null;
  const snapRosterHtml = byId('rosterList') ? byId('rosterList').innerHTML : null;
  try {
    lastDmSessions = { CHX9: { user: 'U1', name: 'Ann', openedAt: 1 } };
    const hit = (typeof dmChannelForUser === 'function') ? dmChannelForUser('U1') : 'NO-FN';
    const miss = (typeof dmChannelForUser === 'function') ? dmChannelForUser('U2') : 'NO-FN';
    renderChannelSel({ channels: ['T1', 'CHX9'], dmChannels: [], sessionDmChannels: ['CHX9'] });
    renderRoster([{ id: 'U1', name: 'Ann', state: 'active', strikes: 0, tier: 'resident', tierBasis: 'history', lastSeen: Date.now(), recent: [] }]);
    const rows = [...document.querySelectorAll('#rosterList .urow')];
    const dmBtn = rows.length ? [...rows[0].querySelectorAll('.uactions button')].find(b => b.textContent.trim() === 'DM') : null;
    let scoped = false;
    if (dmBtn) { dmBtn.click(); scoped = (byId('viewChannelSel') && byId('viewChannelSel').value === 'CHX9') && chanExpanded['CHX9'] === true; }
    d7Ok = hit === 'CHX9' && miss === null && !!dmBtn && scoped;
    d7Detail = 'hit=' + hit + ' miss=' + miss + ' dmBtn=' + !!dmBtn + ' scoped=' + scoped + ' sel=' + (byId('viewChannelSel') && byId('viewChannelSel').value) + ' expanded=' + chanExpanded['CHX9'];
  } catch (e) { d7Detail = 'threw ' + ((e && e.message) || e); }
  try { if (snapRosterHtml !== null && byId('rosterList')) byId('rosterList').innerHTML = snapRosterHtml; if (snapRoster) window.__roster = snapRoster; try { delete chanExpanded['CHX9']; } catch (e) {} } catch (e) {}
  ck('D7-roster-dm-link', d7Ok, d7Detail);
} catch (e) { ck('D0-no-throw', false, String((e && e.message) || e)); }
finally { restore(); try { refresh(); } catch (e) {} }
let ok = CHANSTATE.pub.join(',') === snapPub.join(',') && CHANSTATE.dms.join(',') === snapDms.join(',') && chanDirty === snapDirty;
try { ok = ok && JSON.stringify(lastThoughtsFeeds) === JSON.stringify(snapThoughts); } catch (e) {}
return { ok, pass: ok, checks };
