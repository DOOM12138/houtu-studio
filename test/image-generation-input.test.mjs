import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import sharp from 'sharp';
import {imageGenerationInput} from '../lib/image-generation-input.mjs';
test('small transparent inputs retain their exact bytes',async()=>{const input=await sharp({create:{width:64,height:48,channels:4,background:'#12345680'}}).png().toBuffer();assert.equal(await imageGenerationInput(input),input);});
test('45 MP transport is bounded while the source keeps its dimensions',async()=>{const input=await sharp({create:{width:8256,height:5504,channels:4,background:'#12345680'}}).png().toBuffer();const output=await imageGenerationInput(input),meta=await sharp(output).metadata();assert.equal(meta.width,4096);assert.equal(meta.height,2731);assert.ok(meta.hasAlpha);assert.ok(output.length<=20*1024*1024);assert.equal((await sharp(input).metadata()).width,8256);});
test('byte-heavy inputs use a smaller lossless transport copy',async()=>{const input=await sharp(randomBytes(2500*2500*4),{raw:{width:2500,height:2500,channels:4}}).png().toBuffer();assert.ok(input.length>20*1024*1024);const output=await imageGenerationInput(input);assert.ok(output.length<=20*1024*1024);assert.equal((await sharp(output).metadata()).width,2048);});
