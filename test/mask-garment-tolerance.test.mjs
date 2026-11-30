import test from 'node:test';
import assert from 'node:assert/strict';
import {MASK_CHECK_VERSION,maskCheckPrompt,validateCloudMask} from '../backend/agent-cloud.mjs';

const garment={aligned:true,complete:false,backgroundExcluded:true,edgesAcceptable:false,confidence:.85,coreComplete:true,majorEdgeDefects:false,minorDetailGapsOnly:true,minorGapTypes:['hair-tip','tiny-garment-edge'],summary:'Main subject, face, hands and garment are retained; only fine neck hair and isolated tiny cloth slivers between fingers are missing.'};

test('verified mixed hair and tiny garment edge gaps pass at exactly .85 without rewriting strict findings',()=>{
 const raw=structuredClone(garment),review=validateCloudMask(raw);
 assert.equal(review.pass,true);
 assert.equal(review.toleranceApplied,true);
 assert.equal(review.confidence,.85);
 assert.equal(review.complete,false);
 assert.equal(review.edgesAcceptable,false);
 assert.equal(review.summary,raw.summary);
 assert.deepEqual(review.minorGapTypes,raw.minorGapTypes);
 assert.deepEqual(raw,garment);
 assert.equal(review.version,'agent-mask-check-v3-tiny-garment-edges');
 assert.equal(review.version,MASK_CHECK_VERSION);
});

test('tiny garment tolerance preserves confidence, major defect and explicit evidence gates',()=>{
 for(const change of [
  {confidence:.8499},{aligned:false},{backgroundExcluded:false},
  {coreComplete:false},{coreComplete:undefined},{coreComplete:null},
  {majorEdgeDefects:true},{majorEdgeDefects:undefined},{majorEdgeDefects:null},
  {minorDetailGapsOnly:false},{minorDetailGapsOnly:undefined},
  {minorGapTypes:[]},{minorGapTypes:undefined},
  {minorGapTypes:['hair-tip','tiny-garment-edge','other']},
  {minorGapTypes:['tiny-garment-edge','missing-hand']},
  {minorGapTypes:['tiny-garment-edge','missing-main-garment']},
 ]){
  const review=validateCloudMask({...garment,...change});
  assert.equal(review.pass,false,JSON.stringify(change));
  assert.equal(review.toleranceApplied,false,JSON.stringify(change));
 }
});

test('old hair plus other failure remains failed despite reassuring prose',()=>{
 const old={...garment,confidence:.92,minorDetailGapsOnly:false,minorGapTypes:['hair-tip','other']};
 const review=validateCloudMask(old);
 assert.equal(review.pass,false);
 assert.equal(review.toleranceApplied,false);
 assert.equal(review.minorDetailGapsOnly,false);
 assert.deepEqual(review.minorGapTypes,['hair-tip','other']);
 assert.equal(validateCloudMask({...old,minorDetailGapsOnly:true}).pass,false);
});

test('garment edge prompt defines a narrow new type and retains main hand and garment loss exclusions',()=>{
 const prompt=maskCheckPrompt();
 assert.match(prompt,/tiny-garment-edge/);
 assert.match(prompt,/(?:指缝|手指之间|手指间|指间)/);
 assert.match(prompt,/(?:手掌|手指|手部)/);
 assert.match(prompt,/(?:服装块|主要服装|躯干服装|胸前.*服装)/);
 assert.match(prompt,/(?:不可放宽|不能放宽|不允许)/);
 assert.match(prompt,/coreComplete=false/);
 assert.match(prompt,/majorEdgeDefects=true/);
});
