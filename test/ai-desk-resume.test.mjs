import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {RetouchAgents} from '../backend/retouch-agents.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';

const command=run=>({workflowId:run.workflowId,revision:run.revision,step:run.next});
async function failedReview(f){
 f.bridge.paintTexturePass=false;
 const run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{paint:true,paintStyle:'anime',paintLevel:4,referenceProvider:'none'},requestKey:randomUUID(),source:await f.source()});
 await f.ok('/api/studio/ai-runs/'+run.id+'/next',command(run));
 return f.wait(run.id);
}

test('failed semantic review exposes a reason and repeated continue causes no AI, attempt or revision changes',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const paused=await failedReview(f);
 assert.equal(paused.queue,'paused');assert.equal(paused.resumeBlock.kind,'quality-review');assert.equal(paused.resumeBlock.stepId,'check');assert.equal(paused.resumeBlock.agentId,paused.agent.id);
 assert.match(paused.resumeBlock.message,/成品检查未通过/);assert.notEqual(paused.message,'已完成正在处理的步骤并暂停；继续时复用检查点。');
 const before=await f.ok('/api/workflows/'+paused.workflowId),agentBefore=await f.ok('/api/workflows/'+paused.agent.id),images=f.bridge.images.length,reads=f.bridge.reads.length;
 for(let i=0;i<2;i++){const reply=await f.raw('/api/studio/ai-runs/'+paused.id+'/next',command(paused));assert.equal(reply.status,409);assert.match(reply.data.error,/成品检查未通过/);}
 const after=await f.ok('/api/workflows/'+paused.workflowId),agentAfter=await f.ok('/api/workflows/'+paused.agent.id);
 assert.equal(after.revision,before.revision);assert.deepEqual(after.steps.map(s=>s.attempts.length),before.steps.map(s=>s.attempts.length));assert.equal(agentAfter.revision,agentBefore.revision);assert.equal(f.bridge.images.length,images);assert.equal(f.bridge.reads.length,reads);assert.equal(f.app.studio.active,null);
});

test('explicitly accepted failed review may continue with the original results and no image replay',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const paused=await failedReview(f),images=f.bridge.images.length;
 const agent=await f.ok('/api/retouch-agents/'+paused.agent.id);await f.app.agents.accept(agent.id,{revision:agent.revision});
 const updated=await f.ok('/api/studio/ai-runs/'+paused.id);assert.equal(updated.resumeBlock,null);
 await f.ok('/api/studio/ai-runs/'+paused.id+'/next',command(updated));const done=await f.wait(paused.id);
 assert.equal(done.done,true);assert.equal(f.bridge.images.length,images);
});

test('ordinary pause resumes the same in-flight image checkpoint rather than blocking or duplicating it',async t=>{
 const f=await deskFixture();t.after(()=>f.close());let release;f.bridge.pauseRender=new Promise(r=>release=r);
 try{
  const run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{referenceProvider:'none'},requestKey:randomUUID(),source:await f.source()});
  await f.ok('/api/studio/ai-runs/'+run.id+'/next',command(run));
  for(let n=0;f.bridge.images.length===0&&n<250;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(f.bridge.images.length,1);await f.ok('/api/studio/projects/'+run.id+'/pause',{});release();f.bridge.pauseRender=null;
  const paused=await f.wait(run.id);assert.equal(paused.queue,'paused');assert.equal(paused.resumeBlock,null);
  await f.ok('/api/studio/ai-runs/'+run.id+'/next',command(paused));const done=await f.wait(run.id);assert.equal(done.done,true);assert.equal(f.bridge.images.length,2);
 }finally{release();}
});

test('failed and unknown image receipts block read-only while completed original jobs and unsubmitted work remain resumable',async()=>{
 const service=Object.create(RetouchAgents.prototype);let job=null;
 service.render={findRequest:()=>job,getJob:()=>job};
 const workflow={id:'agent',config:{},steps:[{id:'source',status:'done'},{id:'skin',status:'interrupted',message:'Original failure',output:{requestKey:'stable',childJobId:'existing',submissionState:'submitted'},attempts:[]}]};
 job={status:'error',message:'moderation_blocked'};let block=await service.resumeBlock(workflow);assert.equal(block.kind,'input-required');assert.match(block.message,/moderation_blocked/);
 job=null;block=await service.resumeBlock(workflow);assert.match(block.message,/无法确认/);
 job={status:'done'};assert.equal(await service.resumeBlock(workflow),null);
 workflow.steps[1].output.submissionState='not-submitted';job=null;assert.equal(await service.resumeBlock(workflow),null);
});

test('quality preflight preserves accepted, passed and existing minor auto-repair exceptions, and fails closed on missing attempts',async()=>{
 const service=Object.create(RetouchAgents.prototype),workflow={id:'agent',config:{},steps:[{id:'check',status:'done',attempts:[{id:'review'}],output:{pass:false,severity:'minor',repairable:true,summary:'Specific issue'}},{id:'repair',status:'pending'},{id:'recheck',status:'pending'}]};
 assert.equal((await service.qualityResumeBlock(workflow)).kind,'quality-review');
 workflow.acceptedChecks=['review'];assert.equal(await service.qualityResumeBlock(workflow),null);
 workflow.acceptedChecks=[];workflow.config.autoRepair=true;assert.equal(await service.qualityResumeBlock(workflow),null);
 workflow.config.autoRepair=false;workflow.steps[0].output.pass=true;assert.equal(await service.qualityResumeBlock(workflow),null);
 workflow.steps[0].output.pass=false;workflow.steps[0].attempts=[];workflow.acceptedChecks=[undefined];assert.equal((await service.qualityResumeBlock(workflow)).kind,'quality-review');
});
