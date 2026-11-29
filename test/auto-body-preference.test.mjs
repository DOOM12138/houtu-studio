import test from 'node:test';import assert from 'node:assert/strict';import sharp from 'sharp';import {randomUUID} from 'node:crypto';
import {agentOptions,AUTO_REVIEW_VERSION,AUTO_BODY_REFINEMENT_VERSION,agentActions} from '../public/retouch-agent-options.js';
import {PHOTO_REVIEW_KEYS,validatePhotoReview,bindPhotoPlan,photoReviewInstructions,photoRenderPrompt} from '../backend/auto-photo-review.mjs';
import {deskRecipe} from '../backend/ai-desk-runs.mjs';import {deskFixture} from './helpers/desk-fixture.mjs';
import {bodyCheckDetails,bodyCheckInstructions} from '../backend/auto-body-preference.mjs';
const config=(extra={})=>agentOptions({autoReviewVersion:AUTO_REVIEW_VERSION,bodyRefinement:AUTO_BODY_REFINEMENT_VERSION,tasks:['shape','belly','outfit'],maxImageSteps:4,...extra});
const reviews=()=>PHOTO_REVIEW_KEYS.map(key=>({key,visible:['legs','belly'].includes(key),decision:'keep',evidence:'Synthetic visible evidence for '+key,suggestion:'',selection:['legs','belly'].includes(key)?{x:.3,y:key==='legs'?.5:.3,width:.3,height:.2}:null,...(key==='belly'?{correctionType:'contour'}:{}),...(['legs','belly'].includes(key)?{bodyPreference:{applicable:true,confidence:.96,reasonCode:'visible-contour',reason:'Visible, safe synthetic contour'}}:{})}));
const plan=c=>({actions:agentActions(c).map(id=>({id,skip:true,prompt:'Old generic keep instruction',parameters:{}}))});

test('full auto defaults to explicit natural body preference and respects opt-out or disabled comprehensive review',()=>{
 const input={mode:'auto',model:'test-model',auto:{}};assert.equal(deskRecipe(input).stages[0].options.bodyRefinement,AUTO_BODY_REFINEMENT_VERSION);
 for(const auto of [{bodyRefinement:false},{comprehensive:false}])assert.equal(deskRecipe({...input,auto}).stages[0].options.bodyRefinement,undefined);
 assert.ok(!deskRecipe({...input,auto:{bodyRefinement:false}}).stages[0].options.tasks.some(t=>['shape','belly'].includes(t)));
 assert.throws(()=>config({autoReviewVersion:undefined}));assert.throws(()=>config({bodyRefinement:'unknown'}));
});
test('a feasible natural preference cannot be silently skipped by a generic keep decision or old plan prompt',()=>{
 const c=config(),items=reviews(),normalized=validatePhotoReview(items,c);for(const key of ['legs','belly']){const i=normalized.find(i=>i.key===key);assert.equal(i.decision,'edit');assert.equal(i.observedDecision,'keep');assert.equal(i.decisionOrigin,'body-refinement-preference');}
 assert.deepEqual(validatePhotoReview(normalized,c),normalized);const bound=bindPhotoPlan(plan(c),{photoReview:items},c);
 for(const id of ['shape','belly']){const a=bound.actions.find(a=>a.id===id);assert.equal(a.skip,false);assert.equal(a.preferenceApplied,true);assert.ok(a.parameters.selection);assert.ok(!a.prompt.includes('Old generic keep instruction'));if(id==='shape')assert.match(photoRenderPrompt(c,a),/2026-11-29-r3/);}
 assert.equal(bound.actions.find(a=>a.id==='outfit').skip,true);assert.match(photoReviewInstructions(c),/不能仅因“比例自然/);
 const old=config({bodyRefinement:undefined}),legacy=bindPhotoPlan(plan(old),{photoReview:items},old);assert.equal(legacy.actions.find(a=>a.id==='shape').skip,true);assert.match(photoRenderPrompt(old,{id:'shape',prompt:'old'}),/2026-11-29-r2/);
});
test('invisible, uncertain or unsafe contours stay unchanged and carry a concrete reason',()=>{
 for(const [reasonCode,visible,confidence] of [['not-visible',false,.99],['pose-risk',true,.95],['uncertain',true,.4]]){const items=reviews(),legs=items.find(i=>i.key==='legs');Object.assign(legs,{visible,selection:null,bodyPreference:{applicable:false,confidence,reasonCode,reason:'Synthetic specific reason'}});const result=bindPhotoPlan(plan(config()),{photoReview:items},config());assert.equal(result.actions.find(a=>a.id==='shape').skip,true);assert.equal(result.photoReview.find(i=>i.key==='legs').bodyPreference.reasonCode,reasonCode);}
 const missing=reviews();delete missing.find(i=>i.key==='legs').bodyPreference;assert.throws(()=>validatePhotoReview(missing,config()),/逐项说明/);
 const noBox=reviews();noBox.find(i=>i.key==='legs').selection=null;assert.throws(()=>validatePhotoReview(noBox,config()),/可靠局部范围/);
 const low=reviews();low.find(i=>i.key==='legs').bodyPreference.confidence=.5;assert.equal(validatePhotoReview(low,config()).find(i=>i.key==='legs').decision,'uncertain');
});
test('fabric-only evidence still routes to clothing instead of being mislabeled as abdomen slimming',()=>{
 const items=reviews(),belly=items.find(i=>i.key==='belly');Object.assign(belly,{decision:'edit',correctionType:'fabric',suggestion:'Soften only the visible cloth crease'});
 const result=bindPhotoPlan(plan(config()),{photoReview:items},config());assert.equal(result.actions.find(a=>a.id==='belly').skip,true);assert.equal(result.actions.find(a=>a.id==='outfit').skip,false);assert.equal(result.photoReview.find(i=>i.key==='belly').bodyPreference.applicable,false);
});
test('explicit user exclusions remain stronger than the default natural-body preference',()=>{
 const items=reviews(),legs=items.find(i=>i.key==='legs');legs.bodyPreference={applicable:false,confidence:.98,reasonCode:'user-excluded',reason:'The supplied goal explicitly keeps the legs unchanged'};
 const c=config({goal:'Keep legs unchanged; only refine the visible waist'}),result=bindPhotoPlan(plan(c),{photoReview:items},c);assert.equal(result.actions.find(a=>a.id==='shape').skip,true);assert.equal(result.actions.find(a=>a.id==='belly').skip,false);assert.throws(()=>validatePhotoReview(items,config()),/排除理由/);
});
test('body review sends separate matching leg and waist crops with correct image numbers and visible-change criteria',async()=>{
 const bytes=await sharp({create:{width:100,height:140,channels:3,background:'#567890'}}).png().toBuffer(),assets=[];const service={workflows:{putAsset:async(id,image)=>{assets.push(image);return {id:'crop'+assets.length};}}};const c=config(),p=bindPhotoPlan(plan(c),{photoReview:reviews()},c),result=await bodyCheckDetails(service,'test',bytes,bytes,c,p,5);
 assert.equal(result.inputs.length,4);assert.match(result.legends[0],/图5原图四肢\/腿部局部，图6修后/);assert.match(result.legends[1],/图7原图腰侧/);assert.match(bodyCheckInstructions(c,p),/完全看不出改变时须如实不通过/);assert.match(bodyCheckInstructions(c,p),/衣褶明暗减弱不能当作腰腹/);for(const image of assets){const m=await sharp(image).metadata();assert.equal(m.width,30);assert.equal(m.height,28);}
 assert.deepEqual(await bodyCheckDetails(service,'test',bytes,bytes,config({bodyRefinement:undefined}),p,3),{inputs:[],legends:[]});
});
test('full automatic mode really invokes leg and abdomen tools while preserving the unedited face',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const analyze=f.bridge.analyzeImages.bind(f.bridge);
 f.bridge.analyzeImages=async(...args)=>{const v=await analyze(...args);if(v.photoReview){for(const i of v.photoReview){i.decision='keep';i.suggestion='';i.selection=null;}for(const [key,selection]of [['legs',{x:.3,y:.5,width:.35,height:.4}],['belly',{x:.35,y:.3,width:.25,height:.18}]])Object.assign(v.photoReview.find(i=>i.key===key),{visible:true,selection,...(key==='belly'?{correctionType:'contour'}:{}),bodyPreference:{applicable:true,confidence:.97,reasonCode:'visible-contour',reason:'Synthetic visible contour safe to refine'}});}return v;};
 const source=await f.source({width:640,height:960}),run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{referenceProvider:'none'},source,model:'test-model',requestKey:randomUUID()});await f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,revision:run.revision,step:run.next});
 const done=await f.wait(run.id);assert.equal(done.done,true,done.message);assert.deepEqual(f.bridge.images.map(i=>i.op),['custom','body-shape','smooth-belly']);const a=await f.ok('/api/retouch-agents/'+done.agent.id);for(const id of ['shape','belly'])assert.ok(a.steps.find(s=>s.id===id).output.childJobId);assert.equal(a.steps.find(s=>s.id==='person').output.skipped,true);
 const original=await f.app.agents.bytes(a.id,a.steps[0].output.imageAsset),final=await f.app.agents.bytes(a.id,a.steps.find(s=>s.id==='deliver').imageAsset),face={left:250,top:30,width:120,height:110};assert.deepEqual(await sharp(final).extract(face).ensureAlpha().raw().toBuffer(),await sharp(original).extract(face).ensureAlpha().raw().toBuffer());
});
