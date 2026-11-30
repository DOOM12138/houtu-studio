import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {ConnectionStore,connectionBaseUrl} from '../backend/connections.mjs';
import {AccountLedger,accountSnapshot,trackedBridge} from '../backend/accounts.mjs';

const values=(extra={})=>({name:'Fixture relay',baseUrl:'https://relay.fixture.invalid/v1/',apiKey:'fixture-key-only-not-real',analysisProtocol:'responses',imageProtocol:'responses',...extra});
async function fixture(t){const directory=await mkdtemp(path.join(tmpdir(),'houtu-connections-'));t.after(()=>rm(directory,{recursive:true,force:true}));const store=new ConnectionStore(directory);await store.load();return {store,directory};}
test('connection profiles persist separately from official login and expose no API Key material',async t=>{
 const {store,directory}=await fixture(t);assert.deepEqual(store.view(),{selectedId:'official',connections:[]});assert.equal(store.current(),null);
 const saved=await store.save(values());assert.equal(saved.baseUrl,'https://relay.fixture.invalid/v1');assert.equal(saved.hasKey,true);assert.equal(saved.defaultModel,null);assert.equal(saved.imageModel,null);assert.equal(JSON.stringify(saved).includes('fixture-key-only'),false);assert.equal('apiKey'in saved,false);
 await store.select(saved.id);const copy=store.current();assert.equal(copy.apiKey,'fixture-key-only-not-real');copy.apiKey='must-not-mutate';assert.equal(store.current().apiKey,'fixture-key-only-not-real');
 assert.equal(store.get(saved.id).apiKey,'fixture-key-only-not-real');assert.equal(store.get('official'),null);
 const reopened=new ConnectionStore(directory);await reopened.load();assert.deepEqual(reopened.view(),store.view());assert.equal(reopened.current().apiKey,'fixture-key-only-not-real');
 const contents=JSON.parse(await readFile(path.join(directory,'connections','credentials.json'),'utf8'));assert.equal(contents.connections[0].apiKey,'fixture-key-only-not-real');if(process.platform!=='win32')assert.equal((await stat(reopened.file)).mode&0o777,0o600);
});
test('only execution changes rotate binding; empty edit key retains secret and same URL allows distinct keys',async t=>{
 const {store}=await fixture(t),first=await store.save(values());const renamed=await store.save({id:first.id,name:'Renamed',apiKey:''});assert.equal(renamed.bindingId,first.bindingId);assert.equal(store.get(first.id).apiKey,'fixture-key-only-not-real');
 let previous=renamed;for(const change of [{defaultModel:'fixture-model'},{imageModel:'fixture-image'},{analysisProtocol:'chat-completions'},{imageProtocol:'images-edits'},{baseUrl:'https://other.fixture.invalid/v1'},{apiKey:'different-fixture-key'}]){const next=await store.save({id:first.id,...change});assert.notEqual(next.bindingId,previous.bindingId);previous=next;}
 const another=await store.save(values({apiKey:'second-fixture-key'}));assert.notEqual(another.id,first.id);assert.notEqual(another.bindingId,first.bindingId);assert.equal(store.view().connections.length,2);
 await assert.rejects(()=>store.save(values({apiKey:''})),/Key/);await assert.rejects(()=>store.save({id:first.id,apiKey:'bad\nkey'}),/Key/);await assert.rejects(()=>store.save({id:first.id,apiKey:' '.repeat(10)}),/Key/);
});
test('selection and deletion never silently fall back and writes serialize without losing independent profiles',async t=>{
 const {store,directory}=await fixture(t);const profiles=await Promise.all(Array.from({length:6},(_,i)=>store.save(values({name:'Relay '+i,apiKey:'fixture-key-'+i}))));assert.equal(store.view().connections.length,6);
 await store.select(profiles[0].id);await assert.rejects(()=>store.remove(profiles[0].id),/切换/);assert.equal(store.view().selectedId,profiles[0].id);await assert.rejects(()=>store.select(randomUUID()),/不存在/);assert.equal(store.view().selectedId,profiles[0].id);
 await store.select('official');await store.remove(profiles[0].id);assert.equal(store.current(),null);assert.equal(store.get(profiles[0].id),null);const reopened=new ConnectionStore(directory);await reopened.load();assert.equal(reopened.view().connections.length,5);
});
test('URL validation rejects credential URLs, query/fragment and non-explicit local HTTP',async t=>{
 const {store}=await fixture(t);for(const baseUrl of ['http://relay.fixture.invalid/v1','http://127.0.0.1:9000/v1','https://user:password@relay.fixture.invalid','https://relay.fixture.invalid/?key=secret','https://relay.fixture.invalid/?','https://relay.fixture.invalid/#','file:///secret','javascript:alert(1)'])await assert.rejects(()=>store.save(values({baseUrl})),/地址|HTTPS/);
 assert.equal(connectionBaseUrl('https://RELAY.fixture.invalid/v1///'),'https://relay.fixture.invalid/v1');assert.equal(connectionBaseUrl('http://127.0.0.1:9000/v1/',{allowLoopback:true}),'http://127.0.0.1:9000/v1');assert.throws(()=>connectionBaseUrl('http://localhost:9000/v1',{allowLoopback:true}),/HTTPS/);
});
test('malformed private storage fails closed without including private content in its error',async t=>{
 const {store,directory}=await fixture(t);const marker='PRIVATE-CREDENTIAL-MARKER';await writeFile(store.file,'{'+marker);await assert.rejects(()=>new ConnectionStore(directory).load(),error=>!error.message.includes(marker)&&/无法读取/.test(error.message));
 await writeFile(store.file,JSON.stringify({schemaVersion:1,selectedId:randomUUID(),connections:[]}));await assert.rejects(()=>new ConnectionStore(directory).load(),/无法读取/);
});
test('saved model IDs match request normalization and API Keys cannot leak through a URL path',async t=>{
 const {store}=await fixture(t);for(const model of ['invalid!model','nonascii模型','with space','x'.repeat(129)])for(const key of ['defaultModel','imageModel'])await assert.rejects(()=>store.save(values({[key]:model})),/模型标识/);
 const accepted=await store.save(values({defaultModel:'vendor/model-1.2:preview',imageModel:'image-model'}));assert.equal(accepted.defaultModel,'vendor/model-1.2:preview');
 const apiKey='fixture/private+url-key';for(const segment of [apiKey,encodeURIComponent(apiKey)])await assert.rejects(()=>store.save(values({apiKey,baseUrl:'https://relay.fixture.invalid/'+segment+'/v1'})),error=>/地址不能包含/.test(error.message)&&!error.message.includes(apiKey)&&!error.message.includes(encodeURIComponent(apiKey)));
 assert.equal(store.view().connections.length,1);
});
test('safe relay snapshots are typed while the official ledger and tracked bridge reject relay identities',async t=>{
 const {directory}=await fixture(t),official={id:randomUUID(),email:'official@fixture.invalid',plan:'plus'},profile={id:randomUUID(),kind:'relay',connectionId:randomUUID(),bindingId:null,label:'Relay',baseUrl:'https://relay.fixture.invalid/v1',analysisProtocol:'responses',imageProtocol:'images-edits',apiKey:'never-snapshot-this'};profile.bindingId=profile.id;
 const snapshot=accountSnapshot(profile);assert.equal(snapshot.kind,'relay');assert.equal(snapshot.email,'');assert.equal(snapshot.plan,'api');assert.equal('apiKey'in snapshot,false);assert.deepEqual(accountSnapshot({...official,accessToken:'never-snapshot-this'}),official);assert.equal(accountSnapshot({...profile,bindingId:randomUUID()}),null);
 const ledger=new AccountLedger(directory);await ledger.load();const raw={async account(){return {email:official.email,plan:'plus'};},async begin(){throw Error('Should never dispatch');}},bridge=trackedBridge(raw,ledger);await bridge.account();assert.throws(()=>bridge.capture({account:snapshot}),/连接/);assert.throws(()=>bridge.capture({account:{unexpected:'invalid-history'}}),/连接/);
 assert.equal(await ledger.observe(profile),null);assert.equal(ledger.current().status,'unknown');assert.equal(ledger.records().length,1);
});
