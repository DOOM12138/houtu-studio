// Isolated, mock-only UI audit. No real image service or installed app state.
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {chromium} from 'playwright-core';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';
import {FACE_RETOUCH_IDS as ids,FACE_RETOUCH_LEVEL_VERSION as version} from '../public/face-retouch-levels.js';
const f=await deskFixture(),errors=[];
const browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
const picture=await sharp({create:{width:240,height:320,channels:3,background:'#a79b91'}}).png().toBuffer();
try{
 for(const operation of ids){
  const context=await browser.newContext({viewport:{width:320,height:900}});
  const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(f.origin+'/ai/?tool='+operation);
  await page.locator('#edit-style').selectOption('natural');
  await page.locator('#target-auto').uncheck();
  await page.locator('#prompt-preview').evaluate(e=>{e.open=true;});
  for(const n of [1,10]){
   await page.locator('#task-level').evaluate((input,value)=>{input.value=String(value);input.dispatchEvent(new Event('input',{bubbles:true}));},n);
   await page.waitForFunction(n=>document.querySelector('#compiled-prompt').textContent.includes('本项程度 '+n+'/10'),n);
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),operation+' 320px overflow');
  await page.locator('#file').setInputFiles({name:'face-level-fixture.png',mimeType:'image/png',buffer:picture});
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
  await page.locator('#generate').click();const result=await response;
  assert.equal(result.status(),202);const sent=result.request().postDataJSON();
  assert.equal(sent.task.level,10);assert.equal(sent.task.faceRetouchVersion,version);
  await page.waitForSelector('#reuse-result:not([hidden])');
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.equal(f.bridge.images.length,5);
 console.log(JSON.stringify({pass:true,classicFunctions:5,levels:[1,10],viewport:320,markerForwarded:true,mockGenerations:5,realGenerations:0}));
}finally{await browser.close();await f.close();}
