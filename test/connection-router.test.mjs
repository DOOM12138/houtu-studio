import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';import {tmpdir} from 'node:os';
import {ConnectionStore} from '../backend/connections.mjs';
import {ConnectionRouter} from '../backend/connection-router.mjs';

class Adapter extends EventEmitter{
 constructor(label){super();this.label=label;this.calls=[];this.owner={id:randomUUID(),email:'official@fixture.invalid',plan:'plus'};this.home='/fixture-official-home';}
 async account(){this.calls.push('account');return {email:this.owner.email,plan:this.owner.plan};}
 capture(control){if(control.account&&control.account.email!==this.owner.email)throw Error('Official account mismatch');control.account={...this.owner};return control.account;}
 async models(){this.calls.push('models');return [{id:'shared-model',name:this.label}];}
 async begin(job){this.calls.push(['begin',job.account]);job.threadId=this.label+'-thread';job.turnId='turn';}
 async critique(a,b,c,d,control){this.calls.push(['critique',control.account]);return {source:this.label};}
 async analyzeImages(a,b,control){this.calls.push(['analyzeImages',control.account]);return {source:this.label};}
 async cancel(control){this.calls.push(['cancel',control.threadId]);}
 async login(){this.calls.push('login');return {authUrl:'https://auth.openai.com/fixture'};}
 async logout(){this.calls.push('logout');}
 async stop(){this.calls.push('stop');}
 imageRuntimeStatus(){return {ready:true,checked:true,component:this.label};}
}
async function fixture(t){const directory=await mkdtemp(path.join(tmpdir(),'houtu-router-'));t.after(()=>rm(directory,{recursive:true,force:true}));const store=new ConnectionStore(directory);await store.load();const official=new Adapter('official'),adapters=[];const router=new ConnectionRouter({official,store,relayFactory:profile=>{const adapter=new Adapter(profile.id+':'+profile.bindingId);adapter.profile=profile;adapters.push(adapter);return adapter;}});t.after(()=>router.stop());return {store,official,router,adapters};}
const config=(name='Relay',apiKey='fixture-key-not-real')=>({name,apiKey,baseUrl:'https://relay.fixture.invalid/v1',analysisProtocol:'responses',imageProtocol:'responses'});
test('default route preserves official account shape and official login is independent of selected relay',async t=>{
 const {store,official,router,adapters}=await fixture(t);assert.deepEqual(await router.account(),{email:official.owner.email,plan:'plus'});const control={};assert.deepEqual(router.capture(control),official.owner);await router.begin(control);assert.equal(official.calls.filter(c=>Array.isArray(c)&&c[0]==='begin').length,1);
 const relay=await store.save(config());await store.select(relay.id);const account=await router.account();assert.equal(account.kind,'relay');assert.equal(account.bindingId,relay.bindingId);assert.equal(account.email,'');assert.equal('apiKey'in account,false);await router.login();await router.logout();assert.equal(store.view().selectedId,relay.id);assert.ok(official.calls.includes('login'));assert.ok(official.calls.includes('logout'));assert.equal(adapters[0].calls.includes('login'),false);assert.equal(router.connection().kind,'relay');assert.equal('apiKey'in router.connection(),false);
});
test('same model ID resolves through selected connection without sharing its Key or model cache',async t=>{
 const {store,router,adapters,official}=await fixture(t),a=await store.save(config('A','fixture-a')),b=await store.save(config('B','fixture-b'));
 await store.select(a.id);const first=await router.models();await store.select(b.id);const second=await router.models();assert.equal(first[0].id,second[0].id);assert.notEqual(first[0].name,second[0].name);assert.equal(adapters[0].profile.apiKey,'fixture-a');assert.equal(adapters[1].profile.apiKey,'fixture-b');assert.equal(official.calls.includes('models'),false);
});
test('official clients without a model-list method retain the legacy empty-list behavior',async t=>{
 const {router,official,store}=await fixture(t);official.models=undefined;assert.deepEqual(await router.models(),[]);const relay=await store.save(config());await store.select(relay.id);assert.equal((await router.models())[0].id,'shared-model');
});
test('controls cannot be rebound by changing connection, secret revision or official identity',async t=>{
 const {store,router,official}=await fixture(t),a=await store.save(config()),b=await store.save(config('B','fixture-b'));const original={};router.capture(original);
 await store.select(a.id);await assert.rejects(()=>router.begin(original),/连接|版本/);const relayControl={};router.capture(relayControl);await store.select(b.id);await assert.rejects(()=>router.begin(relayControl),/连接|版本/);
 await store.select(a.id);const revised=await store.save({id:a.id,apiKey:'rotated-fixture-key'});assert.notEqual(revised.bindingId,a.bindingId);await assert.rejects(()=>router.begin(relayControl),/连接|版本/);
 await store.select('official');const imported={account:{...official.owner,id:randomUUID()}};router.capture(imported);assert.equal(imported.account.id,official.owner.id);const current={};router.capture(current);official.owner={...official.owner,id:randomUUID(),email:'other-official@fixture.invalid'};await assert.rejects(()=>router.begin(current),/连接|版本|mismatch/);await assert.rejects(()=>router.begin({account:{unrecognized:'history'}}),/连接|版本/);
});
test('cancel uses captured adapter or original thread even after another connection is selected',async t=>{
 const {store,router,adapters}=await fixture(t),a=await store.save(config('A')),b=await store.save(config('B','fixture-b'));await store.select(a.id);const control={};await router.begin(control);const thread=control.threadId;await store.select(b.id);await router.models();await router.cancel(control);await router.cancel({threadId:thread});assert.equal(adapters[0].calls.filter(c=>Array.isArray(c)&&c[0]==='cancel').length,2);assert.equal(adapters[1].calls.filter(c=>Array.isArray(c)&&c[0]==='cancel').length,0);
});
test('all analysis paths and original notification events stay on the captured source with no fallback',async t=>{
 const {store,router,adapters,official}=await fixture(t),relay=await store.save(config());await store.select(relay.id);const control={};assert.deepEqual(await router.critique('input',null,'instructions',[],control),{source:adapters[0].label});assert.equal(control.account.bindingId,relay.bindingId);assert.deepEqual(await router.analyzeImages(['input'],'instructions',{}),{source:adapters[0].label});
 const events=[];router.on('notification',(...args)=>events.push(args));adapters[0].emit('notification','turn/completed',{threadId:'fixture'});official.emit('notification','account/login/completed',{success:true});assert.equal(events.length,2);
 adapters[0].models=async()=>{throw Error('Synthetic relay unavailable');};await assert.rejects(()=>router.models(),/unavailable/);assert.equal(official.calls.includes('models'),false);
});
