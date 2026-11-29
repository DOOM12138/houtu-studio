import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {WorkflowStore} from '../backend/workflows.mjs';
test('large lossless local derivatives are accepted only through an explicit internal PNG path',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'derived-storage-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));const store=new WorkflowStore(directory);await store.load();const flow=await store.create({name:'Synthetic storage boundary'});
 const bytes=await sharp(randomBytes(5700*5200*4),{raw:{width:5700,height:5200,channels:4}}).png({compressionLevel:0}).toBuffer();assert.ok(bytes.length>110*1024*1024);
 await assert.rejects(store.putAsset(flow.id,bytes,'image/png'),e=>e.status===413);
 await assert.rejects(store.putAsset(flow.id,bytes,'image/jpeg',{derivedImage:true}),e=>e.status===413);
 const asset=await store.putAsset(flow.id,bytes,'image/png',{derivedImage:true});assert.equal(asset.width,5700);assert.equal(asset.height,5200);assert.equal((await fs.stat((await store.asset(flow.id,asset.id)).file)).size,bytes.length);
});