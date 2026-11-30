import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
import {deskRecipe,AiDeskRuns} from '../backend/ai-desk-runs.mjs';
import {PRESETS} from '../public/catalog.js';
import {moveOperation,listOperation,stageOptions} from '../public/desk-controls.js';
import {deskFixture} from './helpers/desk-fixture.mjs';

test('a staged manual branch reopened in auto mode uses the verified current child without rewriting history or accepting a mismatched owner',async()=>{const recipe=deskRecipe({mode:'auto',auto:{paint:true,paintStyle:'cos',paintLevel:8}});recipe.stages[0].options.mode='manual';const project={id:'p',aiDesk:{mode:'auto'},photos:[{id:'photo',workflowId:'parent'}]},parent={id:'parent',kind:'pipeline',projectId:'p',recipe,agentChildren:{stage1:{childWorkflowId:'child'}}},child={id:'child',kind:'retouch-agent',projectId:'p',photoId:'photo',parentPipelineId:'parent',config:{mode:'auto'}},service=new AiDeskRuns({studio:{get:async()=>project},workflows:{get:async id=>id==='parent'?parent:child},agents:{}});assert.equal((await service.record('p')).workflow.id,'parent');assert.equal(recipe.stages[0].options.mode,'manual');child.photoId='other';await assert.rejects(service.record('p'),/模式与保存的步骤配置不一致/);child.photoId='photo';child.config.mode='manual';await assert.rejects(service.record('p'),/模式与保存的步骤配置不一致/);});

test('all existing operations remain selectable and the queue preserves order without modifying its input',()=>{
 const ids=PRESETS.map(t=>t.id),recipe=deskRecipe({mode:'semi',operations:ids});
 assert.equal(ids.length,75);assert.deepEqual(recipe.stages.slice(0,-1).map(s=>s.options.operation),ids);
 assert.deepEqual(moveOperation(['skin','face'],'face',-1),['face','skin']);
 assert.deepEqual(listOperation(['skin','face'],'skin',false),['face']);
 assert.throws(()=>deskRecipe({mode:'semi',operations:[]}));assert.throws(()=>deskRecipe({mode:'semi',operations:['custom','custom']}));
 const selected=deskRecipe({mode:'auto',auto:{paint:true,paintStyle:'anime',paintLevel:4}});
 assert.equal(selected.stages[0].options.style,'anime');
 assert.equal(selected.stages[0].options.paintLevel,4);
 assert.throws(()=>deskRecipe({mode:'auto',auto:{paint:true,paintStyle:'photo'}}));
 const auto=deskRecipe({mode:'auto',auto:{paint:false,effects:false}});assert.deepEqual(auto.stages[0].options.tasks,['portrait','outfit','skin','shape','belly','clean','subject-color','background-color','color']);assert.ok(auto.stages[0].options.autoReviewVersion);assert.deepEqual(deskRecipe({mode:'auto',auto:{comprehensive:false}}).stages[0].options.tasks,['portrait','color']);
 assert.ok(deskRecipe({mode:'auto',auto:{paint:true,effects:true}}).stages[0].options.tasks.includes('paint'));assert.ok(deskRecipe({mode:'auto',auto:{paint:true,effects:true}}).stages[0].options.tasks.includes('effects'));
});

test('a confirmed tool runs once, pauses, survives restart, chains exact inputs and locally finishes without another AI call',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const source=await f.source(),key=randomUUID(),intent={mode:'semi',operations:['soft-glow','clear-background'],requestKey:key,source};
 const [v,same]=await Promise.all([f.ok('/api/studio/ai-runs',intent),f.ok('/api/studio/ai-runs',intent)]);
 assert.equal(v.id,same.id);assert.equal(f.bridge.images.length,0);
 assert.equal((await f.raw('/api/studio/ai-runs',{...intent,operations:['blemish']})).status,409);
 const u='/api/studio/ai-runs/'+v.id;assert.equal((await f.raw('/api/studio/projects/'+v.id+'/run',{mode:'auto'})).status,409);
 const first={workflowId:v.workflowId,revision:v.revision,step:v.next,options:{operation:'soft-glow',task:{autoTarget:false}}};
 const results=await Promise.all([f.raw(u+'/next',first),f.raw(u+'/next',first)]);assert.ok(results.some(r=>r.status===202));assert.ok(results.some(r=>r.status===409));
 let result=await f.wait(v.id);assert.equal(result.queue,'paused');assert.equal(result.next,'stage2');assert.equal(f.bridge.images.length,1);assert.ok(result.result.attemptId);
 assert.equal((await f.raw(u+'/next',first)).status,409);assert.equal(f.bridge.images.length,1);
 const ref1=result.result;await f.restart();result=await f.ok(u);assert.equal(result.result.attemptId,ref1.attemptId);assert.equal(result.next,'stage2');
 const second={workflowId:v.workflowId,step:result.next,revision:result.revision,options:{operation:'clear-background',scene:{protectSubject:true},task:{autoTarget:false}}};
 await f.ok(u+'/next',second);result=await f.wait(v.id);assert.equal(result.done,true,result.message);assert.equal(result.queue,'done');assert.equal(result.result.stepId,'deliver');
 assert.equal(f.bridge.subjects,1);assert.equal(f.bridge.images.length,2);assert.equal(f.bridge.images[1].source,ref1.assetId);
 const flow=await f.ok('/api/workflows/'+v.workflowId);assert.deepEqual(flow.deskReviews.stage2.inputOrigin,ref1);assert.equal(flow.steps[0].output.imageAsset,source.assetId);
 const child=await f.ok('/api/workflows/'+result.steps[1].child);assert.equal(child.sourceOrigin.stepId,ref1.stepId);assert.equal(child.sourceOrigin.attemptId,ref1.attemptId);
 assert.equal((await f.raw(u+'/next',second)).status,409);assert.equal(f.bridge.images.length,2);
});

test('full auto runs scene analysis, selected edits and delivery on the server without frontend polling',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const source=await f.source(),v=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{},requestKey:randomUUID(),source,model:'test-model'});assert.equal(f.bridge.images.length,0);assert.equal(f.bridge.reads.length,0);
 await f.ok('/api/studio/ai-runs/'+v.id+'/next',{workflowId:v.workflowId,step:v.next,revision:v.revision});
 await new Promise(r=>setTimeout(r,220));const done=await f.wait(v.id);assert.ok(done.done,done.message);
 assert.deepEqual(done.agent.steps.map(s=>s.id),['source','inspect','references','plan','subject','clean','shape','belly','outfit','skin','person','subject-color','background-color','color','check','repair','recheck','deliver']);
 assert.equal(f.bridge.images.length,2);assert.equal(done.result.stepId,'deliver');
});

test('missing per-step references and custom prompts fail before generating; correction keeps same step',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const v=await f.ok('/api/studio/ai-runs',{mode:'semi',operations:['outfit-transfer','custom'],source:await f.source(),requestKey:randomUUID()});
 const u='/api/studio/ai-runs/'+v.id,cmd={workflowId:v.workflowId,step:v.next,revision:v.revision,options:stageOptions('outfit-transfer')};
 assert.ok((await f.raw(u+'/next',cmd)).status>=400);assert.equal(f.bridge.images.length,0);
 const img=await sharp({create:{width:40,height:50,channels:3,background:'blue'}}).png().toBuffer();
 await f.ok(u+'/next',{...cmd,options:{...cmd.options,task:{autoTarget:false}},references:[{title:'图片1',role:'outfit',image:'data:image/png;base64,'+img.toString('base64')}]});const result=await f.wait(v.id);assert.equal(result.next,'stage2');assert.equal(f.bridge.images.length,1);assert.equal(f.bridge.images[0].refs,1);
});

test('a missing reference can be explicitly skipped without a paid request and a later custom step still requires its own text',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const v=await f.ok('/api/studio/ai-runs',{mode:'semi',operations:['outfit-transfer','custom'],source:await f.source(),requestKey:randomUUID()});
 const u='/api/studio/ai-runs/'+v.id,step=run=>({workflowId:run.workflowId,step:run.next,revision:run.revision});
 await f.ok(u+'/next',{...step(v),decision:'skip'});let n=await f.wait(v.id);assert.equal(n.steps[0].skipped,true);assert.equal(n.result.assetId,v.source.assetId);assert.equal(n.next,'stage2');assert.equal(f.bridge.images.length,0);
 assert.equal((await f.raw(u+'/next',{...step(n),options:{operation:'custom',prompt:''}})).status,400);
 n=await f.ok(u);await f.ok(u+'/next',{...step(n),options:{operation:'custom',prompt:'只整理衣服上的灰点，保留衣料。'}});n=await f.wait(v.id);assert.ok(n.done);assert.equal(f.bridge.images.length,1);assert.match(f.bridge.images[0].prompt,/灰点/);
});

test('stopping a busy semi task interrupts only its owned outstanding turn and never submits the second operation',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const v=await f.ok('/api/studio/ai-runs',{mode:'semi',operations:['lighting','soft-glow'],source:await f.source(),requestKey:randomUUID()}),u='/api/studio/ai-runs/'+v.id;
 let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 f.bridge.begin=async job=>{f.bridge.images.push(job.id);job.threadId='owned-'+job.id;job.turnId='turn';entered();await gate;};
 f.bridge.cancel=async job=>{f.bridge.emit('notification','turn/completed',{threadId:job.threadId,turn:{id:'turn',status:'interrupted'}});release();};
 try{
  await f.ok(u+'/next',{step:v.next,workflowId:v.workflowId,revision:v.revision,options:{operation:'lighting'}});await started;
  assert.equal((await f.raw('/api/studio/ai-runs',{mode:'semi',operations:['face'],source:v.origin,requestKey:randomUUID()})).status,409);
  await f.ok(u+'/cancel',{workflowId:v.workflowId});const result=await f.wait(v.id);assert.ok(!result.done);assert.equal(result.steps[1].status,'pending');assert.equal(f.bridge.images.length,1);
 }finally{release();}
});

test('an imported half-automatic project uses its own archived source; inconsistent mode metadata cannot silently run',async t=>{
 const f=await deskFixture(),fresh=await deskFixture();t.after(()=>f.close());t.after(()=>fresh.close());const source=await f.source(),run=await f.ok('/api/studio/ai-runs',{mode:'semi',operations:['lighting','soft-glow'],source,requestKey:randomUUID()});
 const part=await f.ok('/api/studio/projects/'+run.id+'/backup',{}),archive=await f.ok(part.downloadUrl);
 const copy=await fresh.ok('/api/studio/restore',archive),view=await fresh.ok('/api/studio/ai-runs/'+copy.id);
 assert.equal(view.source.workflowId,view.origin.workflowId);assert.notEqual(view.origin.workflowId,source.workflowId);assert.equal(view.recordedOrigin.workflowId,source.workflowId);
 const local=await fetch(fresh.origin+'/api/workflows/'+view.origin.workflowId+'/assets/'+view.origin.assetId);assert.equal(local.status,200);assert.equal(fresh.bridge.images.length,0);
 archive.payload.project.aiDesk.mode='auto';archive.sha256=createHash('sha256').update(JSON.stringify(archive.payload)).digest('hex');assert.ok((await fresh.raw('/api/studio/restore',archive)).status>=400);
});

test('canvas drafts survive backend restart and reject stale writes and invalid history before modifying the file',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const original=await f.source(),origin={...original,stepId:'source'},id=randomUUID(),u='/api/studio/canvas-drafts/'+id;
 const payload={revision:0,name:'稳定画布',origin,nodes:[{parent:null,label:'原图',action:null},{parent:0,label:'亮度',action:{type:'tone',target:'global',values:{exposure:.15}}}],cursor:1,redo:{0:1},pins:{},viewport:{zoom:1.5,panX:.1,panY:0}};
 assert.equal((await f.ok(u,payload)).revision,1);assert.equal((await f.raw(u,payload)).status,409);
 const invalid=structuredClone(payload);invalid.nodes[1].parent=1;invalid.revision=1;assert.ok((await f.raw(u,invalid)).status>=400);
 await f.restart();const saved=await f.ok(u);assert.equal(saved.cursor,1);assert.equal(saved.nodes[1].action.values.exposure,.15);assert.equal(saved.revision,1);assert.equal(saved.viewport.zoom,1.5);
 const index=await f.ok('/api/studio/canvas-drafts');assert.equal(index.photos.length,1);assert.equal(index.photos[0].metadataOnly,true);assert.equal(index.photos[0].nodes,undefined);
});

test('auto desk forwards an explicit search source and alias to the scene recipe',()=>{
 const auto=deskRecipe({mode:'auto',auto:{character:' 影宝 ',work:'原神'}}).stages[0].options;
 assert.equal(auto.referenceProvider,'xiaohongshu');
 assert.equal(auto.allowPublicFallback,false);
 assert.equal(auto.sceneGuide.character,'影宝');
 assert.equal(auto.sceneGuide.work,'原神');
 assert.equal(deskRecipe({mode:'auto',auto:{referenceProvider:'douyin'}}).stages[0].options.referenceProvider,'douyin');
 assert.equal(deskRecipe({mode:'auto',auto:{referenceProvider:'commons'}}).stages[0].options.referenceProvider,'commons');
 assert.equal(deskRecipe({mode:'auto',auto:{referenceProvider:'none'}}).stages[0].options.autoSearch,false);
 assert.throws(()=>deskRecipe({mode:'auto',auto:{referenceProvider:'other'}}),/来源/);
 assert.throws(()=>deskRecipe({mode:'auto',auto:{character:'https://example.test'}}),/角色/);
});

test('full auto 4/10 retains the person result and pauses when texture review fails',async t=>{
 const f=await deskFixture();t.after(()=>f.close());f.bridge.paintTexturePass=false;
 const run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{paint:true,paintStyle:'anime',paintLevel:4,referenceProvider:'none'},requestKey:randomUUID(),source:await f.source()});
 await f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,step:run.next,revision:run.revision});
 const paused=await f.wait(run.id);
 assert.equal(paused.queue,'paused');assert.equal(paused.done,false);assert.equal(f.bridge.images.length,2);
 const agent=await f.ok('/api/retouch-agents/'+paused.agent.id);
 const review=agent.steps.find(s=>s.id==='check');
 assert.equal(review.output.pass,false);assert.equal(review.output.checks.find(item=>item.key==='texture').pass,false);
 assert.ok(agent.steps.find(s=>s.id==='person').imageAsset);
 assert.equal(agent.steps.find(s=>s.id==='deliver').status,'pending');
});

test('full-body paint keeps the authored light and skips a second global grade',async t=>{
 const f=await deskFixture();t.after(()=>f.close());
 const run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{paint:true,paintStyle:'anime',paintLevel:8,paintScope:'full-body',referenceProvider:'none'},requestKey:randomUUID(),source:await f.source()});
 const pipeline=await f.ok('/api/workflows/'+run.workflowId);
 assert.equal(pipeline.recipe.stages[0].options.paintScope,'full-body');
 await f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,step:run.next,revision:run.revision});
 const done=await f.wait(run.id);
 assert.ok(done.done,done.message);
 assert.match(f.bridge.images[1].prompt,/全身厚涂按图1完整画幅.*腿部和鞋靴/);
 assert.match(f.bridge.images[1].prompt,/侧光一半亮一半暗时保留阴影位置/);
 const agent=await f.ok('/api/retouch-agents/'+done.agent.id);
 const person=agent.steps.find(s=>s.id==='person'),color=agent.steps.find(s=>s.id==='color');
 assert.equal(color.output.skipped,true);
 assert.equal(color.imageAsset,person.imageAsset);
});

test('scene desk selects an explicit source-curve profile for dark and bright looks',()=>{
 for(const tone of ['dark','bright']){
  const agent=deskRecipe({mode:'auto',auto:{tone,referenceProvider:'none'}}).stages[0].options;
  assert.equal(agent.tone,tone);
  assert.equal(agent.toneMethod,'source-curve-v1');
 }
 assert.equal(deskRecipe({mode:'auto'}).stages[0].options.toneMethod,undefined);
 assert.throws(()=>deskRecipe({mode:'auto',auto:{tone:'invalid'}}),/暗调或亮调/);
});

test('auto desk follows the active branch after generation and restart, and rejects stale confirmations',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{referenceProvider:'none'},source:await f.source({width:640,height:960}),requestKey:randomUUID(),model:'test-model'});
 await f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,step:run.next,revision:run.revision});const initial=await f.wait(run.id);assert.equal(initial.done,true,initial.message);
 const old=await f.ok('/api/retouch-agents/'+initial.agent.id),branch=await f.ok('/api/retouch-agents/'+old.id+'/branch',{revision:old.revision,step:'person',mode:'auto',requestKey:randomUUID()});
 const stale=await f.raw('/api/studio/ai-runs/'+run.id+'/next',{workflowId:initial.workflowId,step:'stage1',revision:initial.revision});assert.equal(stale.status,409);
 const done=await f.wait(run.id);assert.equal(done.done,true,done.message);assert.equal(done.workflowId,branch.parentWorkflowId);assert.equal(done.agent.id,branch.childWorkflowId);assert.equal(done.agent.current,true);assert.equal(done.current,true);assert.ok(done.result);assert.equal(done.recordedOrigin.assetId,initial.recordedOrigin.assetId);
 const images=f.bridge.images.length;await f.restart();const reopened=await f.ok('/api/studio/ai-runs/'+run.id);assert.equal(reopened.done,true);assert.equal(reopened.workflowId,branch.parentWorkflowId);assert.equal(reopened.result.assetId,done.result.assetId);assert.equal(f.bridge.images.length,images);
});
