import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {agentOptions,AGENT_PROMPT_REVISION,AGENT_LOCAL_PAINT_REVISION,AGENT_SCULPT_LOCAL_PAINT_REVISION,AGENT_PREVIOUS_LOCAL_PAINT_REVISION,AGENT_LEGACY_LOCAL_PAINT_REVISION} from '../public/retouch-agent-options.js';
import {compileAgentPrompt,checkPrompt,validateAgentCheck,planPrompt} from '../backend/agent-planning.mjs';
import {detailReviewBox,paintDetailInputs,recomposedPersonCheckpoint} from '../backend/agent-paint-detail.mjs';
import {executeAgentStep} from '../backend/agent-execution.mjs';
import {deskRecipe} from '../backend/ai-desk-runs.mjs';

const selection={x:.25,y:.2,width:.5,height:.5},action={id:'person',skip:false,prompt:'白虎娘，明确加强眼神与面部体积，保留微纹理。',parameters:{selection}};
const config=()=>agentOptions({tasks:['portrait','paint'],style:'cos',paintLevel:8,promptRevision:AGENT_LOCAL_PAINT_REVISION});

test('Lesir r15 aligns planning, rendering and QA while r14 retains its old surface contract',()=>{const fresh=config(),prior=agentOptions({...fresh,promptRevision:AGENT_SCULPT_LOCAL_PAINT_REVISION}),inspection={summary:'visible face',subjectPresent:true,observations:[],queries:[],waistBox:null},plan=planPrompt(fresh,inspection,[]),prompt=compileAgentPrompt(fresh,action,[]),qa=checkPrompt(fresh,{actions:[action]}),oldPrompt=compileAgentPrompt(prior,action,[]),oldQa=checkPrompt(prior,{actions:[action]});assert.match(plan,/允许在原有形体上重组局部明暗/);assert.match(prompt,/先组织大中型发束/);assert.doesNotMatch(plan,/面部只处理局部杂反光|只在[^。]*细小明暗转折做局部整理/);assert.match(qa,/不要求原片每处粉底颗粒的位置或密度一致/);assert.doesNotMatch(qa,/纹理失败时先恢复细节/);assert.match(oldPrompt,/精致完成度与自然纹理同时成立/);assert.doesNotMatch(oldPrompt,/先完成清楚可辨的形体重塑/);assert.match(oldQa,/纹理失败时先恢复细节/);assert.doesNotMatch(oldQa,/乐色校准的独立完成度检查/);assert.equal(prior.paintLevel,8);});

test('local COS 8 removes mild-edit contradictions and numbers references after full context',()=>{
 const prompt=compileAgentPrompt(config(),action,[{guideRole:'appearance'}]);
 assert.match(prompt,/8\/10 强厚涂/);assert.match(prompt,/图2是同一人物的完整上下文/);assert.match(prompt,/图3仅用于借鉴材质层次/);
 assert.doesNotMatch(prompt,/只收可辨的晕染毛边|只整理鼻旁|全身远景按原片|仅修整明显瑕疵/);
 assert.match(prompt,/不能把每一处粉底颗粒都强制补回/);assert.match(prompt,/也不能整片磨平/);assert.match(prompt,/亮面集中、灰面完整、软影连续/);
 const previous=compileAgentPrompt(agentOptions({...config(),promptRevision:AGENT_PREVIOUS_LOCAL_PAINT_REVISION}),action,[]);assert.match(previous,/眼下、鼻翼旁、上颊/);assert.doesNotMatch(previous,/不能把每一处粉底颗粒都强制补回/);assert.equal(agentOptions({...config(),promptRevision:AGENT_PREVIOUS_LOCAL_PAINT_REVISION}).paintLevel,8);
 const qa=checkPrompt(config(),{actions:[action]});assert.match(qa,/塑造仍平淡，scope须false/);assert.match(qa,/texture不要求逐粒复制/);
 assert.match(prompt,/不强制加黑眼窝/);const legacy=compileAgentPrompt(agentOptions({...config(),promptRevision:AGENT_LEGACY_LOCAL_PAINT_REVISION}),action,[]);assert.match(legacy,/①沿原眼型和原妆色加深眼睑/);assert.equal(agentOptions({...config(),promptRevision:AGENT_LEGACY_LOCAL_PAINT_REVISION}).paintLevel,8);
 const old=compileAgentPrompt(agentOptions({...config(),promptRevision:AGENT_PROMPT_REVISION}),action,[]);
 assert.match(old,/只收可辨的晕染毛边/);assert.equal(agentOptions({...config(),promptRevision:AGENT_PROMPT_REVISION}).paintLevel,8);
});

test('new auto face COS 8 opts in explicitly while full body and historical recipes retain their version',()=>{
 const input={mode:'auto',model:'model',auto:{paint:true,paintLevel:8,paintStyle:'cos'}};
 assert.equal(deskRecipe(input).stages[0].options.promptRevision,AGENT_LOCAL_PAINT_REVISION);
 assert.equal(deskRecipe({...input,auto:{...input.auto,paintScope:'full-body'}}).stages[0].options.promptRevision,AGENT_PROMPT_REVISION);
 assert.equal(deskRecipe({...input,auto:{...input.auto,paintLevel:4}}).stages[0].options.promptRevision,AGENT_PROMPT_REVISION);
});

test('same-coordinate detail crops preserve native pixels and reject changed geometry',async()=>{
 const raw=Buffer.alloc(100*120*3);for(let i=0;i<raw.length;i++)raw[i]=i%239;
 const before=await sharp(raw,{raw:{width:100,height:120,channels:3}}).png().toBuffer(),changed=Buffer.from(raw);changed[(36*100+40)*3]=255;
 const after=await sharp(changed,{raw:{width:100,height:120,channels:3}}).png().toBuffer(),assets=[];
 const service={workflows:{putAsset:async(id,b)=>{assets.push(b);return {id:String(assets.length)};}}};
 const ids=await paintDetailInputs(service,'w',before,after,selection);assert.equal(new Set(ids).size,2);
 const box=detailReviewBox(selection,100,120);assert.deepEqual(box,{left:25,top:24,width:50,height:60});
 for(const [i,b]of [before,after].entries())assert.deepEqual(await sharp(assets[Number(ids[i])-1]).raw().toBuffer(),await sharp(b).extract(box).raw().toBuffer());
 await assert.rejects(paintDetailInputs(service,'w',before,await sharp(after).resize(80,120).png().toBuffer(),selection),/尺寸不同/);
 assert.throws(()=>detailReviewBox({...selection,x:.8},100,120),/范围无效/);
});

test('face review uses four ordered images and keeps texture failure blocking delivery',async()=>{
 const before=await sharp({create:{width:100,height:120,channels:3,background:'#987654'}}).png().toBuffer(),after=await sharp(before).modulate({brightness:1.03}).png().toBuffer(),assets=new Map([['original',before],['edited',after]]);let next=0,seen;
 const keys=['scope','identity','lighting','seams','color','texture'],reply={pass:false,severity:'minor',summary:'眼下实际肌理被擦掉',checks:keys.map(key=>({key,pass:key!=='texture',note:key==='texture'?'眼下实际肌理被擦掉':'保留'})),repairable:true,repairStage:'person',repairPrompt:'恢复眼下细纹'};
 const service={bytes:async(id,key)=>assets.get(key),workflows:{putAsset:async(id,b)=>{const key='crop'+(++next);assets.set(key,b);return {id:key};}},preview:async(id,b)=>b===before?'whole-before':'whole-after',analyzeChecked:async(w,n,t,r,inputs,prompt,validate)=>{seen={inputs,prompt};return {checked:validate(reply),receipt:{provider:'chatgpt',sentInputs:inputs}};}};
 const w={id:'w',config:config(),overrides:{person:{prompt:'仍偏淡，鼻颊和发束再加强'}},steps:[{id:'source',output:{imageAsset:'original',previewAsset:'preview',provider:'chatgpt'}},{id:'plan',output:{plan:{actions:[action]}}}]};
 const result=await executeAgentStep(service,w,{id:'check'},'token',{},'edited');
 assert.equal(seen.inputs.length,4);assert.deepEqual(seen.inputs.slice(0,2),['whole-before','whole-after']);const crop=detailReviewBox(selection,100,120);for(const [i,source]of [before,after].entries())assert.deepEqual(await sharp(assets.get(seen.inputs[2+i])).raw().toBuffer(),await sharp(source).extract(crop).raw().toBuffer());assert.match(seen.prompt,/图3原图面部同坐标细节、图4修后/);assert.match(seen.prompt,/不要求修改选区外的腰间长发/);
 assert.equal(result.pass,false);assert.equal(result.repairable,false);assert.equal(result.checks.find(c=>c.key==='texture').pass,false);
 assert.match(seen.prompt,/仍偏淡，鼻颊和发束再加强/);assert.match(seen.prompt,/scope不得只因自然或保纹理而通过/);
 assert.equal(validateAgentCheck({...reply,pass:true},config()).pass,false);
});

test('a skipped face never invents additional review images or requires editing it',()=>{
 const prompt=checkPrompt(config(),{actions:[{id:'person',skip:true,parameters:{}}]});
 assert.match(prompt,/不存在图3或图4/);assert.match(prompt,/明确跳过项不以未变化判失败/);
});

test('compose-only continuation accepts the matching raw checkpoint and rejects regenerated or unrelated results',()=>{
 const old={id:'agent',config:config(),steps:[{id:'person',status:'done',output:{childJobId:'job',requestKey:'request',inputAsset:'source'}}]},job={id:'job',status:'done',requestKey:'request',workflowId:'child',sourceWorkflowId:'agent',sourceAsset:'source',targetMaskOverride:true,compositionTargetMaskAsset:'mask',rawAsset:'raw'},child={id:'child',steps:[{id:'generate',status:'done',attempts:[{}],output:{rawAsset:'raw'}},{id:'compose',status:'done',attempts:[{id:'first'},{id:'new'}],output:{imageAsset:'composed'}}]},requested={jobId:'job',rawAsset:'raw',attemptId:'new'};
 const snapshot=structuredClone(old),result=recomposedPersonCheckpoint(old,job,child,requested,'subject-color');assert.equal(result.imageAsset,'composed');assert.equal(result.aiRegenerated,false);assert.deepEqual(old,snapshot);
 for(const change of [{id:'other'},{sourceAsset:'other'},{sourceWorkflowId:'other'},{rawAsset:'other'},{status:'generating'},{targetMaskOverride:false}])assert.throws(()=>recomposedPersonCheckpoint(old,{...job,...change},child,requested,'subject-color'));
 assert.throws(()=>recomposedPersonCheckpoint(old,job,child,{...requested,attemptId:'old'},'subject-color'));
 const regenerated=structuredClone(child);regenerated.steps[0].attempts.push({});assert.throws(()=>recomposedPersonCheckpoint(old,job,regenerated,requested,'subject-color'));
 assert.throws(()=>recomposedPersonCheckpoint(old,job,child,requested,'check'));
});
