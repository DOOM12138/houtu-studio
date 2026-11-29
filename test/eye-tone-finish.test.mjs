import test from 'node:test';import assert from 'node:assert/strict';import sharp from 'sharp';
import {eyeToneFinish,applyEyeToneFinish,EYE_TONE_FINISH_VERSION} from '../lib/eye-tone-finish.mjs';
const selection={x:.2,y:.2,width:.6,height:.6},spec=()=>({version:EYE_TONE_FINISH_VERSION,origin:'assistant-inspected',contrast:.3,exposure:-.04,regions:[{x:.3,y:.3,width:.1,height:.04}]});
test('eye finishing preserves all protected cores, alpha and every pixel outside the local ellipse',async()=>{
 const width=120,height=100,data=Buffer.alloc(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;data[i]=100+(x%4)*4;data[i+1]=70+(y%3)*4;data[i+2]=60;data[i+3]=255;}const before=await sharp(data,{raw:{width,height,channels:4}}).png().toBuffer(),maskData=Buffer.alloc(width*height,255);for(let y=31;y<33;y++)for(let x=40;x<44;x++)maskData[y*width+x]=0;const mask=await sharp(maskData,{raw:{width,height,channels:1}}).png().toBuffer(),v=await applyEyeToneFinish(before,mask,eyeToneFinish(spec(),selection)),after=await sharp(v.bytes).raw().toBuffer();let changed=0;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4,inside=Math.hypot((x+.5-42)/6,(y+.5-32)/2)<1;if(!inside||maskData[y*width+x]===0)for(let c=0;c<4;c++)assert.equal(after[i+c],data[i+c]);assert.equal(after[i+3],255);if(after[i]!==data[i])changed++;}assert.ok(changed>0);assert.ok(v.report.maxLumaDelta<=18);assert.equal(v.report.extraImageGenerations,0);assert.equal(v.report.method,'local-luminance-curve-no-geometry');
});
test('finish controls cannot leave the face or request extreme curves or unreviewed origins',()=>{
 for(const value of [{...spec(),contrast:2},{...spec(),exposure:-2},{...spec(),origin:'model-approved'},{...spec(),regions:[{x:0,y:0,width:.5,height:.5}]}])assert.throws(()=>eyeToneFinish(value,selection));assert.equal(eyeToneFinish(null,selection),null);
});
test('a mismatched protection mask cannot be rescaled into a different identity constraint',async()=>{
 const image=await sharp({create:{width:120,height:100,channels:3,background:'#778899'}}).png().toBuffer(),mask=await sharp({create:{width:60,height:50,channels:3,background:'white'}}).png().toBuffer();await assert.rejects(()=>applyEyeToneFinish(image,mask,eyeToneFinish(spec(),selection)),/尺寸不同/);
});
