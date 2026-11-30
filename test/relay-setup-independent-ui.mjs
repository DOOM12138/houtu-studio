// Full settings page, isolated app and fake loopback /models only. Never uses user credentials.
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {createApp} from '../server.mjs';

const fakeKey='fixture-independent-ui-key-not-real';
const scratch=fileURLToPath(new URL('../tmp/',import.meta.url));
await mkdir(scratch,{recursive:true});
const directory=await mkdtemp(path.join(scratch,'independent-relay-ui-'));
const calls=[],errors=[],responses=[];let app,browser,releaseState;
class Official extends EventEmitter {
 loginCalls=0;modelCalls=0;
 async account(){return null;}
 async models(){this.modelCalls++;return [];}
 async login(){this.loginCalls++;return {authUrl:'https://auth.openai.com/fixture-pending-only'};}
 async stop(){}
 imageRuntimeStatus(){return {ready:true};}
}
const official=new Official();
const relay=createServer((req,res)=>{
 calls.push({url:req.url,method:req.method,authorization:req.headers.authorization});
 res.writeHead(req.url==='/v1/models'&&req.method==='GET'?200:404,{'Content-Type':'application/json'});
 res.end(JSON.stringify({data:[{id:'fixture-independent-model'}]}));
});
const watchdog=setTimeout(()=>{console.error('Independent UI test exceeded 90 second bound');process.exit(1);},90000);
try{
 await new Promise(resolve=>relay.listen(0,'127.0.0.1',resolve));
 app=await createApp({directory,bridge:official,automaticUpdateChecks:false,allowLoopbackConnections:true,platform:{async close(){}}});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 assert.notEqual(app.server.address().port,4317);
 const origin='http://127.0.0.1:'+app.server.address().port,relayURL='http://127.0.0.1:'+relay.address().port+'/v1';
 const csrf=(await(await fetch(origin+'/api/health')).json()).csrf;
 async function request(route,body){const response=await fetch(origin+route,{signal:AbortSignal.timeout(5000),...(body===undefined?{}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Paint-CSRF':csrf},body:JSON.stringify(body)})});return {status:response.status,data:await response.json()};}
 browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
 const page=await browser.newPage({viewport:{width:320,height:1000}});page.setDefaultTimeout(8000);
 page.on('pageerror',error=>errors.push(error.message));
 // Reject every non-loopback request, including any accidentally opened OAuth page.
 await page.context().route('**/*',route=>{const url=new URL(route.request().url());return url.hostname==='127.0.0.1'?route.continue():route.abort();});
 page.on('response',response=>{if(new URL(response.url()).pathname.startsWith('/api/connections'))responses.push(response.text().catch(()=>''));});
 const ready=()=>page.waitForFunction(()=>document.querySelector('#connection-save')&&!document.querySelector('#connection-save').disabled);
 async function saveSelectProbe(name){
  await ready();
  for(const [id,value]of [['connection-name',name],['connection-url',relayURL],['connection-key',fakeKey],['connection-default-model','fixture-independent-model']])await page.locator('#'+id).fill(value);
  await page.locator('#connection-analysis-protocol').selectOption('chat-completions');
  await page.locator('#connection-image-protocol').selectOption('images-edits');
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/connections/save');
  await page.locator('#connection-save').click();const response=await saved;assert.equal(response.status(),200);
  const profile=(await response.json()).connection;await ready();
  assert.equal(await page.locator('#connection-key').inputValue(),'');
  const selected=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/connections/select');
  await page.locator('#connection-select').selectOption(profile.id);assert.equal((await selected).status(),200);await ready();
  const tested=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/connections/test');
  await page.locator('#connection-test-'+profile.id).click();assert.equal((await tested).status(),200);await ready();
  assert.match(await page.locator('#connection-status').textContent(),/未调用 AI/);
  const models=await request('/api/models');assert.equal(models.status,200);assert.equal(models.data.connection.id,profile.id);assert.equal(models.data.signedIn,true);
  return profile;
 }
 // A failing official account/state read must not disable the independent Key form.
 await page.route('**/api/state',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fixture official state unavailable'})}));
 await page.goto(origin+'/settings/#accounts',{waitUntil:'domcontentloaded'});await ready();
 assert.match(await page.locator('#accounts').textContent(),/绑定中转站不需要先登录 ChatGPT/);
 assert.match(await page.locator('#settings-connections').textContent(),/无需登录 ChatGPT/);
 assert.equal(await page.evaluate(()=>Boolean(document.querySelector('#settings-connections').compareDocumentPosition(document.querySelector('#settings-login'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
 assert.match(await page.locator('#settings-login').locator('..').locator('..').textContent(),/官方 ChatGPT 登录（可选）/);
 assert.equal(await page.locator('#connection-key').getAttribute('type'),'password');
 await saveSelectProbe('State unavailable relay');assert.equal(official.loginCalls,0,'relay setup must never initiate official login');
 // Explicitly seed an incomplete official OAuth flow. It must not become a connection work lock.
 assert.equal((await request('/api/login',{})).status,200);assert.equal(official.loginCalls,1);
 assert.equal((await request('/api/state')).data.loginPending,true);
 assert.equal((await request('/api/connections')).data.busy,false);
 await saveSelectProbe('Pending OAuth relay');
 await page.unroute('**/api/state');
 // A state request that never resolves is stronger than a fast 503 failure.
 const gate=new Promise(resolve=>releaseState=resolve);let heldStateCount=0;
 await page.route('**/api/state',async route=>{heldStateCount++;await gate;await route.abort().catch(()=>{});});
 await page.reload({waitUntil:'domcontentloaded'});await ready();
 const profile=await saveSelectProbe('Held official state relay');assert.ok(heldStateCount>0);
 assert.equal(official.loginCalls,1,'the single OAuth call was explicitly seeded, never required by setup');
 // Seed the real backend work flag, rather than rewriting the /connections response.
 app.studio.active={projectId:'fixture-running-work',stop:false};
 assert.equal((await request('/api/connections')).data.busy,true);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#connection-current')?.textContent.includes('任务正在运行'));
 for(const id of ['connection-save','connection-select','connection-name','connection-key','connection-test-'+profile.id])assert.equal(await page.locator('#'+id).isDisabled(),true,id+' must lock during actual backend busy state');
 assert.equal((await request('/api/connections/test',{id:profile.id})).status,409);
 app.studio.active=null;await page.reload({waitUntil:'domcontentloaded'});await ready();
 for(const theme of ['light','dark']){await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'320px overflow in '+theme);}
 const stored=await page.evaluate(()=>JSON.stringify({...localStorage})),html=await page.content();
 assert.equal(stored.includes(fakeKey),false);assert.equal(html.includes(fakeKey),false);
 for(const response of await Promise.all(responses))assert.equal(response.includes(fakeKey),false,'credential leaked into public connection response');
 for(const call of calls){assert.equal(call.url,'/v1/models');assert.equal(call.method,'GET');assert.equal(call.authorization,'Bearer '+fakeKey);}
 assert.ok(calls.length>=3);assert.equal(official.modelCalls,0);assert.deepEqual(errors,[]);
 assert.equal((await request('/api/state')).data.loginPending,true,'OAuth must remain incomplete throughout');
 const result={pass:true,viewport:320,state503Independent:true,stateHeldIndependent:true,pendingOAuthIndependent:true,officialLoginRequired:false,seededOAuthCalls:1,backendBusyLocks:true,keyLeaks:0,realAIRequests:0,modelsOnlyRequests:calls.length};
 await writeFile(path.join(scratch,'independent-relay-ui-report.md'),'# Independent relay settings UI\n\nPASS: '+JSON.stringify(result)+'\n\nIsolated createApp and random loopback ports; fake credentials only. Real backend studio.active flag seeded to verify the work lock, without generating images. OAuth is explicitly seeded once and never completed. Both 503 and indefinitely held /api/state leave save/select/probe usable. No production data or port 4317 used.\n');
 console.log(JSON.stringify(result));
}finally{
 clearTimeout(watchdog);releaseState?.();
 if(app)app.studio.active=null;
 await browser?.close();await app?.close();relay.closeAllConnections();await new Promise(resolve=>relay.close(resolve));
 assert.ok(path.resolve(directory).startsWith(path.resolve(scratch)+path.sep));
 await rm(directory,{recursive:true,force:true});
}
