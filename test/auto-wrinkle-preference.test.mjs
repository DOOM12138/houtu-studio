import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {agentOptions,agentActions,AUTO_REVIEW_VERSION,AUTO_BODY_REFINEMENT_VERSION,AUTO_WRINKLE_REFINEMENT_VERSION} from '../public/retouch-agent-options.js';
import {deskRecipe} from '../backend/ai-desk-runs.mjs';
import {PHOTO_REVIEW_KEYS,bindPhotoPlan,photoPlanInstructions,photoRenderPrompt} from '../backend/auto-photo-review.mjs';
import {bodyCheckDetails,bodyCheckInstructions} from '../backend/auto-body-preference.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';
import {randomUUID} from 'node:crypto';
const config=extra=>agentOptions({autoReviewVersion:AUTO_REVIEW_VERSION,bodyRefinement:AUTO_BODY_REFINEMENT_VERSION,wrinkleRefinement:AUTO_WRINKLE_REFINEMENT_VERSION,tasks:['shape','belly','outfit'],...extra});
const reviews=()=>PHOTO_REVIEW_KEYS.map(key=>({key,visible:key==='outfit',decision:'keep',evidence:'Synthetic evidence '+key,suggestion:'',selection:key==='outfit'?{x:.3,y:.4,width:.2,height:.2}:null,...(key==='belly'?{correctionType:'none'}:{}),...(['legs','belly','outfit'].includes(key)?{bodyPreference:{applicable:key==='outfit',confidence:.97,reasonCode:key==='outfit'?'visible-fabric':'not-visible',reason:'Synthetic concrete evidence'}}:{})}));
const plan=c=>({actions:agentActions(c).map(id=>({id,skip:true,prompt:'old keep prompt',parameters:{}}))});
test('new full auto enables three preferences; opt-out, legacy and unchecked tasks remain explicit',()=>{
 const opts=deskRecipe({mode:'auto',auto:{}}).stages[0].options;
 assert.equal(opts.wrinkleRefinement,AUTO_WRINKLE_REFINEMENT_VERSION);for(const key of ['shape','belly','outfit'])assert.ok(opts.tasks.includes(key));
 for(const auto of [{bodyRefinement:false},{comprehensive:false}])assert.equal(deskRecipe({mode:'auto',auto}).stages[0].options.wrinkleRefinement,undefined);
 assert.equal(config({wrinkleRefinement:undefined}).wrinkleRefinement,undefined);
 assert.throws(()=>config({wrinkleRefinement:'unknown'}));assert.throws(()=>config({tasks:['shape','belly']}));
});
test('safe visible creases cannot be skipped by generic keep and use independent clothing instructions',()=>{
 const c=config(),bound=bindPhotoPlan(plan(c),{photoReview:reviews()},c),outfit=bound.actions.find(a=>a.id==='outfit');
 assert.equal(outfit.skip,false);assert.equal(outfit.preferenceApplied,true);assert.ok(outfit.parameters.selection);assert.ok(!outfit.prompt.includes('old keep prompt'));assert.match(outfit.prompt,/织物肌理/);
 assert.match(photoPlanInstructions({photoReview:bound.photoReview},c),/2026-11-29-r4/);assert.match(photoRenderPrompt(c,outfit),/2026-11-29-r4/);
 assert.match(bodyCheckInstructions(c,bound),/去褶皱须独立对照/);
 assert.equal(bindPhotoPlan(plan(config({wrinkleRefinement:undefined})),{photoReview:reviews()},config({wrinkleRefinement:undefined})).actions.find(a=>a.id==='outfit').skip,true);
});
test('structural folds, low confidence, missing selection and exclusions cannot force fabric edits',()=>{
 for(const reasonCode of ['no-removable-creases','pose-risk','user-excluded']){const c=config({goal:'Keep fabric unchanged'}),items=reviews();items.find(i=>i.key==='outfit').bodyPreference={applicable:false,confidence:.97,reasonCode,reason:'Concrete synthetic reason'};assert.equal(bindPhotoPlan(plan(c),{photoReview:items},c).actions.find(a=>a.id==='outfit').skip,true);}
 const items=reviews();items.find(i=>i.key==='outfit').bodyPreference.confidence=.4;assert.equal(bindPhotoPlan(plan(config()),{photoReview:items},config()).actions.find(a=>a.id==='outfit').skip,true);
 const missing=reviews();missing.find(i=>i.key==='outfit').selection=null;assert.throws(()=>bindPhotoPlan(plan(config()),{photoReview:missing},config()),/可靠局部范围/);
});
test('quality review includes original and final same-coordinate fabric crops',async()=>{
 const c=config(),items=reviews();items.find(i=>i.key==='outfit').selection={x:.25,y:.5,width:.25,height:.25};const p=bindPhotoPlan(plan(c),{photoReview:items},c),bytes=await sharp({create:{width:100,height:100,channels:3,background:'#345678'}}).png().toBuffer();
 const assets=[],service={workflows:{putAsset:async(id,image)=>{assets.push(image);return {id:'crop'+assets.length};}}};
 const result=await bodyCheckDetails(service,'test',bytes,bytes,c,p,3);assert.equal(result.inputs.length,2);assert.match(result.legends[0],/图3原图衣料杂褶局部，图4修后/);for(const image of assets){const m=await sharp(image).metadata();assert.equal(m.width,25);assert.equal(m.height,25);}
});
test('default wrinkle preference invokes the clothing tool despite an old generic keep decision',async t=>{
 const f=await deskFixture();t.after(()=>f.close());const analyze=f.bridge.analyzeImages.bind(f.bridge);
 f.bridge.analyzeImages=async(...args)=>{const v=await analyze(...args);if(v.photoReview){for(const i of v.photoReview){i.decision='keep';i.suggestion='';i.selection=null;}Object.assign(v.photoReview.find(i=>i.key==='outfit'),{visible:true,selection:{x:.35,y:.4,width:.2,height:.2},bodyPreference:{applicable:true,confidence:.97,reasonCode:'visible-fabric',reason:'Synthetic removable fine creases'}});}return v;};
 const source=await f.source({width:640,height:960}),run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{referenceProvider:'none'},source,model:'test-model',requestKey:randomUUID()});await f.ok('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,revision:run.revision,step:run.next});
 const done=await f.wait(run.id);assert.equal(done.done,true,done.message);const agent=await f.ok('/api/retouch-agents/'+done.agent.id);assert.ok(agent.steps.find(s=>s.id==='outfit').output.childJobId);assert.equal(f.bridge.images.length,2);assert.match(f.bridge.images[1].prompt,/杂褶/);
});
