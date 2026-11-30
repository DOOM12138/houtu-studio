// Real Agent authorization methods with saved workflow identities; adapters are isolated spies, never paid providers.
import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';import {mkdtemp,rm} from 'node:fs/promises';import path from 'node:path';import {tmpdir} from 'node:os';
import {ConnectionStore} from '../backend/connections.mjs';import {ConnectionRouter} from '../backend/connection-router.mjs';import {WorkflowStore} from '../backend/workflows.mjs';import {RetouchAgents} from '../backend/retouch-agents.mjs';import {agentOptions,agentSteps} from '../public/retouch-agent-options.js';
async function fixture(t,role){
 const directory=await mkdtemp(path.join(tmpdir(),'houtu-agent-binding-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const store=new ConnectionStore(directory);await store.load();const profiles=[];for(const name of ['A','B'])profiles.push(await store.save({name,baseUrl:'https://relay.fixture.invalid/v1',apiKey:'fixture-agent-key-'+name,analysisProtocol:'responses',imageProtocol:'responses'}));
 const counts={analysis:0,images:0};const official=new EventEmitter();official.stop=async()=>{};
 const router=new ConnectionRouter({official,store,relayFactory:()=>{const adapter=new EventEmitter();adapter.analyzeImages=async()=>{counts.analysis++;throw Error('Unexpected billed analysis');};adapter.begin=async()=>{counts.images++;throw Error('Unexpected billed image');};adapter.stop=async()=>{};return adapter;}});t.after(()=>router.stop());
 await store.select(profiles[0].id);const prior=router.capture({});const workflows=new WorkflowStore(directory);await workflows.load();const created=await workflows.create({kind:'retouch-agent',name:'Saved identity fixture'});
 const config=agentOptions({mode:'manual',provider:'chatgpt',tasks:['portrait'],autoSearch:false,quality:false,planningModel:'shared-model',generationModel:'shared-model'});
 await workflows.mutate(created.id,w=>{w.config=config;w.roleAccounts={[role]:prior};w.steps=agentSteps(config).map(s=>({...s,status:'done',attempts:[],output:{},artifacts:[]}));w.steps[0].output={imageAsset:'a'.repeat(64),references:[]};w.steps.find(s=>s.id==='plan').output={plan:{summary:'Saved plan from original connection',selectedReferences:[],actions:[]}};return {};});
 await store.select(profiles[1].id);const service=Object.create(RetouchAgents.prototype);Object.assign(service,{bridge:router,workflows,closing:false,guard(){},async partial(){},render:{findRequest(){return null;},async start(){counts.images++;throw Error('Unexpected billed image');}}});
 return {service,workflows,w:await workflows.get(created.id),prior,counts};
}
test('first rendering inherits a saved planning connection and rejects another Key before any image call',async t=>{
 const {service,workflows,w,prior,counts}=await fixture(t,'planning'),node=w.steps.find(s=>s.id==='person');
 await assert.rejects(()=>service.renderImage(w,node,'fixture-token',{cancelled:false},'a'.repeat(64),{id:'person',prompt:'Retain original identity and lighting.',parameters:{}}),/连接.*不同/);
 assert.deepEqual(counts,{analysis:0,images:0});const saved=await workflows.get(w.id);assert.deepEqual(saved.roleAccounts.planning,prior);assert.equal(saved.roleAccounts.rendering,undefined);
});
test('first analysis inherits a saved rendering connection and rejects another Key before any analysis call',async t=>{
 const {service,workflows,w,prior,counts}=await fixture(t,'rendering');
 await assert.rejects(()=>service.analyzeCloud(w,{id:'inspect'},'fixture-token',{cancelled:false},[],'Inspect the actual input.'),/连接.*不同/);
 assert.deepEqual(counts,{analysis:0,images:0});const saved=await workflows.get(w.id);assert.deepEqual(saved.roleAccounts.rendering,prior);assert.equal(saved.roleAccounts.planning,undefined);
});
