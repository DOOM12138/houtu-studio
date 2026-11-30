import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {chromium} from 'playwright-core';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';

// All server data and pictures are synthetic and isolated; no installed app is used.
const fixture=await deskFixture(),out=path.resolve('tmp/export-delivery-ui');
await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
const errors=[],staged=[],checks=[];
try{
 const context=await browser.newContext({viewport:{width:1100,height:850},acceptDownloads:true});
 await context.addInitScript(()=>{
  window.houtuDesktopExports=true;window.houtuDesktopExportProtocol=1;
  window.__nativeMessages=[];window.__nativeListeners=[];window.__exportReplies=[];
  window.chrome=window.chrome||{};
  window.chrome.webview={postMessage:text=>window.__nativeMessages.push(JSON.parse(text)),addEventListener:(type,fn)=>{if(type==='message')window.__nativeListeners.push(fn);},removeEventListener:(type,fn)=>{window.__nativeListeners=window.__nativeListeners.filter(v=>v!==fn);}};
  window.__reply=(requestId,status,extra={})=>{for(const fn of window.__nativeListeners)fn({data:{type:'houtu-export-result',requestId,status,...extra}});};
  window.addEventListener('message',e=>{if(e.data?.scope==='houtu-workbench-export-result')window.__exportReplies.push(e.data);});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/desktop/downloads')staged.push(r.json());});
 const messageCount=()=>page.evaluate(()=>window.__nativeMessages.length);
 async function nextMessage(before){await page.waitForFunction(n=>window.__nativeMessages.length===n+1,before);return page.evaluate(()=>window.__nativeMessages.at(-1));}
 async function reply(message,status,extra={}){await page.evaluate(({message,status,extra})=>window.__reply(message.requestId,status,{name:message.name,...extra}),{message,status,extra});}
 async function bytesMatch(message,expected){const response=await fetch(message.url);assert.equal(response.status,200);const bytes=Buffer.from(await response.arrayBuffer());assert.equal(response.headers.get('x-houtu-content-sha256'),createHash('sha256').update(bytes).digest('hex'));if(expected)assert.deepEqual(bytes,expected);return bytes;}
 async function screenshot(name){await page.setViewportSize({width:320,height:740});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'320px page overflow');await page.screenshot({path:path.join(out,name+'-320.png'),fullPage:true});await page.setViewportSize({width:1100,height:850});}

 await page.goto(fixture.origin+'/workbench/');
 const input=await sharp({create:{width:64,height:48,channels:4,background:{r:91,g:128,b:163,alpha:.7}}}).png().toBuffer();
 await page.locator('#file').setInputFiles({name:'synthetic-export.png',mimeType:'image/png',buffer:input});
 await page.waitForFunction(()=>document.querySelector('#docName')?.textContent==='synthetic-export.png'&&!document.querySelector('#export').disabled);
 for(const [mime,status]of [['image/png','cancelled'],['image/png','error'],['image/png','saved'],['image/jpeg','saved']]){
  const before=await messageCount(),stageBefore=staged.length;
  await page.locator('#export').click();await page.waitForFunction(()=>!document.querySelector('#doExport').disabled);
  await page.locator('#exportFormat').selectOption(mime);await page.locator('#doExport').click();
  const message=await nextMessage(before);assert.equal(message.type,'saveExport');assert.ok(message.requestId);assert.equal(await page.locator('#export').isDisabled(),true);assert.equal(await page.locator('#doExport').isDisabled(),true);
  await page.locator('#doExport').evaluate(e=>{e.click();e.click();});assert.equal(await messageCount(),before+1,'duplicate click must not open another native save');
  await page.evaluate(()=>window.__reply('unrelated-request','saved'));assert.equal(await page.locator('#doExport').isDisabled(),true,'unrelated ACK must not unlock export');
  const bytes=await bytesMatch(message),metadata=await sharp(bytes).metadata();assert.equal(metadata.width,64);assert.equal(metadata.height,48);assert.equal(metadata.format,mime==='image/jpeg'?'jpeg':'png');
  assert.equal(staged.length,stageBefore+1,'exactly one blob stage');const receipt=await staged.at(-1);assert.equal(receipt.bytes,bytes.length);assert.equal(receipt.sha256,createHash('sha256').update(bytes).digest('hex'));
  if(status==='cancelled')await screenshot('image-pending');
  await reply(message,status,status==='error'?{message:'Synthetic disk write failure'}:{});
  await page.waitForFunction(()=>!document.querySelector('#export').disabled);
  const toast=await page.locator('#toast').innerText();
  if(status==='error')assert.match(toast,/Synthetic disk write failure/);else if(status==='cancelled')assert.match(toast,/取消/);else assert.match(toast,/已保存/);
  if(status!=='saved'){assert.doesNotMatch(toast,/已保存/);await page.evaluate(()=>document.querySelector('#dialog').close());}
 }
 checks.push('unified PNG/JPEG: pending lock, single click, cancel/error/retry, byte/hash integrity');

 for(const route of ['/logs/','/settings/#logs']){
  await page.goto(fixture.origin+route);await page.locator('#logs-export').waitFor();await page.locator('#logs-export').click();await page.locator('#logs-download').waitFor({state:'visible'});
  for(const status of ['cancelled','error','saved']){
   const before=await messageCount();await page.locator('#logs-save').click();const message=await nextMessage(before);
   await page.locator('#logs-save').evaluate(e=>{e.click();e.click();});assert.equal(await messageCount(),before+1);
   const pending=await page.locator('#logs-status').innerText();assert.ok(pending);assert.doesNotMatch(pending,/已保存/);
   await page.locator('#logs-refresh').click();await page.waitForFunction(()=>!document.querySelector('#logs-refresh').disabled);assert.equal(await page.locator('#logs-status').innerText(),pending,'refresh must preserve pending save status');
   const bytes=await bytesMatch(message);assert.ok(bytes.length>0);assert.ok((await page.locator('#logs-sha').textContent()).includes(createHash('sha256').update(bytes).digest('hex')),'log receipt must describe the transferred ZIP');
   await reply(message,status,status==='error'?{message:'Synthetic log destination denied'}:{});
   await page.waitForFunction(({before})=>!document.querySelector('#logs-save').matches('[aria-disabled="true"]')&&document.querySelector('#logs-status').textContent!==before,{before:pending});
   const result=await page.locator('#logs-status').innerText();if(status==='saved')assert.match(result,/已保存/);else if(status==='error')assert.match(result,/Synthetic log destination denied/);else assert.match(result,/取消/);
   await page.locator('#logs-refresh').click();await page.waitForFunction(()=>!document.querySelector('#logs-refresh').disabled);assert.equal(await page.locator('#logs-status').innerText(),result,'refresh must preserve completed save status');
  }
  await screenshot(route.startsWith('/logs')?'logs':'settings-logs');
 }
 checks.push('standalone/settings logs: pending, repeated click, cancel/error/retry, persistent refresh feedback');

 await page.goto(fixture.origin+'/workbench/');await page.locator('#file').setInputFiles({name:'embedded-synthetic.png',mimeType:'image/png',buffer:input});await page.waitForFunction(()=>!document.querySelector('#export').disabled);
 await page.locator('#sectionTool').click();await page.frameLocator('#advancedFrame iframe').locator('#adjust-exposure').waitFor();
 const child=page.frames().find(f=>f.url().includes('embedded=workbench'));assert.ok(child);await child.waitForFunction(()=>typeof window.houtuSaveBlob==='function'&&typeof window.houtuSaveExport==='function');
 const payload=Buffer.from('Synthetic iframe export bytes\n');
 const before=await messageCount(),stageBefore=staged.length;
 await child.evaluate(data=>{window.__childResult=null;window.houtuSaveBlob(new Blob([new Uint8Array(data)],{type:'application/octet-stream'}),'iframe.bin').then(receipt=>window.__childResult={receipt},error=>window.__childResult={error:error.message});},[...payload]);
 const message=await nextMessage(before);await bytesMatch(message,payload);assert.equal(await child.evaluate(()=>window.__nativeMessages.length),0,'iframe must relay through parent, not call native directly');assert.equal(await child.evaluate(()=>window.__childResult),null);
 await reply(message,'saved');await child.waitForFunction(()=>window.__childResult);assert.equal(await child.evaluate(()=>window.__childResult.receipt.status),'saved');assert.equal(staged.length,stageBefore+1,'parent must not stage an already-staged child export again');
 for(const status of ['cancelled','error']){
  const count=await messageCount();await child.evaluate(url=>{window.__childResult=null;window.houtuSaveExport(url,'iframe-again.bin').then(receipt=>window.__childResult={receipt},error=>window.__childResult={error:error.message});},message.url);const next=await nextMessage(count);await reply(next,status,{message:'Synthetic embedded save denied'});await child.waitForFunction(()=>window.__childResult);const result=await child.evaluate(()=>window.__childResult);if(status==='error')assert.match(result.error,/Synthetic embedded save denied/);else assert.equal(result.receipt.status,'cancelled');
 }
 assert.equal(staged.length,stageBefore+1,'URL relay must not re-stage');assert.ok(await child.evaluate(()=>window.__exportReplies.length>=3));
 const lastReply=await child.evaluate(()=>window.__exportReplies.at(-1)),beforeSpoof=await messageCount();
 await page.evaluate(()=>{window.__spoofSeen=false;window.addEventListener('message',function done(e){if(e.data?.spoofProbe){window.removeEventListener('message',done);window.__spoofSeen=true;}});const frame=document.createElement('iframe');frame.name='unrelated-export-probe';frame.hidden=true;frame.src='about:blank';document.body.append(frame);});
 const unrelated=page.frames().find(f=>f.name()==='unrelated-export-probe');assert.ok(unrelated);
 await unrelated.evaluate(({token,url,origin})=>parent.postMessage({scope:'houtu-workbench-tool',type:'save',token,requestId:'wrong-frame',url,spoofProbe:true},origin),{token:lastReply.token,url:message.url,origin:fixture.origin});await page.waitForFunction(()=>window.__spoofSeen);await page.locator('iframe[name="unrelated-export-probe"]').evaluate(e=>e.remove());
 assert.equal(await messageCount(),beforeSpoof,'a different frame cannot reuse the active child token');
 await screenshot('embedded');checks.push('iframe: parent-only native delivery, matching reply, blob/URL bytes, no extra staging');

 // Native protocol negotiation: old hosts truthfully report submission only.
 const old=await browser.newPage();await old.addInitScript(()=>{window.houtuDesktopExports=true;window.__nativeMessages=[];window.chrome=window.chrome||{};window.chrome.webview={postMessage:text=>window.__nativeMessages.push(JSON.parse(text)),addEventListener(){}};});await old.goto(fixture.origin+'/logs/');
 const submitted=await old.evaluate(url=>window.houtuSaveExport(url,'legacy.bin'),message.url);assert.equal(submitted.status,'submitted');assert.equal(await old.evaluate(()=>window.__nativeMessages.length),1);await old.close();
 const plain=await browser.newPage({acceptDownloads:true});await plain.goto(fixture.origin+'/logs/');const downloadPending=plain.waitForEvent('download');const browserReceipt=await plain.evaluate(url=>window.houtuSaveExport(url,'browser.bin'),message.url);assert.equal(browserReceipt.status,'submitted');const download=await downloadPending;assert.deepEqual(await fs.readFile(await download.path()),payload);await plain.close();
 checks.push('old-host/browser fallback: submitted, never falsely saved');

 const timed=await context.newPage();await timed.goto(fixture.origin+'/logs/');
 const timedResult=await timed.evaluate(async url=>{const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15*60*1000?0:ms,...args);try{return await window.houtuSaveExport(url,'unconfirmed.bin');}catch(error){return {error:error.message};}finally{window.setTimeout=timer;}},message.url);
 assert.match(timedResult.error,/尚未收到保存结果/);assert.equal(await timed.evaluate(()=>window.__nativeMessages.length),1,'timeout must not retry or invoke fallback download');await timed.close();checks.push('native timeout: unconfirmed error without automatic duplicate');

 // Reinstallation replaces callback without nesting wrappers or listeners.
 const intercept=await context.newPage();await intercept.goto(fixture.origin+'/logs/');await intercept.evaluate(()=>{window.__interceptCalls=[];window.houtuInterceptBlobDownloads(async()=>window.__interceptCalls.push('old'));window.houtuInterceptBlobDownloads(async()=>window.__interceptCalls.push('new'));const a=document.createElement('a');a.download='idempotent.bin';a.href=URL.createObjectURL(new Blob(['synthetic']));a.click();});await intercept.waitForFunction(()=>window.__interceptCalls.length);assert.deepEqual(await intercept.evaluate(()=>window.__interceptCalls),['new']);
 await intercept.evaluate(()=>{const a=document.createElement('a');a.download='connected.bin';a.href=URL.createObjectURL(new Blob(['connected']));document.body.append(a);a.click();a.click();a.remove();});await intercept.waitForFunction(()=>window.__interceptCalls.length===2);assert.deepEqual(await intercept.evaluate(()=>window.__interceptCalls),['new','new']);await intercept.close();
 checks.push('legacy blob interceptor: idempotent latest callback, detached/connected click deduplication');
 assert.equal(fixture.bridge.images.length,0);assert.equal(fixture.bridge.reads.length,0);assert.deepEqual(errors,[]);
 const result={result:'PASS',checks,screenshots:out,realAiCalls:0,nativeUi:false,nativeBridge:'mocked WebView2 acknowledgments, not EXE acceptance'};await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();await fixture.close();}
