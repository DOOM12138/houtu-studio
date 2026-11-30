// Synthetic pixels and an isolated bridge exercise local composition only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {taskOptions} from '../public/prompt-contract.js';
import {applyTargetRetention} from '../backend/target-vision.mjs';
import {applyProtectionMask} from '../lib/images.mjs';
import {createApp} from '../server.mjs';

const width=160,height=160,rect={x:.2,y:.2,width:.6,height:.6};
const pixels=Buffer.alloc(width*height*4);
for(let y=0;y<height;y++)for(let x=0;x<width;x++){
 const i=(y*width+x)*4;pixels[i]=80+x%30;pixels[i+1]=90+y%30;pixels[i+2]=110;pixels[i+3]=(x+y)%3===0?0:(x+y)%3===1?128:255;
}
const source=await sharp(pixels,{raw:{width,height,channels:4}}).png().toBuffer();
const generated=await sharp({create:{width,height,channels:4,background:{r:190,g:140,b:70,alpha:.8}}}).png().toBuffer();
const maskPixels=Buffer.alloc(width*height);
for(let y=32;y<128;y++)maskPixels.fill(255,y*width+32,y*width+128);
const mask=await sharp(maskPixels,{raw:{width,height,channels:1}}).png().toBuffer();
const data=bytes=>'data:image/png;base64,'+bytes.toString('base64');
const raw=bytes=>sharp(bytes).ensureAlpha().raw().toBuffer();

test('target retention accepts exact endpoints and keeps every legacy mask weight unchanged',async()=>{
 for(const retention of [0,50,95,96,99,100])assert.equal(taskOptions({sourceRetention:retention}).sourceRetention,retention);
 for(const retention of [-1,101,1.5,'100']){
  assert.throws(()=>taskOptions({sourceRetention:retention}));
  await assert.rejects(applyTargetRetention(mask,retention));
 }
 for(let retention=0;retention<=100;retention++){
  const actual=await sharp(await applyTargetRetention(mask,retention)).greyscale().raw().toBuffer();
  assert.deepEqual(actual,Buffer.from(Uint8Array.from(maskPixels,n=>Math.round(n*(1-retention/100)))));
 }
 const original=await raw(source),edited=await raw(generated);
 for(const retention of [0,50,100]){
  const result=await raw(await applyProtectionMask(generated,source,await applyTargetRetention(mask,retention),{matchBoundary:false,featherPx:1}));
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(x<32||x>=128||y<32||y>=128){const i=(y*width+x)*4;assert.deepEqual(result.subarray(i,i+4),original.subarray(i,i+4));}
  const i=(80*width+80)*4;
  if(retention===100)assert.deepEqual(result,original);
  if(retention===0)assert.deepEqual(result.subarray(i,i+4),edited.subarray(i,i+4));
  if(retention===50){
   const opacity=128/255,aiWeight=edited[i+3]/255*opacity,sourceWeight=original[i+3]/255*(1-opacity),alpha=aiWeight+sourceWeight;
   const expected=[0,1,2].map(c=>Math.round((edited[i+c]*aiWeight+original[i+c]*sourceWeight)/alpha));expected.push(Math.round(alpha*255));
   assert.deepEqual([...result.subarray(i,i+4)],expected);
  }
 }
});

class Bridge extends EventEmitter{
 calls=0;signedIn=true;
 async account(){return this.signedIn?{email:'face-retention@example.invalid',plan:'test'}:null;}
 async stop(){}
 async begin(job){this.calls++;job.threadId='face-retention';job.turnId='turn';setTimeout(()=>{
  this.emit('notification','item/completed',{threadId:job.threadId,item:{type:'imageGeneration',status:'completed',result:generated.toString('base64')}});
  this.emit('notification','turn/completed',{threadId:job.threadId,turn:{status:'completed'}});
 },20);}
}

test('face compose-only retention reuses one raw asset and preserves original RGBA at 100 without login or another generation',async t=>{
 const directory=await mkdtemp(path.resolve('tmp/face-retention-')),bridge=new Bridge(),app=await createApp({directory,bridge,automaticUpdateChecks:false,platform:{async close(){}}});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+app.server.address().port,{csrf}=await(await fetch(origin+'/api/health')).json();
 const get=async route=>(await fetch(origin+route)).json();
 const post=async(route,input)=>{const response=await fetch(origin+route,{method:'POST',headers:{Origin:origin,'X-Paint-CSRF':csrf,'Content-Type':'application/json'},body:JSON.stringify(input)});return {status:response.status,value:await response.json()};};
 const done=async id=>{for(let n=0;n<200;n++){const job=await get('/api/jobs/'+id);if(job.status==='done'&&!(await get('/api/health')).busy)return job;if(job.status==='error')throw Error(job.message);await new Promise(resolve=>setTimeout(resolve,20));}throw Error('Synthetic face job timed out');};
 const submitted=await post('/api/jobs',{image:data(source),operation:'face',style:'cos',selection:rect,areas:['face'],preserve:true,targetMask:data(mask),task:{autoTarget:false,sourceRetention:0}});
 assert.equal(submitted.status,202);let job=await done(submitted.value.id);
 const workflow=await get('/api/workflows/'+job.workflowId),initialRaw=job.rawAsset,initialMask=workflow.steps[0].output.targetMaskAsset;
 const original=await raw(Buffer.from(await(await fetch(origin+job.sourceUrl)).arrayBuffer()));
 bridge.signedIn=false;
 for(const retention of [50,95,100,0]){
  const before=await get('/api/workflows/'+job.workflowId);
  const response=await post('/api/workflows/'+job.workflowId+'/retry',{step:'compose',revision:before.revision,targetSettings:{autoTarget:false,sourceRetention:retention}});
  assert.equal(response.status,202,JSON.stringify(response.value));job=await done(job.id);
  const result=await raw(Buffer.from(await(await fetch(origin+job.outputUrl)).arrayBuffer()));
  if(retention===100)assert.deepEqual(result,original);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(x<32||x>=128||y<32||y>=128){const i=(y*width+x)*4;assert.deepEqual(result.subarray(i,i+4),original.subarray(i,i+4));}
  assert.equal(job.rawAsset,initialRaw);assert.equal(job.task.sourceRetention,retention);assert.equal(bridge.calls,1);
 }
 const after=await get('/api/workflows/'+job.workflowId);
 assert.equal(after.steps.find(s=>s.id==='generate').attempts.length,1);
 assert.equal(after.steps.find(s=>s.id==='compose').attempts.length,5);
 assert.equal(after.steps[0].output.options.task.sourceRetention,0);
 assert.equal(after.steps[0].output.targetMaskAsset,initialMask);
});
