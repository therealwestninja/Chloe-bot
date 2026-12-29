// Channel purpose labels + Edit drawer — panel-side only (no engine change).
// Badges default to Auto (primary/extra/DM); Use select overrides to
// News-feed / Role-play; drawer toggles; pruneChanMaps drops stray ids.
// Run: page_eval {path:"src/tests/item-purpose-probes.js"}. Returns {pass, checks}.
// Restores CHANSTATE/labels/purposes/expanded/dirty + all status maps. Run serially.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:PURPOSE]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
function chanRowEl(id) { return document.querySelector('#chanList .chanrow[data-id="' + id + '"], #dmChanList .chanrow[data-id="' + id + '"]'); }   // v184: DM rows render in People
function chanBadge(id) { const r = chanRowEl(id); const b = r ? r.querySelector('.chantype') : null; return b ? b.textContent : null; }
function chanEditBtn(id) { const r = chanRowEl(id); if (!r) return null; const bs = [...r.querySelectorAll('button')]; return bs.find(b => b.textContent === 'edit' || b.textContent === 'done') || null; }
function chanUseSel(id) { const r = chanRowEl(id); return r ? r.querySelector('select.chanuse') : null; }
const snapPub = CHANSTATE.pub.slice(), snapDms = CHANSTATE.dms.slice();
const snapLabels = Object.assign({}, chanLabels);
const snapPurpose = Object.assign({}, chanPurpose);
const snapExpanded = Object.assign({}, chanExpanded);
const snapDirty = chanDirty;
const beforeTab = document.querySelector('.tab.active') ? document.querySelector('.tab.active').id : null;
const snapLangs = lastChanLangs ? Object.assign({}, lastChanLangs) : null;
const snapGates = lastChanGates ? JSON.parse(JSON.stringify(lastChanGates)) : null;
const snapThoughts = lastThoughtsFeeds ? Object.assign({}, lastThoughtsFeeds) : null;
function restore() {
  CHANSTATE.pub = snapPub.slice(); CHANSTATE.dms = snapDms.slice();
  chanLabels = Object.assign({}, snapLabels); saveChanLabels();
  chanPurpose = Object.assign({}, snapPurpose); saveChanPurpose();
  Object.keys(chanExpanded).forEach(k => { delete chanExpanded[k]; });
  Object.assign(chanExpanded, snapExpanded);
  lastChanLangs = snapLangs ? Object.assign({}, snapLangs) : null;
  lastChanGates = snapGates ? JSON.parse(JSON.stringify(snapGates)) : null;
  lastThoughtsFeeds = snapThoughts ? Object.assign({}, snapThoughts) : null;
  chanDirty = snapDirty; renderChanList(); try { renderDmChanList(); } catch (e) {}
  try { if (beforeTab && byId(beforeTab)) byId(beforeTab).click(); } catch (e) {}
  try { byId('chanAddInput').value = ''; } catch (e) {}
  try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
}
try {
  byId('tab_setup').click();
  // P0 — Auto badges: pub[0] primary, rest extra, dms DM; drawers collapsed
  chanDirty = false;
  try { applyStatus({ running: false, channelId: 'A1', publicChannels: ['A1', 'A2'], dmChannels: ['D1'], channelLangs: {}, chanGates: {}, thoughtsFeeds: {}, backfillDone: {} }); } catch (e) { ck('P0-render', false, 'threw'); }
  ck('P0-badges', chanBadge('A1') === 'primary' && chanBadge('A2') === 'extra' && chanBadge('D1') === 'DM', 'A1=' + chanBadge('A1') + ' A2=' + chanBadge('A2') + ' D1=' + chanBadge('D1'));
  ck('P0-collapsed', !!chanEditBtn('A1') && chanEditBtn('A1').textContent === 'edit' && chanRowEl('A1').querySelector('.chanedit').hidden === true, 'edit present, drawer hidden');
  // P1 — Use override: newsfeed then roleplay then back to Auto (badge + class + storage)
  chanExpanded.A2 = true; renderChanList();
  let sel = chanUseSel('A2');
  ck('P1-sel', !!sel && sel.value === '', 'select defaults to Auto');
  sel.value = 'newsfeed'; sel.dispatchEvent(new Event('change', { bubbles: true }));
  ck('P1-newsfeed', chanBadge('A2') === 'news-feed' && chanPurpose.A2 === 'newsfeed' && JSON.parse(localStorage.getItem('chloe.channelPurpose') || '{}').A2 === 'newsfeed', 'badge=' + chanBadge('A2'));
  sel = chanUseSel('A2');
  sel.value = 'roleplay'; sel.dispatchEvent(new Event('change', { bubbles: true }));
  ck('P1-roleplay', chanBadge('A2') === 'role-play' && chanRowEl('A2').querySelector('.chantype').className.indexOf('roleplay') >= 0, 'badge=' + chanBadge('A2'));
  sel = chanUseSel('A2');
  sel.value = ''; sel.dispatchEvent(new Event('change', { bubbles: true }));
  ck('P1-auto', chanBadge('A2') === 'extra' && !('A2' in chanPurpose), 'badge=' + chanBadge('A2') + ' dropped=' + (!('A2' in chanPurpose)));
  // P2 — drawer toggle edit/done round-trip on the primary row
  const e2 = chanEditBtn('A1'); e2.click();
  ck('P2-open', chanEditBtn('A1').textContent === 'done' && chanRowEl('A1').querySelector('.chanedit').hidden === false, 'drawer open');
  chanEditBtn('A1').click();
  ck('P2-close', chanEditBtn('A1').textContent === 'edit' && chanRowEl('A1').querySelector('.chanedit').hidden === true, 'drawer closed');
  // P3 — purpose change dirties the ID save (same doctrine as labels)
  chanDirty = false;
  const s3 = chanUseSel('A1') || (function () { chanEditBtn('A1').click(); return chanUseSel('A1'); })();
  s3.value = 'newsfeed'; s3.dispatchEvent(new Event('change', { bubbles: true }));
  ck('P3-dirty', chanDirty === true && chanBadge('A1') === 'news-feed', 'dirty=' + chanDirty + ' badge=' + chanBadge('A1'));
  // P4 — pruneChanMaps keeps listed ids (labels + purposes), drops strays
  chanLabels.KEEP = 'k'; chanLabels.STRAY = 's'; chanPurpose.KEEP = 'newsfeed'; chanPurpose.STRAY = 'roleplay';
  saveChanLabels(); saveChanPurpose();
  pruneChanMaps(['KEEP']);
  ck('P4-prune', chanLabels.KEEP === 'k' && !('STRAY' in chanLabels) && chanPurpose.KEEP === 'newsfeed' && !('STRAY' in chanPurpose), 'kept=' + Object.keys(chanPurpose).join(','));
  // P5 — DM rows never take a use override (Auto only, badge stays DM)
  chanExpanded.D1 = true; renderChanList(); renderDmChanList();
  const dsel = chanUseSel('D1');
  ck('P5-dm', !!dsel && dsel.value === '' && chanBadge('D1') === 'DM', 'dm select auto, badge DM');
} catch (e) { ck('P0-no-throw', false, String((e && e.message) || e)); }
finally { restore(); }
let ok = CHANSTATE.pub.join(',') === snapPub.join(',') && CHANSTATE.dms.join(',') === snapDms.join(',') && chanDirty === snapDirty;
try { ok = ok && JSON.stringify(chanPurpose) === JSON.stringify(snapPurpose) && JSON.stringify(chanLabels) === JSON.stringify(snapLabels) && JSON.stringify(chanExpanded) === JSON.stringify(snapExpanded); } catch (e) { ok = false; }
ck('P0-restored', ok, ok ? 'purpose + expanded + chan state restored' : 'DRIFT');
const pass = checks.every(c => c.ok);
return { pass, checks };
