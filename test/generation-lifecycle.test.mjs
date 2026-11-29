import test from 'node:test';import assert from 'node:assert/strict';import {deskFixture} from './helpers/desk-fixture.mjs';

test('image watchdog remains effective while the server is live but cannot retain a closed application process',async t=>{
 const original=globalThis.setTimeout,watchdogs=[];globalThis.setTimeout=(callback,delay,...args)=>{const timer=original(callback,delay,...args);if(delay===12*60*1000)watchdogs.push(timer);return timer;};t.after(()=>{globalThis.setTimeout=original;});
 const f=await deskFixture();t.after(()=>f.close());let release;f.bridge.pauseRender=new Promise(r=>release=r);
 try{const job=await f.ok('/api/jobs',{source:await f.source(),operation:'custom',promptMode:'custom',prompt:'Synthetic edit lifecycle check',model:'test-model'});assert.ok(watchdogs.length>0);assert.ok(watchdogs.every(timer=>!timer.hasRef()));release();for(let n=0;n<300;n++){const current=await f.ok('/api/jobs/'+job.id);if(current.status==='done'){assert.ok(watchdogs.every(timer=>!timer.hasRef()));return;}assert.ok(!['error','cancelled'].includes(current.status),current.message);await new Promise(r=>setTimeout(r,20));}assert.fail('Image lifecycle did not finish');}finally{release();}
});
