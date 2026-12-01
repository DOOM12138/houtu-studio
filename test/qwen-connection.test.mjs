import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {tmpdir} from 'node:os';import sharp from 'sharp';
import {RelayBridge} from '../lib/relay-bridge.mjs';import {QWEN_PRESET} from '../public/connection-presets.js';import {deskFixture} from './helpers/desk-fixture.mjs';
const key='fixture-qwen-key-not-real',model=QWEN_PRESET.defaultModel,draw=QWEN_PRESET.imageModel;
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
async function fixture(t,reply=null){
 const dir=await fs.mkdtemp(path.join(tmpdir(),'houtu-qwen-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const files=[];
 for(let i=0;i<4;i++){const file=path.join(dir,i+'.png');await fs.writeFile(file,await sharp({create:{width:80,height:96,channels:3,background:{r:20+i*30,g:50,b:90}}}).png().toBuffer());files.push(file);}
 const b64=(await fs.readFile(files[0])).toString('base64'),calls=[],profile={...QWEN_PRESET,apiKey:key};
 const fetchImpl=async(url,init)=>{calls.push({url,init});if(url.endsWith('/models'))return json({data:[{id:model,input_modalities:['text','image'],output_modalities:['text']},{id:draw,input_modalities:['image'],output_modalities:['image']}]});if(url.endsWith('/chat/completions'))return json({model,choices:[{finish_reason:'stop',message:{content:'{"summary":"visible"}'}}]});return reply?reply():json({model:draw,data:[{b64_json:b64}]});};
 const bridge=new RelayBridge(profile,{fetchImpl}),events=[];bridge.on('notification',(...e)=>events.push(e));return {files,calls,bridge,events,profile,fetchImpl,b64};
}
test('Qwen uses the same connection but explicit different models for JSON analysis and image editing',async t=>{
 const f=await fixture(t),analysis={model};assert.equal((await f.bridge.analyzeImages(f.files.slice(0,1),'Return JSON.',analysis)).summary,'visible');assert.equal(analysis.resolvedModel,model);
 const job={model,resolvedModel:model};await f.bridge.begin(job,'Reduce fabric creases',f.files[0],f.files[1],[f.files[2]]);
 const posts=f.calls.filter(c=>c.init.method==='POST');assert.equal(posts.length,2);assert.ok(posts.every(c=>c.init.headers.Authorization==='Bearer '+key));assert.ok(posts[1].url.endsWith('/images/generations'));
 const body=JSON.parse(posts[1].init.body);assert.equal(body.model,draw);assert.equal(body.n,1);assert.equal(body.response_format,'b64_json');assert.equal(body.prompt_extend,false);assert.equal(body.image.length,3);
 for(let i=0;i<3;i++)assert.equal(body.image[i],'data:image/png;base64,'+(await fs.readFile(f.files[i])).toString('base64'));
 assert.equal(job.resolvedModel,model);assert.equal(job.requestedImageModel,draw);assert.equal(job.resolvedImageModel,draw);assert.equal(f.events.find(e=>e[0]==='item/completed')[1].item.result,f.b64);
 assert.equal(f.calls.some(c=>c.url.endsWith('/images/edits')),false);
});
test('Qwen does not truncate references or resize oversized originals silently',async t=>{
 const f=await fixture(t);await assert.rejects(f.bridge.begin({model},'edit',f.files[0],f.files[1],f.files.slice(2)),e=>e.code==='RELAY_INPUT_TOO_LARGE');
 const wide=path.join(path.dirname(f.files[0]),'wide.png');await fs.writeFile(wide,await sharp({create:{width:9000,height:20,channels:3,background:'red'}}).png().toBuffer());await assert.rejects(f.bridge.begin({model},'edit',wide),e=>e.code==='RELAY_INPUT_TOO_LARGE');
 const big=path.join(path.dirname(f.files[0]),'big.png'),small=await fs.readFile(f.files[0]);await fs.writeFile(big,Buffer.concat([small,Buffer.alloc(10*1024*1024)]));await assert.rejects(f.bridge.begin({model},'edit',big),e=>e.code==='RELAY_INPUT_TOO_LARGE');
 assert.equal(f.calls.filter(c=>c.init.method==='POST').length,0);assert.equal((await fs.stat(big)).size,small.length+10*1024*1024);
});
test('Qwen rejects missing drawing model, foreign model receipts, URL-only and multiple outputs without retry',async t=>{
 const f=await fixture(t);const bridge=new RelayBridge({...f.profile,imageModel:null},{fetchImpl:f.fetchImpl});await assert.rejects(bridge.begin({model},'edit',f.files[0]),e=>e.code==='RELAY_MODEL_REQUIRED');assert.equal(f.calls.length,0);
 for(const reply of [{model:'wrong-model',data:[{b64_json:f.b64}]},{data:[{url:'https://example.invalid/photo.png'}]},{data:[{b64_json:f.b64},{b64_json:f.b64}]}]){const g=await fixture(t,()=>json(reply));await assert.rejects(g.bridge.begin({model},'edit',g.files[0]));assert.equal(g.calls.filter(c=>c.init.method==='POST').length,1);assert.equal(g.events.filter(e=>e[0]==='item/completed').length,0);}
});
test('Qwen account binding persists without official login and source reaches the real job pipeline using a fake provider',async t=>{
 const g=await fixture(t),f=await deskFixture();t.after(()=>f.close());f.bridge.signed=false;f.app.bridge.relayFactory=p=>new RelayBridge(p,{fetchImpl:g.fetchImpl});
 const saved=(await f.ok('/api/connections/save',{...QWEN_PRESET,apiKey:key})).connection;await f.ok('/api/connections/select',{id:saved.id});
 const state=await f.ok('/api/state');assert.equal(state.imageRuntime.ready,true);assert.equal(state.connection.bindingId,saved.bindingId);assert.ok(!JSON.stringify(state).includes(key));
 const job=await f.ok('/api/jobs',{source:await f.source(),operation:'face',model});let result;
 for(let i=0;i<300;i++){result=await f.ok('/api/jobs/'+job.id);if(['done','error'].includes(result.status))break;await new Promise(r=>setTimeout(r,30));}
 assert.equal(result.status,'done',JSON.stringify(result));assert.ok(result.outputUrl);assert.ok((await fetch(f.origin+result.outputUrl)).ok);assert.equal(g.calls.filter(c=>c.url.endsWith('/images/generations')).length,1);assert.equal(f.bridge.images.length,0);
 await f.restart();const restored=await f.ok('/api/connections');assert.equal(restored.selectedId,saved.id);assert.equal(restored.connections[0].bindingId,saved.bindingId);assert.equal(restored.connections[0].imageModel,draw);assert.ok(!JSON.stringify(restored).includes(key));
});
