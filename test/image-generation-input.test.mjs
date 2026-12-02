import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import sharp from 'sharp';
import {imageGenerationInput} from '../lib/image-generation-input.mjs';
test('small transparent inputs retain their exact bytes',async()=>{const input=await sharp({create:{width:64,height:48,channels:4,background:'#12345680'}}).png().toBuffer();assert.equal(await imageGenerationInput(input),input);});
test('opaque PNG alpha can be omitted without changing any displayed RGBA or source dimensions',async()=>{const input=await sharp({create:{width:600,height:500,channels:4,background:'#ad8472'}}).png({compressionLevel:0}).toBuffer();const output=await imageGenerationInput(input);assert.equal((await sharp(output).metadata()).hasAlpha,false);assert.deepEqual(await sharp(input).ensureAlpha().raw().toBuffer(),await sharp(output).ensureAlpha().raw().toBuffer());});
test('large fast-compressed PNGs retain every RGBA pixel and full dimensions with smaller transport',async()=>{const width=600,height=500,raw=Buffer.alloc(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;raw.set([x%256,y%256,(x+y)%256,x%3===0?0:x%3===1?128:255],i);}const input=await sharp(raw,{raw:{width,height,channels:4}}).png({compressionLevel:0}).toBuffer();assert.ok(input.length>512*1024);const output=await imageGenerationInput(input);assert.ok(output.length<input.length/2);const decoded=await sharp(output).ensureAlpha().raw().toBuffer({resolveWithObject:true});assert.equal(decoded.info.width,width);assert.equal(decoded.info.height,height);assert.deepEqual(decoded.data,raw);assert.deepEqual(await sharp(input).ensureAlpha().raw().toBuffer(),raw);});
test('45 MP transport is bounded while the source keeps its dimensions',async()=>{const input=await sharp({create:{width:8256,height:5504,channels:4,background:'#12345680'}}).png().toBuffer();const output=await imageGenerationInput(input),meta=await sharp(output).metadata();assert.equal(meta.width,4096);assert.equal(meta.height,2731);assert.ok(meta.hasAlpha);assert.ok(output.length<=20*1024*1024);assert.equal((await sharp(input).metadata()).width,8256);});
test('byte-heavy inputs use a smaller lossless transport copy',async()=>{const input=await sharp(randomBytes(2500*2500*4),{raw:{width:2500,height:2500,channels:4}}).png().toBuffer();assert.ok(input.length>20*1024*1024);const output=await imageGenerationInput(input);assert.ok(output.length<=20*1024*1024);assert.equal((await sharp(output).metadata()).width,2048);});

test('Qwen transport repacks a large opaque PNG without resizing when pixels compress enough',async()=>{
 const input=await sharp({create:{width:2400,height:1600,channels:4,background:'#ab7e62'}}).png({compressionLevel:0}).toBuffer(),copy=Buffer.from(input),report={};assert.ok(input.length>10*1024*1024);
 const output=await imageGenerationInput(input,{maxBytes:9000000,report});assert.ok(output.length<=9000000);assert.equal(report.resized,false);assert.equal(report.width,2400);assert.equal(report.height,1600);assert.equal(report.policy,'qwen-9mb-png-v1');assert.deepEqual(input,copy);assert.deepEqual(await sharp(output).ensureAlpha().raw().toBuffer(),await sharp(input).ensureAlpha().raw().toBuffer());
});

test('Qwen sends a bounded transparent PNG copy while retaining the original image',async()=>{
 const input=await sharp(randomBytes(2000*1800*4),{raw:{width:2000,height:1800,channels:4}}).png().toBuffer(),copy=Buffer.from(input),report={};assert.ok(input.length>10*1024*1024);
 const output=await imageGenerationInput(input,{maxBytes:9000000,report}),meta=await sharp(output).metadata();assert.ok(output.length<=9000000);assert.equal(meta.hasAlpha,true);assert.equal(meta.format,'png');assert.ok(meta.width<2000);assert.equal(report.resized,true);assert.equal(report.sourceWidth,2000);assert.equal(report.sourceHeight,1800);assert.equal(report.bytes,output.length);assert.equal(report.maxBytes,9000000);assert.deepEqual(input,copy);
});
