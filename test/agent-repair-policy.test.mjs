import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {agentOptions,agentSteps,agentBudget,AUTO_REVIEW_VERSION,AGENT_LOCAL_REPAIR_POLICY,AGENT_LOCAL_PAINT_REVISION} from '../public/retouch-agent-options.js';
import {repairDecision,repairProposal} from '../backend/agent-repair-policy.mjs';
import {executeAgentStep} from '../backend/agent-execution.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';

const scope={x:.2,y:.15,width:.6,height:.6},region={x:.4,y:.35,width:.1,height:.1},keys=['scope','identity','lighting','seams','color','texture'];
const proposal=()=>({kind:'restore-source',stage:'person',confidence:.97,evidence:'Synthetic lip border differs at the marked source coordinates',regions:[region]});
const check=()=>({pass:false,severity:'minor',checks:keys.map(key=>({key,pass:key!=='identity',note:'Synthetic observation'})),repairProposal:proposal()});
const config=()=>agentOptions({autoReviewVersion:AUTO_REVIEW_VERSION,tasks:['portrait','paint','subject-color'],style:'cos',paintLevel:8,promptRevision:AGENT_LOCAL_PAINT_REVISION,localRepairPolicy:AGENT_LOCAL_REPAIR_POLICY});
const workflow=()=>({id:'test',config:config(),steps:[{id:'source',output:{imageAsset:'source',provider:'chatgpt'}},{id:'plan',output:{plan:{actions:[{id:'person',skip:false,parameters:{selection:scope}},{id:'subject-color',skip:false,parameters:{settings:{exposure:.15}}}]}}},{id:'subject',output:{maskAsset:'mask'}},{id:'person',status:'done',output:{inputAsset:'source',imageAsset:'painted'}},{id:'subject-color',status:'done',output:{}},{id:'check',status:'done',attempts:[{id:'original-review'}],output:check()},{id:'repair'},{id:'recheck'}]});

test('new local repair adds one review cycle without reserving another image; legacy graphs stay unchanged',()=>{
 const c=config(),old=agentOptions({...c,localRepairPolicy:undefined});assert.ok(agentSteps(c).some(s=>s.id==='repair'));assert.ok(!agentSteps(old).some(s=>s.id==='repair'));assert.equal(agentBudget(c).imageSteps,agentBudget(old).imageSteps);
 assert.throws(()=>agentOptions({...c,localRepairPolicy:'unknown'}));assert.throws(()=>agentOptions({...c,quality:false}));
 assert.throws(()=>agentOptions({...c,autoRepair:true}));
});

test('repair decision preserves passing checks and rejects broad, uncertain or out-of-scope restoration',()=>{
 const w=workflow(),q=check(),d=repairDecision(w,q);assert.equal(d.kind,'restore-source');assert.equal(d.extraImageGenerations,0);assert.deepEqual(d.preservedChecks,['scope','lighting','seams','color','texture']);assert.deepEqual(d.replaySteps,['subject-color']);
 assert.equal(repairDecision(w,{...q,pass:true}).kind,'none');assert.equal(repairDecision(w,{...q,severity:'major'}).kind,'pause');
 for(const change of [{confidence:.89},{regions:[{...region,x:0}]},{regions:[scope]},{regions:[{x:.3,y:.2,width:.3,height:.2},{x:.3,y:.4,width:.3,height:.2}]}])assert.equal(repairDecision(w,{...q,repairProposal:{...proposal(),...change}}).kind,'pause');
 for(const key of ['scope','texture','lighting'])assert.equal(repairDecision(w,{...q,checks:q.checks.map(c=>c.key===key?{...c,pass:false}:c)}).kind,'pause');
 const fx=workflow();fx.steps.splice(5,0,{id:'effects',status:'done',output:{}});assert.equal(repairDecision(fx,q).kind,'pause');
 for(const bad of [null,{...proposal(),regions:[{...region,x:NaN}]},{...proposal(),evidence:''},{...proposal(),stage:'large'}])assert.equal(repairProposal(bad),null);
});

test('local source restoration preserves every outside pixel, replays the original grade once, and never renders',async()=>{
 const w=workflow(),raw=Buffer.alloc(240*320*3);for(let i=0;i<raw.length;i++)raw[i]=60+i%90;
 const source=await sharp(raw,{raw:{width:240,height:320,channels:3}}).png().toBuffer(),painted=await sharp(source).modulate({brightness:1.2}).png().toBuffer(),mask=await sharp({create:{width:240,height:320,channels:3,background:'white'}}).png().toBuffer(),assets=new Map([['source',source],['painted',painted],['mask',mask]]);let serial=0;
 const service={bytes:async(id,key)=>assets.get(key),workflows:{putAsset:async(id,bytes)=>{const key='saved'+(++serial);assets.set(key,bytes);return {id:key};}},renderImage:()=>{throw Error('Local repair must not render');}};
 const grade=w.steps.find(n=>n.id==='subject-color'),before=await executeAgentStep(service,w,grade,null,{},'painted');grade.output=before;
 const snapshot=structuredClone(w.steps.find(n=>n.id==='person').output),result=await executeAgentStep(service,w,{id:'repair'},null,{},before.imageAsset);assert.equal(result.aiRegenerated,false);assert.equal(result.replayedLocalSteps.length,1);assert.equal(result.sourceCheckAttempt,'original-review');assert.deepEqual(w.steps.find(n=>n.id==='person').output,snapshot);
 const a=await sharp(assets.get(before.imageAsset)).ensureAlpha().raw().toBuffer(),b=await sharp(assets.get(result.imageAsset)).ensureAlpha().raw().toBuffer();let changed=0;
 for(let y=0;y<320;y++)for(let x=0;x<240;x++){const i=(y*240+x)*4;if(x<96||x>=120||y<112||y>=144)assert.deepEqual(b.subarray(i,i+4),a.subarray(i,i+4));else if(!b.subarray(i,i+4).equals(a.subarray(i,i+4)))changed++;}assert.ok(changed>0);
 const restored=await sharp(assets.get(result.restorationResultAsset)).ensureAlpha().raw().toBuffer(),original=await sharp(source).ensureAlpha().raw().toBuffer(),center=(128*240+108)*4;assert.deepEqual(restored.subarray(center,center+4),original.subarray(center,center+4));assert.equal(w.steps.find(s=>s.id==='check').output.pass,false);
});

for(const recheckPass of [true,false])test('auto local repair '+(recheckPass?'delivers only after fresh review':'pauses after one failed recheck without looping'),async t=>{
 const f=await deskFixture();t.after(()=>f.close());const analyze=f.bridge.analyzeImages.bind(f.bridge);let reviews=0;
 f.bridge.analyzeImages=async(...args)=>{const value=await analyze(...args);if(args[1].includes('局部修复决策：')&&value.checks){reviews++;return {...value,pass:reviews>1&&recheckPass,checks:value.checks.map(c=>({...c,pass:c.key!=='identity'||reviews>1&&recheckPass})),localRepair:proposal()};}return value;};
 const source=await f.source({width:320,height:480}),run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{paint:true,paintLevel:8,paintStyle:'cos',referenceProvider:'none'},source,model:'test-model',requestKey:randomUUID()});await f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,revision:run.revision,step:run.next});
 const done=await f.wait(run.id),a=await f.ok('/api/retouch-agents/'+done.agent.id);assert.equal(done.done,recheckPass);assert.equal(reviews,2);assert.deepEqual(f.bridge.images.map(i=>i.op),['custom','cos-paint']);assert.equal(a.steps.find(s=>s.id==='repair').attempts,1);assert.equal(a.steps.find(s=>s.id==='repair').output.aiRegenerated,false);assert.equal(a.steps.find(s=>s.id==='check').output.pass,false);assert.equal(a.steps.find(s=>s.id==='recheck').output.pass,recheckPass);assert.equal(a.userAcceptance,null);
});
