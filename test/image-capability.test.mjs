import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {unzipSync,strFromU8} from 'fflate';
import {CodexBridge,officialImageCapability} from '../lib/codex.mjs';
import {generationFailure,generationFailureMessage,imageToolUnavailable} from '../lib/generation-failure.mjs';
import {Diagnostics,diagnosticError} from '../backend/diagnostics.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';

const reply='当前环境中没有可用的内置图片编辑或生成工具，因此无法按要求执行这次编辑或返回标签图。';
test('only the explicit native Free gate blocks; other plans remain unverified',()=>{
 for(const plan of ['free','Free',' FREE '])assert.equal(officialImageCapability({plan}).ready,false);
 for(const plan of [undefined,'unknown','plus','pro','team','business','enterprise','free_trial'])assert.deepEqual(officialImageCapability({plan}),{ready:null,checked:false});
});

test('native Free account stops before attachments or a generation turn while analysis remains usable',async()=>{
 const bridge=new CodexBridge('unused-fixture');let plan='free';const calls=[];
 bridge.start=async()=>{};bridge.selectedModel=async model=>model;
 bridge.request=async(method,params)=>{calls.push(method);if(method==='account/read')return {account:{type:'chatgpt',email:'fixture@example.invalid',planType:plan}};
  if(method==='thread/start')return {thread:{id:'fixture-read'},model:params.model};
  if(method==='turn/start'){setTimeout(()=>{bridge.emit('notification','item/completed',{threadId:'fixture-read',item:{type:'agentMessage',text:'{"summary":"read only fixture"}'}});bridge.emit('notification','turn/completed',{threadId:'fixture-read',turn:{status:'completed'}});},0);return {turn:{id:'fixture-turn'}};}
  if(method==='account/logout')return {};
 };
 await bridge.account();assert.equal(bridge.imageRuntimeStatus().reasonCode,'IMAGE_TOOL_PLAN_UNAVAILABLE');
 await assert.rejects(bridge.begin({model:'test-model'},'edit','missing-file.png'),/Free/);assert.equal(calls.includes('thread/start'),false);
 assert.equal((await bridge.critique('fixture.png',null,'read',[],{model:'test-model'})).summary,'read only fixture');
 plan='plus';await bridge.account();assert.notEqual(bridge.imageRuntimeStatus().ready,false);
 plan='free';await bridge.account();await bridge.logout();assert.notEqual(bridge.imageRuntimeStatus().ready,false);
});

test('Free HTTP requests create no image job and model catalog remains available',async t=>{
 const f=await deskFixture();t.after(()=>f.close());f.bridge.account=async()=>({email:'free@example.invalid',plan:'free'});
 const state=await f.ok('/api/state');assert.equal(state.imageRuntime.ready,false);assert.match(state.imageRuntime.message,/Free/);
 assert.equal((await f.ok('/api/models')).signedIn,true);
 const jobsDirectory=path.join(path.dirname(f.app.studio.directory),'jobs'),before=await fs.readdir(jobsDirectory);
 const rejected=await f.raw('/api/jobs',{source:await f.source(),operation:'face',model:'test-model'});
 assert.equal(rejected.status,409);assert.match(rejected.data.error,/Free/);assert.equal(f.bridge.images.length,0);
 assert.equal((await f.ok('/api/state')).activeJob,null);
 assert.deepEqual(await fs.readdir(jobsDirectory),before);
 const entries=(await f.app.diagnostics.read({hours:0})).entries;assert.ok(entries.some(e=>e.error?.code==='IMAGE_TOOL_PLAN_UNAVAILABLE'));
 f.bridge.account=async()=>({email:'free@example.invalid',plan:'plus'});assert.notEqual((await f.ok('/api/state')).imageRuntime?.ready,false);
});

test('text-only tool-unavailable replies persist a specific nonretryable failure and never compose text as an image',async t=>{
 const f=await deskFixture();t.after(()=>f.close());let submissions=0;
 f.bridge.begin=async job=>{submissions++;job.threadId='no-tool-'+job.id;job.turnId='turn';setTimeout(()=>{f.bridge.emit('notification','item/completed',{threadId:job.threadId,item:{type:'agentMessage',text:reply}});f.bridge.emit('notification','turn/completed',{threadId:job.threadId,turn:{status:'completed'}});},0);};
 const job=await f.ok('/api/jobs',{source:await f.source(),operation:'face',model:'test-model'});
 let result;for(let i=0;i<200;i++){result=await f.ok('/api/jobs/'+job.id);if(result.status==='error')break;await new Promise(r=>setTimeout(r,15));}
 assert.equal(result.status,'error');assert.equal(result.generationFailure.code,'image_tool_unavailable');assert.equal(result.generationFailure.retryable,false);assert.equal(submissions,1);
 const w=await f.ok('/api/workflows/'+job.workflowId),generate=w.steps.find(s=>s.id==='generate');assert.equal(generate.attempts.length,1);assert.equal(generate.output.rawAsset,undefined);assert.equal(w.steps.find(s=>s.id==='compose').status,'pending');
 assert.equal(diagnosticError(result.message).category,'capability');
 await f.restart();const restored=await f.ok('/api/jobs/'+job.id);assert.equal(restored.generationFailure.code,'image_tool_unavailable');assert.equal(submissions,1);
});

test('exports retain a safe capability reason without exporting replies, account names or secrets',async t=>{
 const root=await fs.mkdtemp(path.join(tmpdir(),'capability-log-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const d=await new Diagnostics(root).load();t.after(()=>d.close());
 const secret='private@example.invalid Bearer sk-SECRET F:\\private\\source.png';
 await d.record({event:'job.state',level:'error',error:reply+secret});const entry=(await d.read({hours:0})).entries[0];assert.equal(entry.error.category,'capability');assert.equal(entry.error.code,'IMAGE_TOOL_UNAVAILABLE');
 const exported=await d.export({hours:0}),zip=unzipSync(await fs.readFile((await d.asset(exported.id)).file)),all=Object.values(zip).map(strFromU8).join('');
 assert.match(all,/IMAGE_TOOL_UNAVAILABLE/);for(const s of ['private@example','sk-SECRET','source.png',reply])assert.equal(all.includes(s),false);
 assert.equal(diagnosticError({code:'IMAGE_TOOL_PLAN_UNAVAILABLE'}).category,'capability');
 assert.equal(diagnosticError('network error sending request').category,'network');assert.equal(diagnosticError('invalid image file').category,'image');
});

test('unavailable-tool recognition does not turn ordinary generation failures into capability failures',()=>{
 for(const value of [reply,'image_gen tool is not available','No image generation tool is available'])assert.equal(imageToolUnavailable(value),true);
 for(const value of ['Image generation failed: network error','moderation_blocked','invalid_image_file','No image returned','imagegen completed successfully'])assert.equal(imageToolUnavailable(value),false);
 const failure=generationFailure({failure:{type:'toolUnavailable',code:'image_tool_unavailable'}});assert.equal(failure.retryable,false);assert.match(generationFailureMessage(failure),/不会自动重试/);
});
