import {operationTrace} from './operation-trace.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {PHOTO_REVIEW_KEYS} from '../../backend/auto-photo-review.mjs';
import {createApp} from '../../server.mjs';

export class DeskBridge extends EventEmitter{
 images=[];reads=[];signed=true;subjects=0;pauseRender=null;paintTexturePass=true;
 async account(){return this.signed?{email:'desk@example.invalid',plan:'test'}:null;}
 async models(){return [{id:'test-model',name:'test-model'}];}async stop(){}async cancel(){}
 async analyzeImages(files,prompt,control){
  this.reads.push(prompt);control.resolvedModel='test-model';await control.onModelSelected?.('test-model');
  if(prompt.startsWith('你是二次元'))return {photoReview:PHOTO_REVIEW_KEYS.map(key=>({key,visible:key==='face',decision:key==='face'?'edit':'keep',...(key==='belly'?{correctionType:'none'}:{}),...(['legs','belly'].includes(key)&&prompt.includes('用户已启用自然美体偏好')?{bodyPreference:{applicable:false,confidence:1,reasonCode:'not-visible',reason:'Synthetic fixture: no visible contour'}}:{}),...(key==='outfit'&&prompt.includes('默认轻柔去褶皱')?{bodyPreference:{applicable:false,confidence:1,reasonCode:'not-visible',reason:'Synthetic fixture: no visible fabric'}}:{}),evidence:'Synthetic fixture: '+key,suggestion:key==='face'?'Refine visible face':'',selection:key==='face'?{x:0,y:0,width:1,height:1}:null})),summary:'场地线索不足',subjectPresent:true,observations:[],queries:[],sceneProfile:{scene:{kind:'unknown',confidence:'low',cues:[]},character:{kind:'unknown',cues:[]}}};
  if(prompt.startsWith('你是嵌入式')){
   const ids=JSON.parse(prompt.match(/只能安排这些实际节点(\[[^\]]*\])/)[1]);return {summary:'仅按授权任务编辑',selectedReferences:[],referenceReviews:[],actions:ids.map(id=>({id,prompt:'保留原图的角色造型和背景，整理当前部位。',parameters:id==='color'?{settings:{exposure:.15}}:{}}))};
  }
  if(prompt.includes('aligned:boolean'))return {...(prompt.includes('MASK_EVIDENCE_V1')?{coreComplete:true,majorEdgeDefects:false,minorDetailGapsOnly:false,minorGapTypes:[],parts:['face','hair','clothing','arms-hands','legs-feet','accessories','props','background'].map(key=>({key,status:'ok',issue:'none',box:key==='background'?{x:0,y:0,width:.05,height:.05}:{x:.25,y:.25,width:.25,height:.25},evidence:'Synthetic mock coverage for '+key+'; not real visual acceptance'}))}:{}),aligned:true,complete:true,backgroundExcluded:true,edgesAcceptable:true,confidence:.96,summary:'fixture'};
  const keys=['scope','identity','lighting','seams','color',...(prompt.includes('texture为必检项')?['texture']:[])];
  return {pass:true,severity:'minor',summary:'测试完成',checks:keys.map(key=>({key,pass:key!=='texture'||this.paintTexturePass,note:key==='texture'?'合成测试：检查原有纹理和眼唇边缘。':'synthetic'}))};
 }
 async begin(job,prompt,file,context,refs){
  job.threadId='desk-'+job.id;job.turnId='turn';job.resolvedModel='test-model';await job.onModelSelected?.('test-model');
  this.images.push({op:job.operation,prompt,source:job.sourceAsset,model:job.model,refs:refs?.length||0});
  if(this.pauseRender)await this.pauseRender;
  const m=await sharp(file).metadata(),mask=(prompt.includes('仅生成原图主体的像素级黑白保护蒙版')||prompt.includes('二值分割标签图'));
  let pixels=sharp({create:{width:m.width,height:m.height,channels:3,background:mask?'black':(this.images.length%2?'#7894b3':'#b2a9be')}});
  if(mask)pixels=pixels.composite([{input:await sharp({create:{width:Math.floor(m.width/2),height:Math.floor(m.height/2),channels:3,background:'white'}}).png().toBuffer(),gravity:'center'}]);
  const result=(await pixels.png().toBuffer()).toString('base64');setTimeout(()=>{this.emit('notification','item/completed',{threadId:job.threadId,item:{type:'imageGeneration',status:'completed',result}});this.emit('notification','turn/completed',{threadId:job.threadId,turn:{status:'completed'}});},20);
 }
}
export async function deskFixture(appOptions={}){
 const directory=await fs.mkdtemp(path.join(tmpdir(),'houtu-mode-test-')),bridge=new DeskBridge();let app,origin,csrf;const trace=operationTrace();
 async function start(){
  app=await createApp({directory,bridge,automaticUpdateChecks:false,platform:{async close(){},async search(){return {results:[]};}},agentSearch:async()=>[],agentCharacterLookup:async()=>({status:'no-match'}),agentHardware:{snapshot:async()=>({platform:'linux',arch:'x64',gpus:[],ramBytes:3e9,freeRamBytes:1e9})},
    ...appOptions,agentMask:async bytes=>{bridge.subjects++;const m=await sharp(bytes).metadata(),mask=await sharp({create:{width:m.width,height:m.height,channels:3,background:'black'}}).composite([{input:await sharp({create:{width:Math.floor(m.width/2),height:Math.floor(m.height/2),channels:3,background:'white'}}).png().toBuffer(),gravity:'center'}]).png().toBuffer();return {mask,found:true,requiresReview:false};}});
  trace.wrap(app.agents,['renderImage','analyzeCloud','preview','bytes','partial','maskEvidence'],'agent');trace.wrap(app.agents.workflows,['write','putAsset','copyAsset'],'workflow');
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;csrf=(await(await fetch(origin+'/api/health')).json()).csrf;
 }
 await start();const auth={'Content-Type':'application/json',Origin:origin,'X-Paint-CSRF':csrf};
 const raw=async(u,body)=>{const r=await fetch(origin+u,body===undefined?{}:{method:'POST',headers:{...auth,Origin:origin,'X-Paint-CSRF':csrf},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const ok=async(u,v)=>{const r=await raw(u,v);assert.ok(r.status<300,JSON.stringify(r));return r.data;};
 const source=async({width=100,height=120}={})=>{const bytes=await sharp({create:{width,height,channels:3,background:'#797b73'}}).png().toBuffer(),r=await fetch(origin+'/api/workspace/images?name=test.png',{method:'POST',headers:{...auth,Origin:origin,'X-Paint-CSRF':csrf,'Content-Type':'image/png'},body:bytes});assert.equal(r.status,201);return {...await r.json(),kind:'workflow'};};
 const wait=async id=>{const started=performance.now();let last;for(let n=0;n<400;n++){const run=await ok('/api/studio/ai-runs/'+id);last=run;if(!run.busy&&!['running','pausing'].includes(run.queue))return run;await new Promise(r=>setTimeout(r,20));}throw Error('Timed out '+JSON.stringify({operations:trace.snapshot(),polls:400,elapsedMs:Math.round(performance.now()-started),queue:last?.queue,busy:last?.busy,next:last?.next,steps:last?.agent?.steps?.filter(s=>s.status!=='done').map(s=>({id:s.id,status:s.status}))}));};
 return {bridge,ok,raw,wait,source,get origin(){return origin;},get app(){return app;},async restart(){await app.close();await start();},async close(){await app.close();await fs.rm(directory,{recursive:true,force:true});}};
}
