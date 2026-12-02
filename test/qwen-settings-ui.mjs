// Isolated UI fixture: no real Key, provider or image generation calls.
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';
import {chromium} from 'playwright-core';import {browserExecutable} from '../backend/platform-browser.mjs';import {deskFixture} from './helpers/desk-fixture.mjs';import {RelayBridge} from '../lib/relay-bridge.mjs';import {QWEN_PRESET} from '../public/connection-presets.js';
const f=await deskFixture();f.bridge.signed=false;const calls=[],key='fixture-qwen-ui-not-real';
const transport=async(url,init)=>{calls.push({url,init});assert.ok(url.endsWith('/models'));assert.equal(init.method,'GET');return new Response(JSON.stringify({data:[{id:QWEN_PRESET.defaultModel},{id:QWEN_PRESET.imageModel}]}),{headers:{'Content-Type':'application/json'}});};
f.app.bridge.relayFactory=p=>new RelayBridge(p,{fetchImpl:transport});
const browser=await chromium.launch({executablePath:await browserExecutable(),headless:true}),out=path.resolve('tmp/qwen-review');await fs.mkdir(out,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:320,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const ready=()=>page.waitForFunction(()=>document.querySelector('#connection-select')&&!document.querySelector('#connection-select').disabled);
 await page.goto(f.origin+'/settings/#accounts');await ready();await page.locator('#connection-preset').selectOption('qwen');
 assert.equal(await page.locator('#connection-image-protocol').inputValue(),'qwen-images');assert.equal(await page.locator('#connection-default-model').inputValue(),QWEN_PRESET.defaultModel);assert.equal(await page.locator('#connection-image-model').inputValue(),QWEN_PRESET.imageModel);assert.equal(await page.locator('#connection-image-model').isDisabled(),false);assert.match(await page.locator('#connection-image-hint').textContent(),/同一套地址和 Key/);
 assert.equal(await page.locator('#connection-url').inputValue(),'');await page.locator('#connection-qwen-workspace').fill('fixture');assert.equal(await page.locator('#connection-url').inputValue(),'https://fixture.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');await page.locator('#connection-key').fill(key);const saving=page.waitForResponse(r=>r.url().endsWith('/api/connections/save'));await page.locator('#connection-save').click();const profile=(await(await saving).json()).connection;assert.equal(profile.imageModel,QWEN_PRESET.imageModel);await ready();
 await page.locator('#connection-select').selectOption(profile.id);await ready();await page.waitForFunction(()=>document.querySelector('#connection-current').textContent.includes('Qwen'));
 await page.locator('#connection-edit-'+profile.id).click();assert.equal(await page.locator('#connection-image-model').inputValue(),QWEN_PRESET.imageModel);assert.equal(await page.locator('#connection-key').inputValue(),'');assert.match(await page.locator('#connection-list').textContent(),/出图：Qwen 图像编辑/);
 const before=(await f.ok('/api/connections')).connections[0].bindingId;
 await page.locator('#connection-qwen-workspace').fill('not/an/id');assert.equal(await page.locator('#connection-qwen-workspace').evaluate(n=>n.validity.valid),false);
 await page.locator('#connection-qwen-workspace').fill('fixture');assert.equal(await page.locator('#connection-qwen-workspace').evaluate(n=>n.validity.valid),true);
 const savedAgain=page.waitForResponse(r=>r.url().endsWith('/api/connections/save'));await page.locator('#connection-save').click();assert.equal((await(await savedAgain).json()).connection.bindingId,before);await ready();
 // Seed only an isolated historical profile, then migrate through the real UI without exposing or replacing its Key.
 await f.app.bridge.store.update(d=>{d.connections.find(p=>p.id===profile.id).baseUrl='https://dashscope.aliyuncs.com/compatible-mode/v1';});
 await page.reload();await ready();assert.match(await page.locator('#connection-list').textContent(),/需要更新地址/);await page.locator('#connection-edit-'+profile.id).click();assert.equal(await page.locator('#connection-qwen-workspace').getAttribute('required'),'');assert.equal(await page.locator('#connection-key').inputValue(),'');
 await page.locator('#connection-qwen-workspace').fill('workspace-fixture');await page.locator('#connection-qwen-region').selectOption('ap-southeast-1');assert.equal(await page.locator('#connection-url').inputValue(),'https://workspace-fixture.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1');
 const migrating=page.waitForResponse(r=>r.url().endsWith('/api/connections/save'));await page.locator('#connection-save').click();const migrated=(await(await migrating).json()).connection;assert.notEqual(migrated.bindingId,before);assert.equal(f.app.bridge.store.current().apiKey,key);await ready();
 await page.locator('#connection-edit-'+profile.id).click();assert.equal(await page.locator('#connection-qwen-fields').isVisible(),true);
 for(const width of [320,1280]){await page.setViewportSize({width,height:1000});for(const theme of ['light','dark']){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}await page.screenshot({path:path.join(out,'settings-'+width+'.png'),fullPage:true});}
 assert.deepEqual(errors,[]);assert.ok(calls.length>0);assert.equal(f.bridge.images.length,0);assert.equal((await page.content()).includes(key),false);
 console.log(JSON.stringify({pass:true,viewports:[320,1280],qwenPreset:true,wholeConnection:true,imageModelRetained:true,bindingUnchangedOnSave:true,realApiCalls:0}));
}finally{await browser.close();await f.close();}
