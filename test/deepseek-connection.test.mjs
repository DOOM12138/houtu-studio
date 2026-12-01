import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';import {tmpdir} from 'node:os';
import sharp from 'sharp';
import {DEEPSEEK_PRESET,isDeepSeekOfficialUrl,sameProviderModel} from '../public/connection-presets.js';
import {ConnectionStore} from '../backend/connections.mjs';import {accountSnapshot} from '../backend/accounts.mjs';
import {RelayBridge} from '../lib/relay-bridge.mjs';import {deskFixture} from './helpers/desk-fixture.mjs';
const key='fixture-deepseek-key-not-real',model='deepseek-v4-flash';
const list={data:[{id:'deepseek-flash',input_modalities:['text','image'],output_modalities:['text']},{id:'deepseek-v4-pro',input_modalities:['text'],output_modalities:['text']}]};
const answer={model:'deepseek-flash',choices:[{finish_reason:'stop',message:{reasoning_content:'not part of the JSON answer',content:'{"summary":"synthetic analysis","settings":{"exposure":0.1},"layers":[]}'}}]};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
async function fixture(t,extra={},reply=answer){
 const dir=await fs.mkdtemp(path.join(tmpdir(),'houtu-deepseek-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const png=await sharp({create:{width:80,height:96,channels:3,background:'#879391'}}).png().toBuffer(),files=[];for(let i=0;i<3;i++){const f=path.join(dir,'image-'+i+'.png');await fs.writeFile(f,png);files.push(f);}
 const calls=[],profile={id:'11111111-1111-4111-8111-111111111111',bindingId:'22222222-2222-4222-8222-222222222222',...DEEPSEEK_PRESET,apiKey:key,...extra};
 const fetchImpl=async(url,init)=>{calls.push({url,init});return json(url.endsWith('/models')?list:reply);};
 return {dir,png,files,calls,profile,bridge:new RelayBridge(profile,{fetchImpl}),fetchImpl};
}
test('DeepSeek official preset preserves the requested V4 Flash ID and persists a private analysis-only key',async t=>{
 const f=await fixture(t),store=new ConnectionStore(f.dir);await store.load();const saved=await store.save({...DEEPSEEK_PRESET,apiKey:key});
 assert.equal(saved.defaultModel,model);assert.equal(saved.imageProtocol,'none');assert.equal(saved.analysisProtocol,'chat-completions');assert.equal(saved.hasKey,true);assert.ok(!JSON.stringify(saved).includes(key));
 await store.select(saved.id);const reload=new ConnectionStore(f.dir);await reload.load();assert.equal(reload.current().apiKey,key);assert.equal(reload.current().imageProtocol,'none');
 const renamed=await reload.save({id:saved.id,name:'Renamed',apiKey:''});assert.equal(renamed.bindingId,saved.bindingId);const replaced=await reload.save({id:saved.id,apiKey:'fixture-deepseek-second-key'});assert.notEqual(replaced.bindingId,saved.bindingId);
 const other=await reload.save({...DEEPSEEK_PRESET,apiKey:'fixture-deepseek-third-key'});assert.notEqual(other.id,saved.id);
 const implicit=await reload.save({name:'Explicit URL',baseUrl:'https://api.deepseek.com/v1/',apiKey:key,defaultModel:model});assert.equal(implicit.imageProtocol,'none');assert.equal(implicit.analysisProtocol,'chat-completions');
 const snapshot=accountSnapshot({kind:'relay',id:saved.bindingId,bindingId:saved.bindingId,connectionId:saved.id,label:saved.name,...saved,id:saved.bindingId});assert.ok(snapshot);assert.equal(snapshot.imageProtocol,'none');assert.equal('apiKey' in snapshot,false);
});
test('DeepSeek analysis sends exact ordered images, the requested alias and JSON format; the actual model is recorded separately',async t=>{
 const f=await fixture(t),control={model},receipts=[];control.onModelSelected=async m=>receipts.push(m);
 const value=await f.bridge.analyzeImages(f.files,'Return JSON for observed images.',control);assert.equal(value.summary,'synthetic analysis');assert.equal(control.model,model);assert.equal(control.resolvedModel,'deepseek-flash');
 assert.deepEqual(receipts,['deepseek-flash']);const post=f.calls.find(c=>c.init.method==='POST'),body=JSON.parse(post.init.body);
 assert.equal(post.url,'https://api.deepseek.com/chat/completions');assert.equal(post.init.headers.Authorization,'Bearer '+key);assert.equal(body.model,model);assert.deepEqual(body.response_format,{type:'json_object'});assert.equal(body.stream,false);assert.equal(body.tools,undefined);
 assert.deepEqual(body.messages[1].content.slice(0,3).map(i=>Buffer.from(i.image_url.url.split(',')[1],'base64')),await Promise.all(f.files.map(f=>fs.readFile(f))));
 assert.equal((await f.bridge.models()).find(m=>m.id==='deepseek-flash').isDefault,true);assert.equal((await f.bridge.models()).some(m=>m.id===model),false,'do not fabricate legacy catalog entries');
 await f.bridge.analyzeImages([f.files[0]],'Return JSON.',control);assert.equal(JSON.parse(f.calls.at(-1).init.body).model,model);assert.equal(f.calls.filter(c=>c.init.method==='POST').length,2);
});
test('DeepSeek Responses accepts real image parts and records an alias receipt',async t=>{
 const f=await fixture(t,{analysisProtocol:'responses'},{model:'deepseek-flash',status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"summary":"responses"}'}]}]});
 const c={model};assert.equal((await f.bridge.analyzeImages(f.files,'Return JSON.',c)).summary,'responses');const request=f.calls.at(-1);assert.equal(request.url,'https://api.deepseek.com/responses');assert.equal(JSON.parse(request.init.body).input[0].content.filter(i=>i.type==='input_image').length,3);assert.equal(c.resolvedModel,'deepseek-flash');
});
test('only documented aliases on the exact official origin are equivalent',()=>{
 for(const base of ['https://api.deepseek.com','https://api.deepseek.com/v1/']){assert.equal(isDeepSeekOfficialUrl(base),true);assert.equal(sameProviderModel(base,model,'deepseek-flash'),true);}
 for(const base of ['https://api.deepseek.com.evil.invalid','https://api.deepseek.com@evil.invalid','http://api.deepseek.com','https://api.deepseek.com:8443','https://api.deepseek.com/proxy','https://relay.invalid/v1']){assert.equal(isDeepSeekOfficialUrl(base),false);assert.equal(sameProviderModel(base,model,'deepseek-flash'),false);}
 assert.equal(sameProviderModel('https://api.deepseek.com',model,'deepseek-v4-pro'),false);
});
test('DeepSeek never attempts an image-generation endpoint even with a manually wrong drawing protocol',async t=>{
 for(const imageProtocol of ['none','responses','images-edits']){const f=await fixture(t,{imageProtocol}),events=[];f.bridge.on('notification',(...e)=>events.push(e));assert.equal(f.bridge.imageRuntimeStatus().ready,false);await assert.rejects(f.bridge.begin({model},'edit',f.files[0]),e=>e.code==='RELAY_IMAGE_UNAVAILABLE');assert.equal(f.calls.length,0);assert.equal(events.length,0);}
});
test('declared text-only models, mismatching models, blank or truncated JSON never trigger a fallback or a retry',async t=>{
 const f=await fixture(t);await assert.rejects(f.bridge.analyzeImages(f.files,'Return JSON.',{model:'deepseek-v4-pro'}),e=>e.code==='RELAY_MODEL_NO_VISION');assert.equal(f.calls.filter(c=>c.init.method==='POST').length,0);
 for(const response of [{...answer,model:'deepseek-v4-pro'},{...answer,choices:[{finish_reason:'stop',message:{content:'   '}}]},{...answer,choices:[{finish_reason:'length',message:{content:'{"summary":"valid JSON but truncated stop reason"}'}}]}]){const n=await fixture(t,{},response);await assert.rejects(n.bridge.analyzeImages(n.files,'Return JSON.',{model}));assert.equal(n.calls.filter(c=>c.init.method==='POST').length,1);}
});
test('DeepSeek refuses oversized inline inputs before an AI POST without mutating originals',async t=>{
 const f=await fixture(t),file=path.join(f.dir,'large.png');await fs.writeFile(file,Buffer.alloc(32*1024*1024+1));
 await assert.rejects(f.bridge.analyzeImages([file],'Return JSON.',{model}),e=>e.code==='RELAY_INPUT_TOO_LARGE');assert.equal(f.calls.filter(c=>c.init.method==='POST').length,0);assert.equal((await fs.stat(file)).size,32*1024*1024+1);
 const g=await fixture(t);await assert.rejects(g.bridge.analyzeImages(g.files,'x'.repeat(48*1024*1024),{model}),e=>e.code==='RELAY_INPUT_TOO_LARGE');assert.equal(g.calls.filter(c=>c.init.method==='POST').length,0);
});
test('DeepSeek configuration, catalog and actual analysis route work without official login; image requests stop locally',async t=>{
 const f=await deskFixture();t.after(()=>f.close());f.bridge.account=async()=>null;const calls=[];
 f.app.bridge.relayFactory=p=>new RelayBridge(p,{fetchImpl:async(url,init)=>{calls.push({url,init});return json(url.endsWith('/models')?list:answer);}});
 const p=(await f.ok('/api/connections/save',{...DEEPSEEK_PRESET,apiKey:key})).connection;await f.ok('/api/connections/select',{id:p.id});
 const state=await f.ok('/api/state');assert.equal(state.connection.bindingId,p.bindingId);assert.equal(state.imageRuntime.ready,false);
 assert.equal((await f.ok('/api/models')).models.find(m=>m.id==='deepseek-flash').isDefault,true);
 const bytes=await sharp({create:{width:80,height:96,channels:3,background:'gray'}}).png().toBuffer();const analysis=await f.ok('/api/color/critique',{image:'data:image/png;base64,'+bytes.toString('base64'),model});assert.equal(analysis.resolvedModel,'deepseek-flash');
 const before=calls.length,rejected=await f.raw('/api/jobs',{source:await f.source(),operation:'face',model});assert.equal(rejected.status,409);assert.match(rejected.data.error,/DeepSeek/);assert.equal(calls.length,before);assert.equal(f.bridge.images.length,0);
 await f.restart();const restored=await f.ok('/api/connections');assert.equal(restored.connections[0].bindingId,p.bindingId);assert.ok(!JSON.stringify(restored).includes(key));
});
