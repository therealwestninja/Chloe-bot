// Run via page_eval. Verify that legacy workers and leases cannot gate single-tab startup.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const fail = () => { throw Error('tab coordination side effect'); };
const source = bundle + '\nvar ChloeT0=globalThis.ChloeT0; return __chloeWire;';
const wire = new Function('globalThis','window','location','BroadcastChannel','GM_addValueChangeListener','GM_openInTab','GM_getValue','GM_setValue','localStorage','setInterval','clearInterval','console', source)({}, {open:fail,close:fail}, {hash:'#chloe-worker'}, fail, fail, fail, (key,d)=>{if(/queen:lease|bus:|poolSize/.test(key))fail();return key==='chloe:cfg:exactTokens'?false:d;}, fail, {getItem:()=>null,setItem(){}}, (_,ms)=>{if(ms!==15000)fail();return 1;}, ()=>{}, {log(){}});
const api = wire({LINKWIN:{addEventListener(){}},tabRole:'worker',engineVersion:'155'});
const status = (await api.dispatch('bridge.status',{})).value;
if (api.getRole()!=='single' || status.bus || status.poolSize || Object.keys(status.workers).length) throw Error('wrong single-tab status');
for (const cmd of ['bridge.spawn','bridge.shutdown','bridge.activateControl','config.setPoolSize']) {
  const r=await api.dispatch(cmd,{size:9,id:'worker'});
  if (r.ok || r.reason!=='Tab coordination is disabled') throw Error('legacy command not stubbed: '+cmd);
}
if ((await api.dispatch('start',{})).reason!=='no channel set') throw Error('Start was gated by a tab role');
api.shutdown();
return {mode:status.tabMode,checked:'legacy role ignored, no tab storage/bus/opens/closes, legacy commands stubbed, Start reaches normal validation'};
