import test from 'node:test';
import assert from 'node:assert/strict';
import {FACE_RETOUCH_LEVEL_VERSION,FACE_RETOUCH_IDS,levelInstructions} from '../public/face-retouch-levels.js';

test('natural face degree contract contains exactly the five opted-in legacy functions',()=>{
 assert.equal(FACE_RETOUCH_LEVEL_VERSION,'face-retouch-levels-2026-11-30-v1');
 assert.deepEqual(FACE_RETOUCH_IDS,['face','eyes','makeup','skin','hair']);
 assert.ok(Object.isFrozen(FACE_RETOUCH_IDS));
});

test('each natural face function has ten distinct semantic goals beyond the numeric label',()=>{
 for(const id of FACE_RETOUCH_IDS){
  const prompts=Array.from({length:10},(_,i)=>levelInstructions(id,i+1));
  assert.equal(new Set(prompts).size,10,id);
  assert.equal(new Set(prompts.map(p=>p.replace(/本项程度 \d+\/10/g,'本项程度 LEVEL'))).size,10,id+' semantic goals');
  prompts.forEach((prompt,i)=>assert.ok(prompt.includes('本项程度 '+(i+1)+'/10'),id));
 }
});

test('all degrees retain native feature geometry, material detail, authored light and task boundaries',()=>{
 for(const id of FACE_RETOUCH_IDS)for(let n=1;n<=10;n++){
  const prompt=levelInstructions(id,n);
  assert.match(prompt,/保留眼型、眼距、视线、瞳色、眼线设计、唇峰、唇缘、嘴角/);
  assert.match(prompt,/脸型骨相和自然不对称/);
  assert.match(prompt,/睫毛尖、虹膜边缘、唇面细纹、疏密不一的妆理、小痣和细发丝/);
  assert.match(prompt,/沿用原白平衡、曝光基调、主光方向和脸颈关系/);
  assert.match(prompt,/禁止整体柔焦、过度磨皮、假毛孔、方向性刷纹/);
  assert.match(prompt,/只修输入中确实可见的问题/);
  assert.match(prompt,/未选择的部位、衣领和背景保持/);
 }
});

test('strong natural degrees never repurpose opacity, effort, portrait sublevels or painterly controls',()=>{
 for(const id of FACE_RETOUCH_IDS){
  const prompt=levelInstructions(id,10);
  assert.match(prompt,/不是透明度、原图混合比例或模型权重，也不启用厚涂/);
  assert.match(prompt,/轻柔\/适中\/细致的精修力度及人物细化0–3等级仍是独立设置/);
  assert.doesNotMatch(prompt,/厚涂程度10\/10|全脸提白以增加强度|强行改造/);
 }
 assert.match(levelInstructions('face',10),/不额外改妆、改脸型/);
 assert.match(levelInstructions('eyes',10),/不新画睫毛、放大眼睛或改变眼神/);
 assert.match(levelInstructions('makeup',10),/不换妆色、不加浓妆/);
 assert.match(levelInstructions('skin',10),/不能把全脸刷白、去纹理或填平阴影作为强度增加/);
 assert.match(levelInstructions('hair',10),/不新增发量、不重画发型/);
});

test('unknown functions and invalid degrees cannot silently become a supported face level',()=>{
 for(const id of ['portrait-polish','base-repair','cos-paint','',null,undefined])assert.throws(()=>levelInstructions(id,5),/不支持/);
 for(const n of [0,11,-1,1.5,'5',null,undefined,NaN,Infinity])assert.throws(()=>levelInstructions('face',n),/1–10/);
});
