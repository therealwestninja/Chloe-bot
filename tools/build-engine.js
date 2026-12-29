// Build the engine bundle the shell installs: games + wordle-lists + wordle + modaudit + datautils + engine + wiring.
// Run from the perchance agent tools: paste this file's body into execute_js (it has
// no path runner; the `fs` global is the workspace). Reads ENGINE_BUNDLE_VERSION
// from main.pjs, writes src/engine.bundle.js (checked in — the panel fetches it and
// pushes it to the shell via __installEngine).
const main = await fs.readTextFile('main.pjs');
const vm = main.match(/ENGINE_BUNDLE_VERSION\s*=\s*"([^"]+)"/);
if (!vm) throw new Error('ENGINE_BUNDLE_VERSION not found in main.pjs');
const ver = vm[1];
const parts = ['src/engine/games.js', 'src/engine/wordle-lists.js', 'src/engine/wordle.js', 'src/engine/modaudit.js', 'src/engine/datautils.js', 'src/engine/engine.js', 'src/engine/wiring.js'];
let out = '/* CHLOE_ENGINE_BUNDLE version=' + ver + ' parts=games,wordle-lists,wordle,modaudit,datautils,engine,wiring — installed by chloe-shell via __installEngine */\n';
for (const p of parts) {
  const src = await fs.readTextFile(p);
  out += '\n/* ---- ' + p + ' (' + src.length + ' bytes) ---- */\n' + src;
}
out += '\n;globalThis.__CHLOE_ENGINE_BUNDLE_VERSION = ' + JSON.stringify(ver) + ';\n';
try { new Function(out); } catch (e) { throw new Error('bundle SYNTAX: ' + (e && e.message)); }
// Panel gate (v146 lesson: the bundle syntax check never sees index.html's inline
// scripts — a paren slip in the groundLine chain shipped and only surfaced at
// page_refresh). Parse every inline <script> body, including the
// text/x-server-plugin block (parse-only, never executed).
const panel = await fs.readTextFile('index.html');
const pblocks = [...panel.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script\s*>/g)];
if (!pblocks.length) throw new Error('panel gate: no <script> blocks found in index.html');
for (const b of pblocks) {
  const attrs = (b[1] || '').trim() || '<classic>';
  try { new Function(b[2]); }
  catch (e) { throw new Error('panel gate: ' + attrs + ' SYNTAX: ' + (e && e.message)); }
}
await fs.writeTextFile('src/engine.bundle.js', out);
// eval smoke with stubs (wiring needs ChloeT0 from the bundle itself)
const stubs = [
  'var GM_getValue=function(){return null},GM_setValue=function(){},GM_deleteValue=function(){},GM_xmlhttpRequest=function(){},GM_openInTab=function(){},GM_registerMenuCommand=function(){},GM_addValueChangeListener=function(){};',
  'var window={top:{},confirm:function(){return false},prompt:function(){return null},open:function(){}};',
  'var location={hash:"",href:"http://x/",pathname:"/",search:""};var history={replaceState:function(){}};',
  'var BroadcastChannel=undefined;var localStorage={getItem:function(){return null},setItem:function(){}};',
  'var setInterval=function(){return 0},clearInterval=function(){};var console={log:function(){},error:function(){}};'
].join('');
const api = new Function('Shell', stubs + out + '\n;return __chloeWire(Shell);')(
  { LINKWIN: { addEventListener: function () {} }, engineVersion: ver });
if (api.getVersion() !== ver) throw new Error('bundle version seam wrong: ' + api.getVersion());
const keys = Object.keys(api).sort();
return { version: ver, bytes: out.length, apiKeys: keys };
