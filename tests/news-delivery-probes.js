// Run via page_eval. Real engine with a fake feed, Discord transport and isolated store.
const bundle = await (await fetch('src/engine.bundle.js')).text();
const engine = new Function('globalThis',bundle+'\nreturn globalThis.ChloeT0;')({});
const channelId='999', id='feed1', key='news:'+channelId, data=new Map();
const feed={id,channelId,site:'https://news.example/feed.xml',intervalMs:600000,maxItems:1};
const rss='<rss><channel><item><title>Example headline</title><link>https://news.example/first</link></item></channel></rss>';
let now=Date.now(), attempts=0, fetches=0, outcome='gate';
const store={get:async k=>structuredClone(data.get(k)),set:async(k,v)=>data.set(k,structuredClone(v)),del:async k=>data.delete(k),listIndex:async()=>[],setIndex:async()=>{}};
const bot=engine.createEngine({clock:{now:()=>now},store,transport:{},log:()=>{},config:{channelId,newsFeeds:[feed],actPolicy:'allow',chanSpeak:false,fetchText:async()=>{fetches++;return {ok:true,value:rss};},send:async()=>{attempts++; if(outcome==='http') throw Object.assign(Error('mock error'),{status:403}); return outcome==='gate'?{gated:true,id:null}:{id:'123'};}}});
const checks=[];
function check(label,ok){if(!ok) throw Error(label+': '+JSON.stringify({attempts,fetches,record:data.get(key)}));checks.push(label);}
const record=()=>data.get(key)?.byFeed?.[id];
const manual=()=>bot.runNewsFeedNow(feed);
check('scheduled feed reports Speak off', (await bot.processNews(false)).blocked==='target channel Speak is off');
check('manual run with Speak off neither fetches nor sends', /Speak is off/.test((await manual()).reason) && !fetches && !attempts);
bot.updateConfig({chanSpeak:true});
check('mid-run gate never claims success or consumes stories', /Speak is off/.test((await manual()).reason) && !record()?.seen.length && !record()?.lastRun && record()?.lastResult==='failed');
outcome='http';
const failed=await bot.processNews(true);
check('scheduled runner exposes Discord HTTP failure without consuming stories', /HTTP 403/.test(failed.failed?.[0]?.error) && !record()?.seen.length && !record()?.lastRun);
outcome='ok'; now+=1000;
check('same story can retry and advance cadence after Discord confirms', (await manual()).ran==='posted' && record()?.seen.length===1 && record()?.lastRun===now && data.get(key)?.sent.length===1);
check('confirmed story is deduplicated', (await manual()).ran==='nothing' && attempts===3);
// Review reservations are distinct from a successful post: keep the entry on blocked/failed sends.
data.delete(key); bot.updateConfig({newsReview:true,chanSpeak:false});
check('manual review still stages while Speak is off', (await manual()).ran==='queued' && attempts===3);
const qid=(await bot.listNewsQueue()).queue[0]?.qid;
check('gated reviewed post stays queued', /Speak is off/.test((await bot.postNewsQueue({qid})).reason) && (await bot.listNewsQueue()).queue.length===1);
bot.updateConfig({chanSpeak:true});
check('confirmed reviewed post clears queue', (await bot.postNewsQueue({qid})).ok && !(await bot.listNewsQueue()).queue.length);
return {checks};