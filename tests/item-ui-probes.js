// UI-consolidation probes — tab tooltips, about/config accordions, aria labels.
// The consolidation moved explainer text into <details> (DOM text preserved) and
// <title> tooltips (tabs only). This guards: tooltips present, accordions present
// with non-empty summaries, probe-critical strings still in DOM text, h2s byte-stable
// (tileKey persistence), news-sources details collapsed, focus-visible styling present.
// Run: page_eval {path:"src/tests/item-ui-probes.js"}. Returns {pass, checks}.
const checks = [];
function ck(id, ok, detail) { checks.push({ id, ok: !!ok, detail: String(detail || '') }); if (!ok) { try { console.error('[wire:UI]', id, detail); } catch (e) {} } }
function byId(id) { return document.getElementById(id); }
function norm(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
try {
  // U1 — all 7 tab buttons carry a mouse-over tooltip, visible label unchanged
  const tabs = ['tab_activity', 'tab_setup', 'tab_behavior', 'tab_moderation', 'tab_people', 'tab_system', 'tab_about'];
  const missing = tabs.filter(id => { const el = byId(id); return !el || !(el.getAttribute('title') || '').trim(); });
  ck('U1-tab-titles', missing.length === 0, missing.length ? ('missing: ' + missing.join(',')) : '7/7 titled');
  ck('U1b-tab-labels', norm(byId('tab_activity').textContent) === 'Activity' && norm(byId('tab_about').textContent) === 'About', 'labels intact');

  // U2 — About pane accordions: 25 details (7 cmd + 1 power + 9 features + 3 trouble + 5 faq)
  const about = byId('pane_about');
  const dets = [...about.querySelectorAll('details')];
  ck('U2-about-details', dets.length >= 25, dets.length + ' details');
  const emptySum = dets.filter(d => !norm(d.querySelector('summary') && d.querySelector('summary').textContent));
  ck('U2b-summaries', emptySum.length === 0, emptySum.length ? (emptySum.length + ' empty') : 'all summaries non-empty');

  // U3 — consolidation preserved DOM text (details count as text): spot-check bodies
  const at = about.textContent;
  const st = byId('pane_setup').textContent;
  ck('U3-bodies', at.indexOf('!chloe remind 10m') >= 0 && at.indexOf('silent background passes') >= 0 && st.indexOf('How news sources work') >= 0, 'accordion bodies in DOM text');
  ck('U3b-probe-strings', ['Save channels', 'Backfill', 'Validate token', 'volunteer into conversations', 'reads text files', '3000 chars'].every(s => at.indexOf(s) >= 0), 'about-probe anchors intact');

  // U4 — h2 stability (tileKey persistence): 56 h2s (55 + S2 slash card), converted tiles keep exact headings
  const h2s = [...document.querySelectorAll('.tiles .tile h2, .tile h2')].map(h => norm(h.textContent));
  ck('U4-h2-count', document.querySelectorAll('h2').length === 56, document.querySelectorAll('h2').length + ' h2s');
  ck('U4b-headings', h2s.includes('FAQ') && h2s.includes('Memory that earns its keep') && h2s.includes('News queue'), 'converted headings intact');

  // U5 — config accordions exist (6: activity tools, channels, newsvoice, skills, blacklist, tok)
  const cfg = ['pane_activity', 'pane_setup', 'pane_behavior', 'pane_system'].map(byId);
  const cfgDets = cfg.reduce((n, p) => n + (p ? p.querySelectorAll('details').length : 0), 0);
  ck('U5-config-details', cfgDets >= 7, cfgDets + ' details (6 new + news-sources)');

  // U6 — news-sources explainer ships collapsed (was open)
  const newsDet = document.querySelector('#newsSourcesCard details.notedet');
  ck('U6-news-collapsed', !!newsDet && !newsDet.open, newsDet ? ('open=' + newsDet.open) : 'missing');

  // U7 — aria labels on placeholder-only inputs + focus-visible styling
  const ariaIds = ['chatInput', 'chanAddInput', 'rosterFilter', 'modInput', 'noticeInput', 'clearanceInput', 'charUrlInput', 'charAuthorName'];
  const noAria = ariaIds.filter(id => { const el = byId(id); return !el || !(el.getAttribute('aria-label') || '').trim(); });
  ck('U7-aria', noAria.length === 0, noAria.length ? ('missing: ' + noAria.join(',')) : '8/8 labelled');
  const css = [...document.querySelectorAll('style')].map(s => s.textContent).join('\n');
  ck('U7b-focus', css.indexOf('summary:focus-visible') >= 0, 'focus-visible rule present');

  // U8 — details/summary keyboard operability: summary is focusable via keyboard (tabIndex default or natively)
  const s0 = about.querySelector('details summary');
  ck('U8-focusable', !!s0, s0 ? 'summary found (native keyboard toggle)' : 'no summary');
} catch (e) { ck('U0-no-throw', false, String((e && e.message) || e)); }
const pass = checks.every(c => c.ok);
return { pass, checks };
