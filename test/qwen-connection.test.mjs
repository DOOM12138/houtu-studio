import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {tmpdir} from 'node:os';import sharp from 'sharp';
import {RelayBridge} from '../lib/relay-bridge.mjs';import {QWEN_PRESET} from '../public/connection-presets.js';import {deskFixture} from './helpers/desk-fixture.mjs';
import {unzipSync,strFromU8} from 'fflate';
import {randomBytes} from 'node:crypto';
import {ConnectionStore} from '../backend/connections.mjs';
import {qwenWorkspaceUrl,qwenWorkspace,isQwenLegacyUrl} from '../public/connection-presets.js';
const TEST_QWEN={...QWEN_PRESET,baseUrl:'https://fixture.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'};
const key='fixture-qwen-key-not-real',model=QWEN_PRESET.defaultModel,draw=QWEN_PRESET.imageModel;
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
test('Qwen workspace builder validates IDs, regions and exact official endpoints without routing custom relays',()=>{
 assert.equal(QWEN_PRESET.baseUrl,'');
 for(const region of ['cn-beijing','ap-southeast-1','us-east-1','eu-central-1','ap-northeast-1']){const url=qwenWorkspaceUrl('fixture-123',region);assert.deepEqual(qwenWorkspace(url),{id:'fixture-123',region});}
 for(const id of ['', 'workspaceid','sk-secret@host','fixture/path','UPPER','-fixture','a'.repeat(64)])assert.throws(()=>qwenWorkspaceUrl(id));assert.throws(()=>qwenWorkspaceUrl('fixture','not-a-region'));
 for(const url of ['https://fixture.cn-beijing.maas.aliyuncs.com.evil.invalid/compatible-mode/v1','https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1','https://fixture.cn-beijing.maas.aliyuncs.com/compatible-mode/v1?secret=1','https://relay.example/v1','http://fixture.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'])assert.equal(qwenWorkspace(url),null);
 assert.equal(isQwenLegacyUrl('https://dashscope.aliyuncs.com/compatible-mode/v1'),true);assert.equal(isQwenLegacyUrl('https://dashscope.aliyuncs.com.evil.invalid/v1'),false);
});
async function fixture(t,reply=null){
 const dir=await fs.mkdtemp(path.join(tmpdir(),'houtu-qwen-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const files=[];
 for(let i=0;i<4;i++){const file=path.join(dir,i+'.png');await fs.writeFile(file,await sharp({create:{width:80,height:96,channels:3,background:{r:20+i*30,g:50,b:90}}}).png().toBuffer());files.push(file);}
 const b64=(await fs.readFile(files[0])).toString('base64'),calls=[],profile={...TEST_QWEN,apiKey:key};
 const fetchImpl=async(url,init)=>{calls.push({url,init});if(url.endsWith('/models'))return json({data:[{id:model,input_modalities:['text','image'],output_modalities:['text']},{id:draw,input_modalities:['image'],output_modalities:['image']}]});if(url.endsWith('/chat/completions'))return json({model,choices:[{finish_reason:'stop',message:{content:'{"summary":"visible"}'}}]});const payload=JSON.parse(init.body),target=Array.isArray(payload.image)?payload.image[0]:payload.image;return reply?reply():json({model:draw,data:[{b64_json:target.split(',')[1]}]});};
 const bridge=new RelayBridge(profile,{fetchImpl}),events=[];bridge.on('notification',(...e)=>events.push(e));return {files,calls,bridge,events,profile,fetchImpl,b64};
}
test('Qwen uses the same connection but explicit different models for JSON analysis and image editing',async t=>{
 const f=await fixture(t),analysis={model};assert.equal((await f.bridge.analyzeImages(f.files.slice(0,1),'Return JSON.',analysis)).summary,'visible');assert.equal(analysis.resolvedModel,model);
 const job={model,resolvedModel:model};await f.bridge.begin(job,'Reduce fabric creases',f.files[0],f.files[1],[f.files[2]]);
 const posts=f.calls.filter(c=>c.init.method==='POST');assert.equal(posts.length,2);assert.ok(posts.every(c=>c.init.headers.Authorization==='Bearer '+key));assert.ok(posts[1].url.endsWith('/images/generations'));
 const body=JSON.parse(posts[1].init.body);assert.equal(body.model,draw);assert.equal(body.n,1);assert.equal(body.response_format,'b64_json');assert.equal(body.prompt_extend,false);assert.equal(body.image.length,3);const [ow,oh]=body.size.split('x').map(Number);assert.ok(Math.abs((ow/oh)/(80/96)-1)<.002);assert.ok(ow*oh>=512*512&&ow*oh<=2048*2048);assert.equal(job.requestedImageSize,body.size);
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
 const saved=(await f.ok('/api/connections/save',{...TEST_QWEN,apiKey:key})).connection;await f.ok('/api/connections/select',{id:saved.id});
 const state=await f.ok('/api/state');assert.equal(state.imageRuntime.ready,true);assert.equal(state.connection.bindingId,saved.bindingId);assert.ok(!JSON.stringify(state).includes(key));
 const job=await f.ok('/api/jobs',{source:await f.source(),operation:'face',model});let result;
 for(let i=0;i<300;i++){result=await f.ok('/api/jobs/'+job.id);if(['done','error'].includes(result.status))break;await new Promise(r=>setTimeout(r,30));}
 assert.equal(result.status,'done',JSON.stringify(result));assert.ok(result.outputUrl);assert.ok((await fetch(f.origin+result.outputUrl)).ok);assert.equal(g.calls.filter(c=>c.url.endsWith('/images/generations')).length,1);assert.equal(f.bridge.images.length,0);
 await f.restart();const restored=await f.ok('/api/connections');assert.equal(restored.selectedId,saved.id);assert.equal(restored.connections[0].bindingId,saved.bindingId);assert.equal(restored.connections[0].imageModel,draw);assert.ok(!JSON.stringify(restored).includes(key));
});

test('explicit Qwen image requests do not depend on a generic model catalog or its availability',async t=>{
 const f=await fixture(t);let catalogs=0,images=0;
 const bridge=new RelayBridge(f.profile,{fetchImpl:async(url,init)=>{if(url.endsWith('/models')){catalogs++;throw Error('Catalog unavailable');}images++;assert.ok(url.endsWith('/images/generations'));assert.equal(JSON.parse(init.body).model,draw);return json({data:[{b64_json:f.b64}]});}});
 const job={model};await bridge.begin(job,'edit',f.files[0]);assert.equal(catalogs,0);assert.equal(images,1);assert.equal(job.requestedImageModel,draw);assert.equal(job.resolvedImageModel,null);
});

test('large Qwen context is bounded before POST, every sent asset matches its receipt and composition retains original size and outside pixels',async t=>{
 const g=await fixture(t),f=await deskFixture();t.after(()=>f.close());f.bridge.signed=false;f.app.bridge.relayFactory=p=>new RelayBridge(p,{fetchImpl:g.fetchImpl});
 const saved=(await f.ok('/api/connections/save',{...TEST_QWEN,apiKey:key})).connection;await f.ok('/api/connections/select',{id:saved.id});
 const width=2400,height=1600,input=await sharp(randomBytes(width*height*3),{raw:{width,height,channels:3}}).png().toBuffer();assert.ok(input.length>10*1024*1024);
 const {csrf}=await f.ok('/api/health'),uploaded=await fetch(f.origin+'/api/workspace/images?name=large-context.png',{method:'POST',headers:{'Content-Type':'image/png','X-Paint-CSRF':csrf,Origin:f.origin},body:input});assert.equal(uploaded.status,201);const source={...await uploaded.json(),kind:'workflow'};
 const selection={x:.35,y:.25,width:.2,height:.3},job=await f.ok('/api/jobs',{source,operation:'face',model,selection});let result;
 for(let i=0;i<1200;i++){result=await f.ok('/api/jobs/'+job.id);if(['error','done'].includes(result.status))break;await new Promise(r=>setTimeout(r,20));}
 assert.equal(result.status,'done',JSON.stringify(result));const workflow=await f.ok('/api/workflows/'+result.workflowId),generated=workflow.steps.find(s=>s.id==='generate').output,post=g.calls.find(c=>c.url.endsWith('/images/generations')),body=JSON.parse(post.init.body);assert.equal(body.image.length,2);assert.equal(generated.sentInputs.length,2);assert.equal(g.calls.filter(c=>c.url.endsWith('/images/generations')).length,1);
 for(let i=0;i<2;i++){const actual=Buffer.from(body.image[i].split(',')[1],'base64'),record=generated.sentInputs[i];assert.ok(actual.length<=9000000);assert.equal(record.transport.bytes,actual.length);assert.equal(record.transport.policy,'qwen-9mb-png-v1');const stored=await fetch(f.origin+'/api/workflows/'+workflow.id+'/assets/'+record.assetId);assert.ok(stored.ok);assert.deepEqual(Buffer.from(await stored.arrayBuffer()),actual);}
 assert.equal(generated.sentInputs[0].transport.resized,false);assert.equal(generated.sentInputs[1].transport.resized,true);
 const resultBytes=Buffer.from(await(await fetch(f.origin+result.outputUrl)).arrayBuffer()),out=await sharp(resultBytes).ensureAlpha().raw().toBuffer({resolveWithObject:true}),before=await sharp(input).ensureAlpha().raw().toBuffer();assert.equal(out.info.width,width);assert.equal(out.info.height,height);
 const left=Math.round(selection.x*width),top=Math.round(selection.y*height),right=left+Math.round(selection.width*width),bottom=top+Math.round(selection.height*height);
 for(let y=0;y<height;y++){const row=y*width*4,end=row+width*4;if(y<top||y>=bottom)assert.deepEqual(out.data.subarray(row,end),before.subarray(row,end));else{assert.deepEqual(out.data.subarray(row,row+left*4),before.subarray(row,row+left*4));assert.deepEqual(out.data.subarray(row+right*4,end),before.subarray(row+right*4,end));}}
 const original=workflow.steps.find(s=>s.id==='source').output.imageAsset,originalBytes=Buffer.from(await(await fetch(f.origin+'/api/workflows/'+workflow.id+'/assets/'+original)).arrayBuffer());assert.equal((await sharp(originalBytes).metadata()).width,width);assert.deepEqual(await sharp(originalBytes).ensureAlpha().raw().toBuffer(),before);
});

test('image service errors retain phase, HTTP status and safe failure code in exported logs without leaking credentials',async t=>{
 const f=await deskFixture();t.after(()=>f.close());f.bridge.signed=false;let images=0,catalogs=0;
 f.app.bridge.relayFactory=p=>new RelayBridge(p,{fetchImpl:async(url)=>{if(url.endsWith('/models')){catalogs++;throw Error('No catalog for image models');}images++;return new Response(JSON.stringify({error:{code:'invalid_api_key',message:'DO-NOT-EXPORT '+key}}),{status:401,headers:{'Content-Type':'application/json'}});}});
 const saved=(await f.ok('/api/connections/save',{...TEST_QWEN,apiKey:key})).connection;await f.ok('/api/connections/select',{id:saved.id});
 const job=await f.ok('/api/jobs',{source:await f.source(),operation:'face',model});let result;
 for(let i=0;i<300;i++){result=await f.ok('/api/jobs/'+job.id);if(['error','done'].includes(result.status))break;await new Promise(r=>setTimeout(r,20));}
 assert.equal(result.status,'error');assert.equal(images,1);assert.equal(catalogs,0);
 const logs=await f.app.diagnostics.read({workflowId:result.workflowId,hours:0});const entry=logs.entries.find(e=>e.event==='request.failed');assert.equal(entry.error.code,'RELAY_HTTP_ERROR');assert.equal(entry.error.category,'auth');assert.equal(entry.data.httpStatus,401);assert.equal(entry.data.requestPhase,'image-generation');assert.equal(entry.data.requestedImageModel,draw);assert.equal(entry.data.requestedModel,model);
 const workflow=await f.ok('/api/workflows/'+result.workflowId),failed=workflow.steps.find(s=>s.id==='generate');assert.equal(failed.safeFailure.code,'RELAY_HTTP_ERROR');assert.equal(failed.attempts[0].safeFailure.code,'RELAY_HTTP_ERROR');
 const receipt=await f.app.diagnostics.export({workflowId:workflow.id,hours:0},workflow),asset=await f.app.diagnostics.asset(receipt.id),zip=unzipSync(await fs.readFile(asset.file));
 const summary=JSON.parse(strFromU8(zip['workflow-summary.json']));assert.equal(summary.steps.find(s=>s.id==='generate').error.code,'RELAY_HTTP_ERROR');const text=Object.values(zip).map(strFromU8).join('');for(const secret of [key,'DO-NOT-EXPORT','Bearer '])assert.equal(text.includes(secret),false);
});

test('historical legacy Qwen connections still load and analyze, drawing is blocked before any POST, explicit migration keeps Key and changes binding',async t=>{
 const f=await fixture(t),dir=path.dirname(f.files[0]),store=new ConnectionStore(dir);await store.load();
 const saved=await store.save({...TEST_QWEN,apiKey:key});await store.select(saved.id);
 const historical=JSON.parse(await fs.readFile(store.file,'utf8'));historical.connections[0].baseUrl='https://dashscope.aliyuncs.com/compatible-mode/v1';await fs.writeFile(store.file,JSON.stringify(historical));
 const restored=new ConnectionStore(dir);await restored.load();assert.equal(restored.view().selectedId,saved.id);assert.equal(restored.current().bindingId,saved.bindingId);
 const legacy=new RelayBridge(restored.current(),{fetchImpl:f.fetchImpl});assert.equal(legacy.imageRuntimeStatus().reasonCode,'RELAY_QWEN_ENDPOINT_REQUIRED');
 await assert.rejects(legacy.begin({model},'edit',f.files[0]),e=>e.code==='RELAY_QWEN_ENDPOINT_REQUIRED');assert.equal(f.calls.length,0);
 assert.equal((await legacy.analyzeImages([f.files[0]],'Return JSON.',{model})).summary,'visible');assert.equal(f.calls.filter(c=>c.init.method==='POST').length,1);assert.ok(f.calls.every(c=>!c.url.includes('/images/')));
 await assert.rejects(restored.save({id:saved.id,name:'unchanged legacy'}),/业务空间/);assert.equal(restored.current().bindingId,saved.bindingId);
 const migrated=await restored.save({id:saved.id,baseUrl:TEST_QWEN.baseUrl});assert.notEqual(migrated.bindingId,saved.bindingId);assert.equal(restored.current().apiKey,key);assert.equal(restored.current().imageModel,draw);assert.equal(restored.current().defaultModel,model);
});

test('workspace and custom Qwen 404s give endpoint guidance without another request, fallback, or model switch',async t=>{
 const f=await fixture(t);
 for(const baseUrl of [TEST_QWEN.baseUrl,'https://relay.example/v1']){let calls=0;const bridge=new RelayBridge({...f.profile,baseUrl},{fetchImpl:async(url,init)=>{calls++;assert.equal(url,baseUrl+'/images/generations');assert.equal(JSON.parse(init.body).model,draw);return new Response(JSON.stringify({error:{code:'model_not_found',message:key+' private workspace'}}),{status:404,headers:{'Content-Type':'application/json'}});}});
  await assert.rejects(bridge.begin({model},'edit',f.files[0]),e=>e.status===404&&e.providerCode==='model_not_found'&&e.requestPhase==='image-generation'&&e.endpointKind===(baseUrl===TEST_QWEN.baseUrl?'qwen-workspace':'custom')&&/绘图接口或模型未找到/.test(e.message)&&!e.message.includes(key));assert.equal(calls,1);
 }
});

test('404 exports identify endpoint category and documented provider code, suppress private endpoint, unknown provider fields and response',async t=>{
 const f=await deskFixture();t.after(()=>f.close());f.bridge.signed=false;let requests=0;
 f.app.bridge.relayFactory=p=>new RelayBridge(p,{fetchImpl:async()=>{requests++;return new Response(JSON.stringify({code:'WorkSpaceNotFound',message:'PRIVATE-RESPONSE '+key}),{status:404,headers:{'Content-Type':'application/json'}});}});
 const saved=(await f.ok('/api/connections/save',{...TEST_QWEN,apiKey:key})).connection;await f.ok('/api/connections/select',{id:saved.id});
 const job=await f.ok('/api/jobs',{source:await f.source(),operation:'face',model});let result;for(let i=0;i<300;i++){result=await f.ok('/api/jobs/'+job.id);if(['error','done'].includes(result.status))break;await new Promise(r=>setTimeout(r,20));}
 assert.equal(result.status,'error');assert.equal(requests,1);const workflow=await f.ok('/api/workflows/'+result.workflowId),log=(await f.app.diagnostics.read({workflowId:workflow.id,hours:0})).entries.find(e=>e.event==='request.failed');
 assert.equal(log.error.category,'endpoint');assert.equal(log.data.providerCode,'WorkSpaceNotFound');assert.equal(log.data.endpointKind,'qwen-workspace');assert.equal(log.data.httpStatus,404);assert.equal(workflow.steps.find(s=>s.id==='generate').safeFailure.category,'endpoint');
 await f.app.diagnostics.record({event:'request.failed',data:{providerCode:key,endpointKind:TEST_QWEN.baseUrl},error:new Error('PRIVATE-RESPONSE '+key)});
 const receipt=await f.app.diagnostics.export({hours:0},workflow),asset=await f.app.diagnostics.asset(receipt.id),zip=unzipSync(await fs.readFile(asset.file));const text=Object.values(zip).map(strFromU8).join('');for(const secret of [key,'PRIVATE-RESPONSE',TEST_QWEN.baseUrl])assert.equal(text.includes(secret),false);
 const summary=JSON.parse(strFromU8(zip['workflow-summary.json']));assert.equal(summary.steps.find(s=>s.id==='generate').error.category,'endpoint');
});
