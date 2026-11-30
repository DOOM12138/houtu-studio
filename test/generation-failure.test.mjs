
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {generationFailure,generationFailureMessage,recordGenerationFailure} from '../lib/generation-failure.mjs';
const rejected={status:'failed',failure:{type:'other',code:'moderation_blocked',message:'Rejected. request ID 00000000-0000-4000-8000-000000000001',moderation_details:{moderation_stage:'output',categories:['sexual']}}};

test('content rejection retains reported details and offers no blind retry',()=>{
 const f=generationFailure(rejected);assert.equal(f.blocked,true);assert.equal(f.retryable,false);assert.equal(f.stage,'output');assert.deepEqual(f.categories,['sexual']);assert.equal(f.requestId,'00000000-0000-4000-8000-000000000001');assert.match(generationFailureMessage(f),/内容检查/);assert.doesNotMatch(generationFailureMessage(f),/稍后重试/);
 const unknown=generationFailure({status:'failed',failure:{type:'other'}});assert.equal(unknown.blocked,false);assert.deepEqual(unknown.categories,[]);assert.equal(unknown.message,null);
});
test('failure receipt is persisted without losing the generate attempt inputs',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'houtu-failure-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const node={id:'generate',token:'token',output:{sentInputs:[{assetId:'input'}]},attempts:[{id:'attempt'}]},job={id:'job',runId:'run',workflowId:'workflow',workflowToken:'token',directory:dir};
 await recordGenerationFailure({mutate:async(_id,fn)=>fn({steps:[node]})},job,rejected);
 assert.equal(job.generationFailure.blocked,true);assert.equal(node.output.sentInputs[0].assetId,'input');assert.equal(node.attempts[0].output.generationFailure.blocked,true);assert.equal(JSON.parse(await fs.readFile(path.join(dir,'generation-failure-run.json'))).failure.code,'moderation_blocked');
});
test('full auto pauses on service rejection and preserves receipts across restart without resubmission',async t=>{
 const {deskFixture}=await import('./helpers/desk-fixture.mjs');const f=await deskFixture();t.after(()=>f.close());
 const analyze=f.bridge.analyzeImages.bind(f.bridge);f.bridge.analyzeImages=async(...args)=>{const out=await analyze(...args);if(out.photoReview){const legs=out.photoReview.find(i=>i.key==='legs');Object.assign(legs,{visible:true,decision:'edit',evidence:'Synthetic visible leg contour',bodyPreference:{applicable:true,confidence:.97,reasonCode:'visible-contour',reason:'Synthetic visible leg contour'},suggestion:'Conservative contour correction',selection:{x:.2,y:.4,width:.5,height:.5}});}return out;};
 const begin=f.bridge.begin.bind(f.bridge);f.bridge.begin=async(job,...args)=>{if(job.operation!=='body-shape')return begin(job,...args);job.threadId='reject-'+job.id;job.turnId='turn';job.resolvedModel='test-model';f.bridge.images.push({op:job.operation});setTimeout(()=>{f.bridge.emit('notification','item/completed',{threadId:job.threadId,item:{type:'imageGeneration',...rejected}});f.bridge.emit('notification','turn/completed',{threadId:job.threadId,turn:{status:'completed'}});},20);};
 let run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{referenceProvider:'none'},source:await f.source({width:640,height:960}),requestKey:randomUUID(),model:'test-model'});
 const advance=()=>f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,revision:run.revision,step:run.next});
 await advance();run=await f.wait(run.id);assert.equal(run.done,false);const shape=run.agent.steps.find(s=>s.id==='shape');assert.equal(shape.status,'interrupted');assert.match(shape.message,/内容检查/);
 const agent=await f.ok('/api/retouch-agents/'+run.agent.id),receipt=agent.steps.find(s=>s.id==='shape').output;assert.ok(receipt.childJobId);assert.equal(receipt.generationFailure.blocked,true);
 let job=await f.ok('/api/jobs/'+receipt.childJobId);assert.equal(job.generationFailure.stage,'output');
 const count=f.bridge.images.length;await f.restart();job=await f.ok('/api/jobs/'+job.id);assert.equal(job.generationFailure.requestId,'00000000-0000-4000-8000-000000000001');
 run=await f.ok('/api/studio/ai-runs/'+run.id);assert.equal(run.resumeBlock.kind,'input-required');assert.match(run.resumeBlock.message,/内容检查/);
 const before=await f.ok('/api/workflows/'+run.workflowId),blocked=await f.raw('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,revision:run.revision,step:run.next});
 assert.equal(blocked.status,409);assert.match(blocked.data.error,/原图片请求未成功/);assert.equal(f.bridge.images.length,count);
 const after=await f.ok('/api/workflows/'+run.workflowId);assert.equal(after.revision,before.revision);assert.deepEqual(after.steps.map(s=>s.attempts.length),before.steps.map(s=>s.attempts.length));
 assert.deepEqual((await f.ok('/api/jobs/'+receipt.childJobId)).generationFailure,job.generationFailure);
});
