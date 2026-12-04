import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {deskFixture} from './helpers/desk-fixture.mjs';
import {diagnosticError,safeLogEntry} from '../backend/diagnostics.mjs';
import {providerErrorGuidance} from '../lib/provider-errors.mjs';

test('provider quota codes distinguish allocation, free-only, billing and access denial without echoing upstream text',()=>{
 for(const providerCode of ['insufficient_quota','Throttling.AllocationQuota','AllocationQuota.FreeTierOnly','PrepaidBillOverdue','PostpaidBillOverdue']){
  assert.equal(diagnosticError({code:'RELAY_HTTP_ERROR',status:403,providerCode}).category,'quota');
  assert.equal(safeLogEntry({data:{providerCode}}).data.providerCode,providerCode);
  assert.doesNotMatch(providerErrorGuidance(403,providerCode),/Key 权限/);
 }
 assert.match(providerErrorGuidance(403,'AllocationQuota.FreeTierOnly'),/用完即停/);
 assert.match(providerErrorGuidance(403,'insufficient_quota'),/充值不等于提高模型配额/);
 assert.equal(diagnosticError({code:'RELAY_HTTP_ERROR',status:403,providerCode:'AccessDenied'}).category,'auth');
 assert.equal(safeLogEntry({data:{providerCode:'private-unknown-text'}}).data.providerCode,undefined);
});

test('quota failure propagates from image job through Agent and pipeline while preserving assets and blocking repeat submission',async t=>{
 const f=await deskFixture();t.after(()=>f.close());let calls=0;
 f.bridge.begin=async()=>{calls++;throw Object.assign(Error('HTTP 403 insufficient_quota'),{code:'RELAY_HTTP_ERROR',status:403,providerCode:'insufficient_quota',requestPhase:'image-generation'});};
 const source=await f.source(),run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{referenceProvider:'none'},source,model:'test-model',requestKey:randomUUID()});
 await f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,revision:run.revision,step:run.next});
 const paused=await f.wait(run.id),agent=await f.app.agents.get(paused.agent.id),subject=agent.steps.find(n=>n.id==='subject');
 assert.equal(calls,1);assert.equal(subject.status,'interrupted');assert.equal(subject.safeFailure?.category,'quota',JSON.stringify(subject));assert.equal(subject.attempts.at(-1).safeFailure.category,'quota');
 const parent=await f.ok('/api/workflows/'+agent.parentPipelineId),stage=parent.steps.find(n=>n.id===agent.parentStepId);
 assert.equal(stage.safeFailure.category,'quota');assert.equal(stage.attempts.at(-1).safeFailure.category,'quota');assert.doesNotMatch(stage.message,/格式异常/);
 const sourceAsset=agent.steps[0].output.imageAsset,assetBefore=await(await fetch(f.origin+'/api/workflows/'+agent.id+'/assets/'+sourceAsset)).arrayBuffer();assert.ok(assetBefore.byteLength);
 await f.restart();const restored=await f.app.agents.get(agent.id);assert.equal(restored.steps.find(n=>n.id==='subject').safeFailure.category,'quota');
 const blocked=await f.app.agents.resumeBlock(agent.id);assert.equal(blocked.kind,'input-required');assert.equal(calls,1);
 const assetAfter=await(await fetch(f.origin+'/api/workflows/'+agent.id+'/assets/'+sourceAsset)).arrayBuffer();assert.deepEqual(Buffer.from(assetAfter),Buffer.from(assetBefore));
});
