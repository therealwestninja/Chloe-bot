// Run via page_eval. Real bundle, fake socket, clock, store and REST; no Discord connection.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const anchor = '  var engines = {};';
if (!bundle.includes(anchor)) throw Error('test seam missing');
const code = bundle.replace(anchor, '  var engines = testEngines;').replace('function __chloeWire', 'var ChloeT0=globalThis.ChloeT0; function __chloeWire');
let now = Date.now(), seq = 0;
const timers = new Map(), data = new Map(), reads = [], summaries = [], checks = [];
const later = (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; };
const clear = id => timers.delete(id);
const advance = async ms => {
  const end = now + ms;
  for (;;) {
    const next = [...timers].sort((a,b) => a[1].at - b[1].at)[0];
    if (!next || next[1].at > end) break;
    now = next[1].at; timers.delete(next[0]); next[1].fn(); await settle();
  }
  now = end;
};
const settle = async () => { for (let i = 0; i < 1500; i++) await Promise.resolve(); };
const check = (name, ok) => { if (!ok) throw Error(name + ' ' + JSON.stringify({reads:reads.length, sends, logs:logs.slice(-8)})); checks.push(name); };
const engines = {};
let sock;
class FakeSocket {
  constructor() { sock = this; this.sent = []; }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() {}
  emit(op, t, d) { this.onmessage({ data: JSON.stringify({ op, t, d }) }); }
}
const make = new Function('globalThis','WebSocket','setTimeout','clearTimeout','testEngines',
  'var GM_getValue=(key,d)=>key.includes("token")?"mock-token":d, GM_setValue=()=>{}, GM_deleteValue=()=>{}, GM_addValueChangeListener=()=>{}, GM_xmlhttpRequest=()=>{throw Error("unexpected external request")}, GM_registerMenuCommand=()=>{};' +
  'var window={top:{},addEventListener:()=>{}}, location={hash:"",href:"http://mock/",pathname:"/",search:""}, history={replaceState:()=>{}}, localStorage={getItem:()=>null,setItem:()=>{}}, BroadcastChannel=undefined, setInterval=()=>1, clearInterval=()=>{};' + code + '\nreturn { engine: globalThis.ChloeT0, api: __chloeWire({LINKWIN:{addEventListener:()=>{}}, tabRole:"queen", engineVersion:globalThis.__CHLOE_ENGINE_BUNDLE_VERSION}) };');
// Engine and bridge aliases normally exist as global properties after bundle eval.
const { engine, api } = make({}, FakeSocket, later, clear, engines);
const ch = '999', bot = '123';
const mk = (n, fields = {}) => Object.assign({ id: String((BigInt(now - 1420070400000) << 22n) + BigInt(n)), channel_id: ch, author: { id: '456', username: 'Test' }, content: 'hello', type: 0, mentions: [] }, fields);
const ambient = mk(1), ping = mk(2, { mentions: [{id: bot}] }), reply = mk(3, { type: 19, referenced_message: { author: {id: bot} } });
let inbox = [], block, failure, aiCalls = 0, pingCalls = 0, pingUnavailable = false; const sends = [], logs = [], stages = [];
const eng = engines[ch] = engine.createEngine({ log:(...a)=>logs.push(a.join(" ")), clock:{now:()=>now}, store:{get:async k=>data.get(k),set:async (k,v)=>data.set(k,v),del:async k=>data.delete(k),listIndex:async ()=>[],setIndex:async ()=>{}},
  transport:{getMessagesAfter:(channel, cursor)=>{ reads.push({ now, cursor }); if (failure) { failure=false; throw Error('mock REST failure'); } if (block) return new Promise(r=>{ block.resolve=r; }); return inbox.filter(m=>!cursor || BigInt(m.id)>BigInt(cursor)); }},
  config:{defer:later, debounceMs:10, cooldownMs:0, adaptivePace:false, globalCooldownMs:0, respond:async ()=>{aiCalls++; return {ok:true,value:"Mock reply."};}, discordRestPing:async ()=>{pingCalls++; if(pingUnavailable) throw Error("mock timeout"); return 42.4;}, send:async (_ch,text,opts)=>{ sends.push({text,to:opts?.replyTo}); return {id:"777"}; }, channelId:ch,botUserId:bot,addressMode:'mention',chanRemember:false,pollIntervalMs:30000,adaptivePolling:false,replyResume:false,backgroundText:true,onReplyStage:stage=>stages.push(stage),onPoll:s=>summaries.push(s)} });
eng.start(); await settle();
check('initial REST read', reads.length===1 && summaries.length===1);
await api.dispatch('gateway.start', {});
sock.emit(10, null, {}); sock.emit(0,'READY',{session_id:'mock'});
check('identify message intents; no privileged intent', sock.sent.some(x=>x.op===2 && x.d.intents===4609));
await advance(12000);
for (const m of [ambient,{...ping,channel_id:'888'},{...ping,author:{id:bot}},{...ping,author:{id:'456',bot:true}}]) sock.emit(0,'MESSAGE_CREATE',m);
await advance(1); check('ambient, other channel and bot messages do not wake', reads.length===1);
inbox=[ambient,ping]; const at=now;
sock.emit(0,'MESSAGE_CREATE',ping); sock.emit(0,'MESSAGE_CREATE',ping);
await advance(0);
check('idle mention interrupts poll immediately', reads.length===2 && reads[1].now===at);
check('single REST ingest catches older ambient message in order', summaries.at(-1).ingested===2 && data.get('cursor:'+ch)===ping.id);
sock.emit(0,'MESSAGE_CREATE',ping); await advance(1100);
check('duplicate hint does not schedule another read', reads.length===2);
check('one threaded reply after debounce without another REST read', sends.length===1 && sends[0].to===ping.id);
check('reply diagnostics mark context, generation and accepted send in order', stages.join(',')==='context,generating,checking-before-send,preparing-send,posted');
block={}; inbox.push(reply); sock.emit(0,'MESSAGE_CREATE',reply); await advance(0);
check('unpinged native reply wakes and starts REST read', reads.length===3 && !!block.resolve);
const extra=mk(4,{author:{id:'457',username:'Other'}, mentions:[{id:bot}]}); inbox.push(extra); sock.emit(0,'MESSAGE_CREATE',extra); await advance(2000);
check('no overlapping scheduled poll during REST read', reads.length===3);
block.resolve([reply]); block=null; await settle(); await advance(0);
check('hint during a read triggers one follow-up at committed cursor', reads.length===4 && reads[3].cursor===reply.id && data.get('cursor:'+ch)===extra.id);
await advance(1200);
check('native reply and follow-up use the existing thread path', sends.length===3 && sends.some(x=>x.to===reply.id) && sends.some(x=>x.to===extra.id));
failure=true; sock.emit(0,'MESSAGE_CREATE',mk(5,{mentions:[{id:bot}]})); await advance(0);
sock.emit(0,'MESSAGE_CREATE',mk(6,{mentions:[{id:bot}]})); await advance(5000);
check('Gateway hints do not bypass REST error retry delay', reads.length===5);
await api.dispatch('gateway.stop', {});
sock.emit(0,'MESSAGE_CREATE',mk(5,{mentions:[{id:bot}]})); await advance(30000);
check('stopped socket ignored; REST catch-up still runs without duplicate ingest', reads.length===6 && summaries.at(-1).ingested===0 && sends.length===3);
const oldAi = aiCalls;
const cmd = mk(21,{content:'<@'+bot+'> !ping',mentions:[{id:bot}]});
inbox.push(cmd); await advance(30000);
check('mention !ping is threaded, measured and never invokes chat AI', sends.at(-1).text==='Pong — Discord REST: 42 ms.' && sends.at(-1).to===cmd.id && aiCalls===oldAi && pingCalls===1);
pingUnavailable=true;
const nick = mk(22,{content:'<@!'+bot+'> !ping',mentions:[{id:bot}]});
inbox.push(nick); await advance(30000);
check('nickname mention reports latency unavailable without AI', sends.at(-1).text==='Discord REST latency unavailable.' && sends.at(-1).to===nick.id && aiCalls===oldAi && pingCalls===2);
pingUnavailable=false;
const prefix = mk(23,{content:'!chloe ping'}); inbox.push(prefix); await advance(30000);
check('configured-prefix ping uses the same command', sends.at(-1).to===prefix.id && pingCalls===3 && aiCalls===oldAi);
const totalReads = reads.length;
eng.stop(); await settle(); await advance(30000);
check('engine stop cancels scheduled poll', reads.length===totalReads);
return { version: api.getVersion(), checks };