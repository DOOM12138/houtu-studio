import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import sharp from 'sharp';
import {RelayBridge} from '../lib/relay-bridge.mjs';

const png=await sharp({create:{width:12,height:16,channels:3,background:'#736a91'}}).png().toBuffer(),b64=png.toString('base64');
const json=(res,data,status=200,headers={})=>{res.writeHead(status,{'Content-Type':'application/json',...headers});res.end(JSON.stringify(data));};
async function fixture(t,handler){
 const calls=[],directory=await mkdtemp(path.join(tmpdir(),'houtu-relay-'));
 const files=[];for(let i=0;i<3;i++){const file=path.join(directory,'input-'+i+'.png');await writeFile(file,png);files.push(file);}
 const server=http.createServer(async(req,res)=>{try{const chunks=[];for await(const c of req)chunks.push(c);const call={url:req.url,method:req.method,headers:req.headers,body:Buffer.concat(chunks)};calls.push(call);if(req.url==='/v1/models')return json(res,{data:[{id:'model-a'},{id:'model-b'}]});await handler?.(call,res);}catch{res.destroy();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});});
 const profile={id:'11111111-1111-4111-8111-111111111111',bindingId:'22222222-2222-4222-8222-222222222222',name:'Test relay',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'relay-private-token-A',analysisProtocol:'responses',imageProtocol:'responses',defaultModel:'model-a',imageModel:null};
 return {profile,files,calls,bridge:new RelayBridge(profile)};
}

test('same endpoint profiles keep distinct keys, model caches and safe account identities',async t=>{
 const f=await fixture(t),a=f.bridge,b=new RelayBridge({...f.profile,id:'33333333-3333-4333-8333-333333333333',bindingId:'44444444-4444-4444-8444-444444444444',apiKey:'relay-private-token-B'});
 const list=await a.models();list[0].name='mutated';assert.equal((await a.models())[0].name,'model-a');await b.models();await a.models({refresh:true});
 assert.deepEqual(f.calls.map(c=>c.headers.authorization),['Bearer relay-private-token-A','Bearer relay-private-token-B','Bearer relay-private-token-A']);
 assert.notEqual((await a.account()).id,(await b.account()).id);assert.equal((await a.account()).type,'relay');assert.doesNotMatch(JSON.stringify(a),/relay-private-token/);assert.doesNotMatch(JSON.stringify(await a.account()),/relay-private-token/);
});

test('Responses analysis sends every ordered image and records only the actual returned model',async t=>{
 const f=await fixture(t,(call,res)=>json(res,{model:'model-b',status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"summary":"visible only"}'}]}]}));
 const chosen=[],control={model:'model-b',onModelSelected:async m=>chosen.push(m)};
 const value=await f.bridge.critique(f.files[0],f.files[1],'Inspect actual images as data.',[f.files[2]],control),request=JSON.parse(f.calls.find(c=>c.method==='POST').body);
 assert.equal(value.summary,'visible only');assert.equal(control.resolvedModel,'model-b');assert.deepEqual(chosen,['model-b']);assert.equal(control.analysisPrompt,'Inspect actual images as data.');
 assert.equal(request.model,'model-b');assert.equal(request.store,false);assert.equal(request.stream,false);assert.equal(request.input[0].content.filter(c=>c.type==='input_image').length,3);assert.equal(request.input[0].content[3].text,control.analysisPrompt);assert.equal(f.calls.length,2);
});

test('Chat Completions analysis uses the selected protocol without truncating inputs or claiming an unknown model',async t=>{
 const f=await fixture(t,(call,res)=>json(res,{choices:[{message:{content:'```json\n{"summary":"chat"}\n```'},finish_reason:'stop'}]}));
 const bridge=new RelayBridge({...f.profile,analysisProtocol:'chat-completions'}),chosen=[],control={model:'model-a',onModelSelected:async m=>chosen.push(m)};
 const value=await bridge.analyzeImages(f.files,'Only observed features.',control),call=f.calls.find(c=>c.method==='POST'),body=JSON.parse(call.body);
 assert.equal(call.url,'/v1/chat/completions');assert.equal(value.summary,'chat');assert.equal(control.resolvedModel,null);assert.deepEqual(chosen,[null]);assert.equal(body.messages[0].role,'system');assert.equal(body.messages[1].content.filter(c=>c.type==='image_url').length,3);assert.equal(body.messages[1].content[3].text,'Only observed features.');
});

test('Responses generation has one paid request, forced image tool, ordered context and truthful engine receipt',async t=>{
 const f=await fixture(t,(call,res)=>json(res,{model:'model-a',status:'completed',output:[{type:'image_generation_call',status:'completed',model:'image-engine-actual',result:b64}]}));
 const bridge=new RelayBridge({...f.profile,imageModel:'image-engine-requested'}),events=[],selection=[];bridge.on('notification',(method,params)=>events.push({method,params}));
 const job={model:'model-a',onModelSelected:async m=>selection.push(m)};await bridge.begin(job,'Edit image one only.',f.files[0],f.files[1],[f.files[2]]);
 const posts=f.calls.filter(c=>c.method==='POST'),body=JSON.parse(posts[0].body),completed=events.find(e=>e.method==='item/completed');
 assert.equal(posts.length,1);assert.equal(posts[0].url,'/v1/responses');assert.deepEqual(body.tools,[{type:'image_generation',model:'image-engine-requested'}]);assert.deepEqual(body.tool_choice,{type:'image_generation'});assert.equal(body.input[0].content.filter(c=>c.type==='input_image').length,3);
 assert.deepEqual(selection,['model-a']);assert.equal(job.resolvedModel,'model-a');assert.ok(job.threadId.startsWith('relay-'));assert.ok(job.turnId.startsWith('relay-'));assert.equal(completed.params.item.result,b64);assert.equal(completed.params.item.model,'image-engine-actual');assert.equal(events.at(-1).params.turn.status,'completed');
});

test('Images edits uploads all actual files once and does not invent a resolved main or image model',async t=>{
 const f=await fixture(t,(call,res)=>json(res,{data:[{b64_json:b64}]})),bridge=new RelayBridge({...f.profile,imageProtocol:'images-edits'}),events=[];
 bridge.on('notification',(m,p)=>events.push({m,p}));const job={model:'model-b'};await bridge.begin(job,'Retain detail.',f.files[0],f.files[1],[f.files[2]]);
 const post=f.calls.find(c=>c.method==='POST'),body=post.body.toString('latin1');assert.equal(post.url,'/v1/images/edits');assert.match(post.headers['content-type'],/^multipart\/form-data; boundary=/);assert.equal((body.match(/name="image\[\]"/g)||[]).length,3);assert.ok(body.indexOf('image-1.png')<body.indexOf('image-2.png')&&body.indexOf('image-2.png')<body.indexOf('image-3.png'));assert.match(body,/name="model"\r\n\r\nmodel-b/);assert.match(body,/name="n"\r\n\r\n1/);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
 assert.equal(job.resolvedModel,null);assert.equal(events.find(e=>e.m==='item/completed').p.item.model,undefined);
});

test('model absence, unavailability and a mismatching response never select a fallback',async t=>{
 const f=await fixture(t,(call,res)=>json(res,{model:'model-b',output:[{type:'image_generation_call',result:b64}]})),job={model:'model-a'};
 await assert.rejects(()=>new RelayBridge({...f.profile,defaultModel:null}).begin({},'edit',f.files[0]),e=>e.code==='RELAY_MODEL_REQUIRED');
 await assert.rejects(()=>f.bridge.begin({model:'not-listed'},'edit',f.files[0]),e=>e.code==='RELAY_MODEL_UNAVAILABLE');assert.equal(f.calls.filter(c=>c.method==='POST').length,0);
 const events=[];f.bridge.on('notification',(m,p)=>events.push({m,p}));await assert.rejects(()=>f.bridge.begin(job,'edit',f.files[0]),e=>e.code==='RELAY_MODEL_MISMATCH');assert.equal(f.calls.filter(c=>c.method==='POST').length,1);assert.equal(events.filter(e=>e.m==='item/completed').length,0);
});

test('provider errors and transport exceptions never expose keys or arbitrary upstream text and never retry',async t=>{
 const f=await fixture(t,(call,res)=>json(res,{error:{message:'echo '+f.profile.apiKey,code:f.profile.apiKey}},403,{'x-request-id':'request-safe-123'}));
 await assert.rejects(()=>f.bridge.begin({model:'model-a'},'edit',f.files[0]),e=>{assert.equal(e.status,403);assert.equal(e.providerCode,null);assert.equal(e.requestId,'request-safe-123');assert.doesNotMatch(e.message,/relay-private-token|echo/);return true;});assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
 const network=new RelayBridge(f.profile,{fetchImpl:async()=>{throw Error('network says '+f.profile.apiKey);}});await assert.rejects(()=>network.models(),e=>e.code==='RELAY_NETWORK_ERROR'&&!e.message.includes(f.profile.apiKey));
});

test('HTTP 403 quota response gives allocation guidance instead of a Key-permission diagnosis and never retries',async t=>{
 const f=await fixture(t,(call,res)=>json(res,{error:{message:'private upstream response',code:'insufficient_quota'}},403));
 await assert.rejects(()=>f.bridge.begin({model:'model-a'},'edit',f.files[0]),e=>{assert.equal(e.status,403);assert.equal(e.providerCode,'insufficient_quota');assert.match(e.message,/配额不足/);assert.doesNotMatch(e.message,/Key 权限|private upstream/);return true;});
 assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
});

test('cancel interrupts an in-flight image request and emits no successful image receipt',async t=>{
 let reached;const started=new Promise(r=>reached=r),f=await fixture(t,async()=>{reached();}),events=[];f.bridge.on('notification',(m,p)=>events.push({m,p}));const job={model:'model-a'},pending=f.bridge.begin(job,'edit',f.files[0]);await started;await f.bridge.cancel(job);
 await assert.rejects(()=>pending,e=>e.code==='RELAY_CANCELLED');assert.equal(job.cancelled,true);assert.equal(events.filter(e=>e.m==='item/completed'||e.m==='turn/completed').length,0);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
});

test('redirects never forward a bearer key to another origin',async t=>{
 let forwarded=0;const target=http.createServer((req,res)=>{forwarded++;json(res,{data:[]});});await new Promise(r=>target.listen(0,'127.0.0.1',r));t.after(async()=>{target.closeAllConnections();await new Promise(r=>target.close(r));});
 const f=await fixture(t,(call,res)=>{res.writeHead(307,{Location:'http://127.0.0.1:'+target.address().port+'/capture'});res.end();});await assert.rejects(()=>f.bridge.begin({model:'model-a'},'edit',f.files[0]),e=>e.code==='RELAY_NETWORK_ERROR');assert.equal(forwarded,0);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
});

test('text-only, multiple, unfinished and invalid image responses cannot become a fake success',async t=>{
 const cases=[{output:[{type:'message',content:[{type:'output_text',text:'done'}]}]},{output:[{type:'image_generation_call',result:b64},{type:'image_generation_call',result:b64}]},{status:'incomplete',output:[{type:'image_generation_call',result:b64}]},{output:[{type:'image_generation_call',status:'failed',result:b64}]},{output:[{type:'image_generation_call',result:Buffer.from('<html>not an image</html>').toString('base64')}]},{output:[{type:'image_generation_call',result:'https://example.invalid/image.png'}]}];
 for(const response of cases){const f=await fixture(t,(call,res)=>json(res,response)),events=[];f.bridge.on('notification',(m,p)=>events.push({m,p}));await assert.rejects(()=>f.bridge.begin({model:'model-a'},'edit',f.files[0]));assert.equal(events.filter(e=>e.m==='item/completed'||e.m==='turn/completed').length,0);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);}
});

test('all inputs are required and malformed endpoint credentials cannot enter the transport',async t=>{
 const f=await fixture(t);await assert.rejects(()=>f.bridge.analyzeImages([], 'inspect'));await assert.rejects(()=>f.bridge.analyzeImages(Array(17).fill(f.files[0]),'inspect'));await assert.rejects(()=>f.bridge.begin({model:'model-a'},'edit',f.files[0],null,Array(11).fill(f.files[0])));assert.equal(f.calls.filter(c=>c.method==='POST').length,0);
 for(const baseUrl of ['https://user:password@relay.invalid/v1','https://relay.invalid/v1?api_key=key','https://relay.invalid/v1#key'])assert.throws(()=>new RelayBridge({...f.profile,baseUrl}));assert.throws(()=>new RelayBridge({...f.profile,apiKey:'bad\nheader'}));
});

test('HTTP 401 names this relay binding, and truncated analysis is not accepted as complete JSON',async t=>{
 const unauthorized=await fixture(t,(call,res)=>json(res,{error:{code:'invalid_api_key',message:'never forward upstream text'}},401));
 await assert.rejects(()=>unauthorized.bridge.begin({model:'model-a'},'edit',unauthorized.files[0]),e=>e.status===401&&/本套中转连接的地址与 Key/.test(e.message)&&!e.message.includes('ChatGPT'));
 const f=await fixture(t,(call,res)=>json(res,{model:'model-a',choices:[{message:{content:'{"summary":"valid but incomplete finish"}'},finish_reason:'length'}]}));
 await assert.rejects(()=>new RelayBridge({...f.profile,analysisProtocol:'chat-completions'}).analyzeImages([f.files[0]],'inspect',{model:'model-a'}),/分析未完成/);
});
