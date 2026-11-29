import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {deskFixture} from './helpers/desk-fixture.mjs';

test('a 45 MP imported photo enters full auto without submitting AI requests',async t=>{
 const f=await deskFixture();t.after(()=>f.close());
 const health=await (await fetch(f.origin+'/api/health')).json();
 const bytes=await sharp({create:{width:8256,height:5504,channels:3,background:'#797b73'}}).jpeg().toBuffer();
 const imported=await fetch(f.origin+'/api/workspace/images?name=45MP.jpg',{method:'POST',headers:{Origin:f.origin,'X-Paint-CSRF':health.csrf,'Content-Type':'image/jpeg'},body:bytes});
 assert.equal(imported.status,201);const source=await imported.json();
 const run=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{paint:true,paintStyle:'cos',paintLevel:8,paintScope:'portrait'},requestKey:randomUUID(),source,model:'test-model'});
 const detail=await f.ok('/api/studio/projects/'+run.id+'/photos/'+run.photoId);
 const saved=await fetch(f.origin+'/api/workflows/'+run.source.workflowId+'/assets/'+run.source.assetId);assert.equal(saved.status,200);const meta=await sharp(Buffer.from(await saved.arrayBuffer())).metadata();assert.equal(meta.width,8256);assert.equal(meta.height,5504);assert.equal(detail.photo.id,run.photoId);
 assert.equal(run.next,'stage1');assert.equal(f.bridge.images.length,0);assert.equal(f.bridge.reads.length,0);
});