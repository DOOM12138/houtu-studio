import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server.mjs';

const fakeKey='fixture-only-independent-relay-key';
class SignedOutBridge extends EventEmitter {
  loginCalls=0;modelCalls=0;
  constructor(unavailable){super();this.unavailable=unavailable;}
  async account(){if(this.unavailable)throw Error('Fixture official client unavailable');return null;}
  async models(){this.modelCalls++;throw Error('Official models must not be read for a relay');}
  async login(){this.loginCalls++;return {authUrl:'https://auth.openai.com/fixture-pending-login'};}
  async stop(){}
}
async function fixture(t,{unavailable=false}={}){
  const scratch=fileURLToPath(new URL('../tmp/',import.meta.url));await mkdir(scratch,{recursive:true});
  const directory=await mkdtemp(path.join(scratch,'independent-relay-auth-'));
  const official=new SignedOutBridge(unavailable),calls=[];let app;
  const relay=http.createServer((req,res)=>{
    calls.push({url:req.url,authorization:req.headers.authorization,method:req.method});
    res.writeHead(req.url==='/v1/models'?200:404,{'Content-Type':'application/json'});
    res.end(JSON.stringify(req.url==='/v1/models'?{data:[{id:'fixture-relay-model'}]}:{error:'Unexpected fixture request'}));
  });
  t.after(async()=>{
    try{if(app)await app.close();}finally{
      relay.closeAllConnections();await new Promise(resolve=>relay.close(resolve));
      assert.ok(path.resolve(directory).startsWith(path.resolve(scratch)+path.sep));
      await rm(directory,{recursive:true,force:true});
    }
  });
  await new Promise(resolve=>relay.listen(0,'127.0.0.1',resolve));
  app=await createApp({directory,bridge:official,allowLoopbackConnections:true,automaticUpdateChecks:false,
    platform:{async close(){},async search(){return {results:[]};}},agentSearch:async()=>[],
    agentCharacterLookup:async()=>({status:'no-match'}),
    agentHardware:{snapshot:async()=>({platform:'linux',arch:'x64',gpus:[],ramBytes:3e9,freeRamBytes:1e9})}});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+app.server.address().port;
  const csrf=(await(await fetch(origin+'/api/health')).json()).csrf;
  const request=async(route,body)=>{
    const response=await fetch(origin+route,{signal:AbortSignal.timeout(4000),...(body===undefined?{}:{method:'POST',
      headers:{'Content-Type':'application/json',Origin:origin,'X-Paint-CSRF':csrf},body:JSON.stringify(body)})});
    assert.equal(response.status,200,route+' must be available independently of official login');
    return response.json();
  };
  const save=async(name='Independent relay')=>(await request('/api/connections/save',{name,
    baseUrl:'http://127.0.0.1:'+relay.address().port+'/v1',apiKey:fakeKey,
    analysisProtocol:'responses',imageProtocol:'responses',defaultModel:'fixture-relay-model'})).connection;
  return {official,calls,request,save};
}
function assertRelayOnly(f){
  assert.ok(f.calls.length>0);
  for(const call of f.calls){assert.equal(call.url,'/v1/models');assert.equal(call.method,'GET');assert.equal(call.authorization,'Bearer '+fakeKey);}
  assert.equal(f.official.modelCalls,0);
}

for(const unavailable of [false,true])test('relay configuration and models work with official client '+(unavailable?'unavailable':'signed out'),{timeout:15000},async t=>{
  const f=await fixture(t,{unavailable}),initial=await f.request('/api/state');
  assert.equal(initial.account,null);assert.equal(initial.loginPending,false);
  assert.equal((await f.request('/api/connections')).selectedId,'official');
  const profile=await f.save();await f.request('/api/connections/select',{id:profile.id});
  const models=await f.request('/api/models');
  assert.equal(models.signedIn,true);assert.equal(models.connection.kind,'relay');
  assert.equal(models.connection.bindingId,profile.bindingId);
  assert.deepEqual(models.models.map(model=>model.id),['fixture-relay-model']);
  const state=await f.request('/api/state');assert.equal(state.officialAccount,null);assert.equal(state.loginPending,false);
  assert.equal(f.official.loginCalls,0);assertRelayOnly(f);
});

test('pending official login is visible but does not make connection settings busy',{timeout:15000},async t=>{
  const f=await fixture(t);await f.request('/api/login',{});
  assert.equal((await f.request('/api/state')).loginPending,true);
  assert.equal((await f.request('/api/connections')).busy,false);
  assert.equal(f.official.loginCalls,1);assert.equal(f.calls.length,0);
});

test('pending official login permits relay save, select, edit and model probe',{timeout:15000},async t=>{
  const f=await fixture(t);await f.request('/api/login',{});
  const a=await f.save('Relay A'),b=await f.save('Relay B');
  await f.request('/api/connections/select',{id:a.id});
  await f.request('/api/connections/save',{id:a.id,name:'Relay A edited'});
  const probe=await f.request('/api/connections/test',{id:b.id});
  assert.equal(probe.ok,true);assert.equal(probe.connection.bindingId,b.bindingId);
  assert.deepEqual(probe.models.map(model=>model.id),['fixture-relay-model']);
  assert.equal((await f.request('/api/connections')).selectedId,a.id);
  await f.request('/api/connections/select',{id:b.id});
  const models=await f.request('/api/models');assert.equal(models.connection.bindingId,b.bindingId);
  assert.deepEqual(models.models.map(model=>model.id),['fixture-relay-model']);
  await f.request('/api/connections/remove',{id:a.id});
  assert.equal((await f.request('/api/connections')).busy,false);
  assert.equal((await f.request('/api/state')).loginPending,true);
  assert.equal(f.official.loginCalls,1);assertRelayOnly(f);
});
