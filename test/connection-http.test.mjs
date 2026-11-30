import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import sharp from 'sharp';
import {deskFixture} from './helpers/desk-fixture.mjs';

const keyA='fixture-only-relay-A',keyB='fixture-only-relay-B';
const png=await sharp({create:{width:100,height:120,channels:3,background:'#8a738b'}}).png().toBuffer();
function send(res,value,status=200){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));}
async function fixture(t,{hold=false}={}){
 const calls=[],waiting=[];
 const server=http.createServer(async(req,res)=>{const parts=[];for await(const p of req)parts.push(p);const call={url:req.url,authorization:req.headers.authorization,body:Buffer.concat(parts).toString('utf8')};calls.push(call);
  if(req.url==='/v1/models')return send(res,{data:[{id:'relay-model'}]});
  if(req.url!=='/v1/responses')return send(res,{error:{code:'not_found'}},404);
  const body=JSON.parse(call.body);assert.equal(body.model,'relay-model');
  const finish=()=>send(res,{model:'relay-model',status:'completed',output:[{type:'image_generation_call',status:'completed',result:png.toString('base64'),model:'fixture-image-engine'}]});
  if(hold)waiting.push(finish);else finish();
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const f=await deskFixture({allowLoopbackConnections:true});
 t.after(async()=>{waiting.splice(0).forEach(fn=>fn());await f.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
 const baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
 const save=async(name,apiKey)=>{const result=await f.ok('/api/connections/save',{name,baseUrl,apiKey,analysisProtocol:'responses',imageProtocol:'responses',defaultModel:'relay-model'});return result.connection;};
 return {...f,calls,waiting,save,baseUrl};
}
async function waitJob(f,id){for(let i=0;i<400;i++){const job=await f.ok('/api/jobs/'+id);if(!['preparing','generating','cancelling'].includes(job.status))return job;await new Promise(r=>setTimeout(r,20));}throw Error('Mock job did not finish');}
async function start(f,source){return f.ok('/api/jobs',{source,operation:'face',style:'natural',model:'relay-model',task:{autoTarget:false}});}

test('HTTP settings keep official login separate and send same-address jobs through their own keys with safe receipts',async t=>{
 const f=await fixture(t),source=await f.source();
 assert.equal((await f.ok('/api/connections')).selectedId,'official');
 const a=await f.save('Relay A',keyA),b=await f.save('Relay B',keyB);
 const officialFile=path.join(path.dirname(f.app.connections.directory),'codex','auth.json');await writeFile(officialFile,'fixture-official-login-remains-independent');
 for(const profile of [a,b]){
  await f.ok('/api/connections/select',{id:profile.id});
  const models=await f.ok('/api/models');assert.equal(models.connection.bindingId,profile.bindingId);assert.deepEqual(models.models.map(m=>m.id),['relay-model']);
  const job=await waitJob(f,(await start(f,source)).id);assert.equal(job.status,'done',job.message);assert.equal(job.account.kind,'relay');assert.equal(job.account.bindingId,profile.bindingId);assert.equal(job.account.email,'');assert.equal(job.resolvedModel,'relay-model');
  const workflow=await f.ok('/api/workflows/'+job.workflowId),generated=workflow.steps.find(s=>s.id==='generate');assert.equal(generated.output.reportedImageEngine,'fixture-image-engine');assert.equal(generated.output.account.bindingId,profile.bindingId);
  for(const value of [models,job,workflow,await f.ok('/api/server/status'),await f.ok('/api/connections')]){assert.ok(!JSON.stringify(value).includes(keyA));assert.ok(!JSON.stringify(value).includes(keyB));}
 }
 assert.deepEqual(f.calls.filter(c=>c.url==='/v1/responses').map(c=>c.authorization),['Bearer '+keyA,'Bearer '+keyB]);assert.equal(f.bridge.images.length,0);
 await f.ok('/api/connections/select',{id:'official'});const official=await f.ok('/api/models');assert.equal(official.connection.kind,'official');assert.equal(official.models[0].id,'test-model');assert.equal(await readFile(officialFile,'utf8'),'fixture-official-login-remains-independent');
});

test('changing a key blocks old AI retry before mutation while compose-only remains local',async t=>{
 const f=await fixture(t),source=await f.source(),a=await f.save('A',keyA);await f.ok('/api/connections/select',{id:a.id});
 const job=await waitJob(f,(await start(f,source)).id);assert.equal(job.status,'done');
 const old=await f.ok('/api/workflows/'+job.workflowId),changed=await f.ok('/api/connections/save',{id:a.id,apiKey:keyB});assert.notEqual(changed.connection.bindingId,a.bindingId);
 const rejected=await f.raw('/api/workflows/'+job.workflowId+'/retry',{revision:old.revision,step:'generate'});assert.equal(rejected.status,409);assert.match(rejected.data.error,/连接|Key/);
 const retained=await f.ok('/api/workflows/'+job.workflowId);assert.equal(retained.revision,old.revision);assert.equal(retained.steps.find(s=>s.id==='generate').attempts.length,1);
 await f.ok('/api/workflows/'+job.workflowId+'/retry',{revision:retained.revision,step:'compose'});assert.equal((await waitJob(f,job.id)).status,'done');assert.equal(f.calls.filter(c=>c.url==='/v1/responses').length,1);
 await f.restart();const restored=await f.ok('/api/connections');assert.equal(restored.selectedId,a.id);assert.equal(restored.connections[0].bindingId,changed.connection.bindingId);assert.ok(!JSON.stringify(restored).includes(keyB));
});

test('active work prevents connection edits, switches and probes and never reroutes the in-flight request',async t=>{
 const f=await fixture(t,{hold:true}),source=await f.source(),a=await f.save('A',keyA),b=await f.save('B',keyB);await f.ok('/api/connections/select',{id:a.id});
 const job=await start(f,source);for(let i=0;i<200&&!f.waiting.length;i++)await new Promise(r=>setTimeout(r,10));assert.equal(f.waiting.length,1);
 for(const [action,input]of [['select',{id:b.id}],['save',{id:a.id,apiKey:keyB}],['remove',{id:b.id}],['test',{id:b.id}]]){const reply=await f.raw('/api/connections/'+action,input);assert.equal(reply.status,409,action);}
 assert.equal((await f.ok('/api/connections')).selectedId,a.id);f.waiting.shift()();const done=await waitJob(f,job.id);assert.equal(done.status,'done');assert.equal(done.account.bindingId,a.bindingId);assert.equal(f.calls.filter(c=>c.url==='/v1/responses')[0].authorization,'Bearer '+keyA);
});

test('connection settings use origin and CSRF protection and probing never generates an image',async t=>{
 const f=await fixture(t),a=await f.save('A',keyA);
 const denied=await fetch(f.origin+'/api/connections/select',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:a.id})});assert.equal(denied.status,403);
 const probe=await f.ok('/api/connections/test',{id:a.id});assert.equal(probe.ok,true);assert.equal((await f.ok('/api/connections')).selectedId,'official');assert.equal(f.calls.filter(c=>c.url==='/v1/responses').length,0);assert.equal(f.bridge.images.length,0);
 const missing=await f.raw('/api/connections/test',{id:'00000000-0000-4000-8000-000000000000'});assert.equal(missing.status,404);
});

test('same-model submissions from a stale displayed binding are rejected before any upstream AI call',async t=>{
 const f=await fixture(t),source=await f.source(),a=await f.save('A',keyA),b=await f.save('B',keyB);
 await f.ok('/api/connections/select',{id:a.id});const tabA=(await f.ok('/api/models')).connection;
 await f.ok('/api/connections/select',{id:b.id});
 const stale=await f.raw('/api/jobs',{source,operation:'face',style:'natural',model:'relay-model',connection:tabA,task:{autoTarget:false}});assert.equal(stale.status,409);assert.equal(f.calls.filter(c=>c.url==='/v1/responses').length,0);
 const tabB=(await f.ok('/api/models')).connection;
 const job=await f.ok('/api/jobs',{source,operation:'face',style:'natural',model:'relay-model',connection:tabB,task:{autoTarget:false}});assert.equal((await waitJob(f,job.id)).status,'done');
 await f.ok('/api/connections/save',{id:b.id,apiKey:'fixture-only-relay-B-rotated'});
 const rotated=await f.raw('/api/jobs',{source,operation:'face',style:'natural',model:'relay-model',connection:tabB,task:{autoTarget:false}});assert.equal(rotated.status,409);assert.equal(f.calls.filter(c=>c.url==='/v1/responses').length,1);assert.equal(f.bridge.images.length,0);
});
