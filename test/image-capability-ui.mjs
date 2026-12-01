// Synthetic no-AI check of the actual workbench at desktop and narrow widths.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {chromium} from 'playwright-core';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';

const f=await deskFixture(),browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
f.bridge.account=async()=>({email:'free-ui@example.invalid',plan:'free'});
const out=path.resolve('tmp/image-capability-review');await fs.mkdir(out,{recursive:true});const results=[];
try{
 const buffer=await sharp({create:{width:360,height:480,channels:3,background:'#89979a'}}).png().toBuffer();
 for(const width of [1280,320]){
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(f.origin+'/workbench/?panel=paint');await page.locator('#file').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer});
  await page.waitForFunction(()=>document.querySelector('#docName')?.textContent==='fixture.png'&&!document.querySelector('#export').disabled);
  await page.waitForFunction(()=>document.querySelector('#face-paint-status')?.textContent.includes('Free'));
  assert.equal(await page.locator('#face-paint-generate').isDisabled(),true);assert.equal(await page.locator('#face-paint-select').isEnabled(),true);
  await page.locator('[data-section=ai]').click();await page.waitForFunction(()=>document.querySelector('.desk-notice')?.textContent.includes('Free'));
  assert.equal(await page.locator('#desk-start').isDisabled(),true);
  await page.locator('[data-section=color]').click();assert.equal(await page.locator('#exposure').isEnabled(),true);assert.equal(await page.locator('#export').isEnabled(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[]);
  await page.screenshot({path:path.join(out,'capability-'+width+'.png'),fullPage:true});results.push({width,faceBlocked:true,autoBlocked:true,messageVisible:true,localAdjustments:true,exportEnabled:true,noOverflow:true});await page.close();
 }
 assert.equal(f.bridge.images.length,0);await fs.writeFile(path.join(out,'ui-result.json'),JSON.stringify({pass:true,realGenerations:0,results},null,2));console.log(JSON.stringify({pass:true,realGenerations:0,results}));
}finally{await browser.close();await f.close();}
