// Isolated synthetic workflow/pixel checks. This does not evaluate portrait quality.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {chromium} from 'playwright-core';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';
import {FACE_RETOUCH_LEVEL_VERSION} from '../public/face-retouch-levels.js';

const f=await deskFixture(),browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
const out=path.resolve('tmp/main-face-ui');await fs.mkdir(out,{recursive:true});
const errors=[],submissions=[],compositions=[];
const page=await browser.newPage({viewport:{width:1360,height:900}});page.setDefaultTimeout(20000);
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(m.type()==='error')console.error('Browser:',m.text());});
page.on('response',r=>{if(r.status()>=400)console.error('HTTP',r.status(),new URL(r.url()).pathname);});
page.on('request',r=>{if(r.method()!=='POST')return;const u=new URL(r.url()).pathname;
 if(/^\/api\/studio\/ai-runs(?:\/[^/]+\/next)?$/.test(u))submissions.push({url:u,input:r.postDataJSON()});
 if(/^\/api\/workflows\/[^/]+\/retry$/.test(u))compositions.push(r.postDataJSON());
});
async function until(fn,label){for(let n=0;n<400;n++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,25));}throw Error('Timed out: '+label);}
const photoId=()=>new URL(page.url()).searchParams.get('canvasPhoto');
const draft=id=>f.ok('/api/studio/canvas-drafts/'+id);
const record=()=>page.evaluate(id=>JSON.parse(localStorage.getItem('houtu-face-panel-v1:'+id)||'null'),photoId());
async function png(width,height,seed){const pixels=Buffer.alloc(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){
 const i=(y*width+x)*4;pixels[i]=(x+seed)%220;pixels[i+1]=(y*2+seed)%220;pixels[i+2]=(x+y+seed)%200;
 pixels[i+3]=x<8?0:x<16?128:255;
 }return sharp(pixels,{raw:{width,height,channels:4}}).png().toBuffer();}
async function upload(width,height,name,seed){await page.locator('#file').setInputFiles({name,mimeType:'image/png',buffer:await png(width,height,seed)});
 await page.waitForFunction(name=>document.querySelector('#docName').textContent===name&&!document.querySelector('#export').disabled,name);
 await page.locator('[data-section=paint]').click();await page.locator('#face-paint-mode-cos').waitFor();return photoId();}
async function selectModel(){const model=page.locator('#unified-face select').filter({has:page.locator('option[value="test-model"]')});
 await page.locator('#unified-face details').evaluate(el=>{el.open=true;});
 await until(async()=>await model.count()===1&&await model.isEnabled(),'model list');await model.selectOption('test-model');}
async function rectangle(width,height,{small=false,reverse=false}={}){
 await page.locator('#face-paint-select').click();
 // This is the host's original-image geometry, including fit padding and zoom.
 const points=await page.locator('#stage').evaluate((canvas,{width,height,small,reverse})=>{
  const b=canvas.getBoundingClientRect(),vw=canvas.clientWidth,vh=canvas.clientHeight,pad=vw<500?9:22;
  const fit=Math.min(Math.max(5,vw-2*pad)/width,Math.max(5,vh-2*pad)/height),zoom=parseFloat(document.querySelector('#zoomLabel').textContent);
  const w=width*fit*zoom,h=height*fit*zoom,x=b.x+(vw-w)/2,y=b.y+(vh-h)/2;
  const a={x:x+w*.25,y:y+h*.25},z={x:x+w*(small?.28:.75),y:y+h*(small?.28:.75)};
  return reverse?[z,a]:[a,z];
 },{width,height,small,reverse});
 await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();await page.mouse.move(points[1].x,points[1].y,{steps:8});await page.mouse.up();
}
async function jobDone(id){return until(async()=>{const j=await f.ok('/api/jobs/'+id);assert.ok(!['error','cancelled'].includes(j.status),j.message);return j.status==='done'?j:null;},'job done');}
async function bytes(url){const r=await fetch(f.origin+url);assert.ok(r.ok,url);return Buffer.from(await r.arrayBuffer());}
async function rgba(buffer){return sharp(buffer).ensureAlpha().raw().toBuffer({resolveWithObject:true});}
async function snapshotJob(rec){const job=await jobDone(rec.jobId),workflow=await f.ok('/api/workflows/'+job.workflowId);
 const generate=workflow.steps.find(s=>s.id==='generate');const raw=await bytes('/api/workflows/'+workflow.id+'/assets/'+generate.output.rawAsset);
 return {job,workflow,raw,generate,source:await rgba(await bytes(job.sourceUrl)),output:await rgba(await bytes(job.outputUrl))};}
function outsideEqual(actual,source,selection){const {width,height}=source.info;assert.equal(actual.info.width,width);assert.equal(actual.info.height,height);
 const left=Math.round(selection.x*width),top=Math.round(selection.y*height),right=Math.round((selection.x+selection.width)*width),bottom=Math.round((selection.y+selection.height)*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(x<left||x>=right||y<top||y>=bottom){const i=(y*width+x)*4;assert.deepEqual(actual.data.subarray(i,i+4),source.data.subarray(i,i+4),'outside RGBA at '+x+','+y);}}
async function accepted(id,previous){return until(async()=>{const d=await draft(id);return d.cursor!==previous?d:null;},'accepted canvas history');}
async function compose(value,id,previous){await page.locator('#face-paint-blend').evaluate((input,value)=>{input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));},String(value));
 await until(()=>page.locator('#face-paint-compose').isEnabled(),'compose enabled');await page.locator('#face-paint-compose').click();
 const d=await accepted(id,previous);await until(()=>page.locator('#face-paint-compose').isEnabled(),'compose finished');return d;}

let release=null;
try{
 await page.goto(f.origin+'/workbench/');assert.equal(new URL(page.url()).pathname,'/workbench/');
 await page.evaluate(()=>{window.faceTestCanvas=document.querySelector('#stage');});
 for(const [index,width,height,mode]of [[0,400,320,'anime'],[1,320,440,'cos']]){
  const id=await upload(width,height,'synthetic-face-'+index+'.png',37+index*61);
  assert.deepEqual(await page.getByRole('radiogroup',{name:'处理方式'}).getByRole('radio').allTextContents(),['质感厚涂','二次元厚涂','非厚涂精修']);
  assert.equal(await page.getByRole('button',{name:'矩形框选脸部',exact:true}).isVisible(),true);
  await selectModel();assert.equal(await page.locator('#face-paint-generate').isDisabled(),true,'selection is required');
  const originalDraft=await draft(id);await rectangle(width,height,{small:true});
  assert.equal(await page.locator('#face-paint-generate').isDisabled(),true,'sub-64px region is blocked');
  await page.locator('#fit').click();await page.locator('#larger').click();await rectangle(width,height,{reverse:index===1});
  await until(()=>page.locator('#face-paint-generate').isEnabled(),'valid rectangle');
  await rectangle(width,height,{small:true});
  assert.equal(await page.locator('#face-paint-generate').isDisabled(),true,'invalid reselect clears the former valid region');
  await rectangle(width,height,{reverse:index===1});
  await until(()=>page.locator('#face-paint-generate').isEnabled(),'valid region after invalid reselect');
  assert.equal((await draft(id)).cursor,originalDraft.cursor,'face selection must not commit a color mask');
  assert.deepEqual((await draft(id)).nodes,originalDraft.nodes,'face selection leaves existing edit nodes intact');
  await page.locator('#face-paint-mode-'+mode).click();
  assert.equal(await page.locator('#face-paint-mode-'+mode).getAttribute('aria-checked'),'true');
  f.bridge.pauseRender=new Promise(r=>{release=r;});const before=f.bridge.images.length;
  await page.locator('#face-paint-generate').evaluate(button=>{button.click();button.click();});
  await until(()=>f.bridge.images.length===before+1,'one fake generation started');
  assert.equal(await page.locator('#face-paint-generate').isDisabled(),true);
  const pending=await record();assert.ok(pending.requestKey);assert.equal(pending.options.operation,'face');assert.equal(pending.options.style,mode);
  assert.equal(pending.intent.model,'test-model');assert.ok(pending.intent.connection?.bindingId,'explicit connection binding');
  for(const key of ['x','y','width','height'])assert.ok(Math.abs(pending.selection[key]-({x:.25,y:.25,width:.5,height:.5})[key])<.008,'original geometry '+key);
  const advanced=submissions.filter(s=>s.url.endsWith('/next')&&s.input.workflowId===pending.workflowId);assert.equal(advanced.length,1,'double click advances once');
  assert.equal(advanced[0].input.connection.bindingId,pending.intent.connection.bindingId);
  const mask=await rgba(Buffer.from(advanced[0].input.targetMask.split(',')[1],'base64'));assert.equal(mask.info.width,width);assert.equal(mask.info.height,height);
  assert.equal(mask.data[0],0);assert.equal(mask.data[((Math.floor(height/2)*width+Math.floor(width/2))*4)],255);
  release();release=null;f.bridge.pauseRender=null;
  const applied=await accepted(id,originalDraft.cursor);await until(async()=>{const r=await record();return r?.completed&&r.jobId&&r.applied;},'saved job applied');
  const rec=await record(),initial=await snapshotJob(rec);outsideEqual(initial.output,initial.source,rec.selection);
  assert.equal(initial.job.model,'test-model');assert.equal(initial.job.resolvedModel,'test-model');
  assert.equal(initial.job.operation,'face');assert.equal(initial.job.style,mode);assert.ok(initial.job.account);
  const at=(Math.floor(height*.5)*width+Math.floor(width*.5))*4;
  assert.notDeepEqual(initial.output.data.subarray(at,at+3),initial.source.data.subarray(at,at+3),'synthetic interior really changes');
  const rawId=initial.generate.output.rawAsset,attempts=initial.generate.attempts.length;
  let current=applied;
  // Local composition must still work after generation authorization is gone.
  f.bridge.signed=false;await page.evaluate(()=>window.dispatchEvent(new Event('houtu:connections-changed')));
  for(const blend of [0,50,100,0]){
   current=await compose(blend,id,current.cursor);const result=await snapshotJob(await record());
   assert.equal(result.generate.output.rawAsset,rawId);assert.deepEqual(result.raw,initial.raw);assert.equal(result.generate.attempts.length,attempts);
   assert.equal(f.bridge.images.length,before+1,'blending never generates');outsideEqual(result.output,initial.source,rec.selection);
   if(blend===0)assert.deepEqual(result.output.data,initial.output.data,'zero restores original edited candidate');
   if(blend===100)assert.deepEqual(result.output.data,initial.source.data,'100 retains all source RGBA');
   if(blend===50)for(let c=0;c<3;c++)assert.ok(Math.abs(result.output.data[at+c]-(initial.output.data[at+c]+initial.source.data[at+c])/2)<=2,'half blend channel '+c);
   assert.equal(compositions.at(-1).step,'compose');assert.equal(compositions.at(-1).targetSettings.sourceRetention,blend);
  }
  await page.locator('#undo').click();await until(async()=>(await draft(id)).cursor!==current.cursor,'undo composite');
  assert.equal(await page.locator('#face-paint-compose').isDisabled(),true,'old history cannot overwrite current source');
  await page.locator('#redo').click();await until(async()=>(await draft(id)).cursor===current.cursor,'redo composite');
  assert.equal(f.bridge.images.length,before+1,'undo and redo do not regenerate');
  f.bridge.signed=true;await page.evaluate(()=>window.dispatchEvent(new Event('houtu:connections-changed')));
  if(index===0){await page.setViewportSize({width:320,height:900});await page.locator('[data-section=paint]').click();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'320px page overflow');
   assert.ok(await page.locator('#unified-face').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'320px face panel overflow');
   await page.screenshot({path:path.join(out,'320.png'),fullPage:true});await page.setViewportSize({width:1360,height:900});}
 }
 // An unresolved submission receipt must be recovered by reading its saved task.
 const id=await upload(400,320,'synthetic-unknown-receipt.png',115);await selectModel();await page.locator('#fit').click();await rectangle(400,320);
 await page.locator('#face-paint-mode-natural').click();let intercepted=0;
 await page.route('**/api/studio/ai-runs/*/next',async route=>{intercepted++;await route.fetch();await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic lost receipt after submission'})});});
 const before=f.bridge.images.length;await page.locator('#face-paint-generate').click();
 await until(async()=>{const r=await record();return r?.completed&&r.applied;},'unknown receipt recovered');
 assert.equal(intercepted,1);assert.equal(f.bridge.images.length,before+1);
 await page.locator('#face-paint-refresh').click();await until(()=>page.locator('#face-paint-refresh').isEnabled(),'refresh done');
 assert.equal(intercepted,1,'refresh must not replay next');assert.equal(f.bridge.images.length,before+1);
 const saved=await record();assert.equal(saved.options.style,'natural');assert.equal(saved.photoId,id);
 assert.equal(saved.options.task.faceRetouchVersion,FACE_RETOUCH_LEVEL_VERSION,'natural degree opts into the existing versioned face prompt');
 const natural=await snapshotJob(saved);assert.equal(natural.job.task.faceRetouchVersion,FACE_RETOUCH_LEVEL_VERSION);
 assert.match(natural.generate.output.compiledPrompt,new RegExp('本项程度 '+saved.options.task.level+'/10'));
 // Selecting a different image must not carry over this rectangle or its compose action.
 await upload(320,440,'synthetic-new-owner.png',193);await page.locator('#face-paint-mode-cos').click();await page.locator('#face-paint-detect').click();await page.waitForFunction(()=>document.querySelector('#face-paint-route')?.textContent.includes('尚未配置本地厚涂模型'));assert.equal(f.bridge.images.length,before+1,'hardware detection must not generate');assert.equal(await page.locator('#face-paint-generate').isDisabled(),true);
 assert.equal(await page.locator('#face-paint-compose').isDisabled(),true);assert.equal(f.bridge.images.length,before+1);
 assert.equal(await page.evaluate(()=>window.faceTestCanvas===document.querySelector('#stage')),true,'same host canvas');
 // A provider that returns a square for a portrait crop must not replace the
 // current canvas, and the geometry error must outrank a ready-runtime hint.
 await page.unroute('**/api/studio/ai-runs/*/next');await selectModel();await page.locator('#fit').click();await rectangle(320,440);
 const owner=photoId(),untouched=await draft(owner),count=f.bridge.images.length,wrong=(await sharp({create:{width:512,height:512,channels:3,background:'#987654'}}).png().toBuffer()).toString('base64');
 f.bridge.prependListener('notification',(method,params)=>{if(method==='item/completed'&&params.item?.type==='imageGeneration')params.item.result=wrong;});
 await page.locator('#face-paint-generate').click();await until(async()=>{const r=await record();return r?.jobId&&(await f.ok('/api/jobs/'+r.jobId)).status==='error';},'geometry mismatch blocked');
 await page.waitForFunction(()=>document.querySelector('#face-paint-status').textContent.includes('停止回贴'));
 assert.equal((await draft(owner)).cursor,untouched.cursor,'bad geometry never enters canvas history');assert.equal(await page.locator('#face-paint-status').getAttribute('data-error'),'true');
 await page.locator('#face-paint-refresh').click();await until(()=>page.locator('#face-paint-refresh').isEnabled(),'geometry status refreshed');assert.equal(f.bridge.images.length,count+1,'refresh never resubmits the rejected image');
 await page.setViewportSize({width:320,height:900});await page.locator('#face-paint-status').scrollIntoViewIfNeeded();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(out,'geometry-rejected-320.png'),fullPage:true});await page.setViewportSize({width:1360,height:900});
 assert.deepEqual(errors,[]);
 await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
 const result={pass:true,syntheticSources:4,realGenerations:0,fakeGenerations:f.bridge.images.length,modes:3,blend:[0,50,100],sameCanvas:true,viewport320:true,invalidReselect:true,malformedReturnBlocked:true,badGeometryNeverApplied:true,geometryErrorVisible:true};
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify(result));
}catch(error){console.error(JSON.stringify({pageErrors:errors,url:page.url()}));await page.screenshot({path:path.join(out,'failed.png'),fullPage:true}).catch(()=>{});throw error;}
finally{release?.();await browser.close();await f.close();}
