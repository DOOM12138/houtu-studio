import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {atomicJSON} from '../lib/files.mjs';
import {TemplateStore} from '../lib/templates.mjs';
import {ColorStore} from '../backend/color.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
async function scratch(t){const base=path.join(path.dirname(root),'tmp','atomic-file-tests');await fs.mkdir(base,{recursive:true});const dir=await fs.mkdtemp(path.join(base,'case-'));t.after(()=>{assert.ok(path.resolve(dir).startsWith(path.resolve(base)+path.sep));return fs.rm(dir,{recursive:true,force:true});});return dir;}
function failure(code){return Object.assign(Error(code),{code});}

test('transient sharing errors retry the same candidate only, then replace atomically',async t=>{
 const dir=await scratch(t),file=path.join(dir,'state.json');await fs.writeFile(file,'{"old":true}');
 const candidates=[],waits=[];let attempts=0;
 await atomicJSON(file,{new:true},{retryDelays:[1,2,3],wait:async ms=>waits.push(ms),rename:async(candidate,destination)=>{
  candidates.push(candidate);assert.equal(await fs.readFile(destination,'utf8'),'{"old":true}');
  if(++attempts<=3)throw failure(['EPERM','EACCES','EBUSY'][attempts-1]);await fs.rename(candidate,destination);
 }});
 assert.equal(new Set(candidates).size,1);assert.deepEqual(waits,[1,2,3]);assert.equal(attempts,4);
 assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),{new:true});assert.deepEqual(await fs.readdir(dir),['state.json']);
});

test('persistent sharing failure is bounded and preserves old destination plus complete candidate',async t=>{
 const dir=await scratch(t),file=path.join(dir,'state.json');await fs.writeFile(file,'{"old":true}');
 let attempts=0,caught;
 try{await atomicJSON(file,{new:true},{retryDelays:[0,0],wait:async()=>{},rename:async()=>{attempts++;throw failure('EPERM');}});}catch(error){caught=error;}
 assert.equal(attempts,3);assert.equal(caught.code,'EPERM');assert.equal(caught.renameAttempts,3);
 assert.equal(await fs.readFile(file,'utf8'),'{"old":true}');assert.deepEqual(JSON.parse(await fs.readFile(caught.candidatePath,'utf8')),{new:true});
});

test('unrelated rename failures do not retry or destroy either file',async t=>{
 const dir=await scratch(t),file=path.join(dir,'state.json');await fs.writeFile(file,'{"old":true}');
 let attempts=0,caught;
 try{await atomicJSON(file,{new:true},{wait:async()=>assert.fail('Unexpected wait'),rename:async()=>{attempts++;throw failure('ENOSPC');}});}catch(error){caught=error;}
 assert.equal(attempts,1);assert.equal(caught.code,'ENOSPC');assert.equal(await fs.readFile(file,'utf8'),'{"old":true}');assert.deepEqual(JSON.parse(await fs.readFile(caught.candidatePath,'utf8')),{new:true});
});

test('parallel calls use separate candidates and always leave complete JSON',async t=>{
 const dir=await scratch(t),file=path.join(dir,'state.json'),candidates=[];
 await Promise.all(Array.from({length:8},(_,index)=>atomicJSON(file,{index},{rename:async(candidate,destination)=>{candidates.push(candidate);await fs.rename(candidate,destination);}})));
 assert.equal(new Set(candidates).size,8);const value=JSON.parse(await fs.readFile(file,'utf8'));assert.ok(value.index>=0&&value.index<8);
 assert.deepEqual(await fs.readdir(dir),['state.json']);
});

test('Windows FileShare.Delete exclusion reproduces EPERM and bounded retry survives release',{skip:process.platform!=='win32'},async t=>{
 const dir=await fs.mkdtemp(path.join(root,'atomic-write-tests-')),file=path.join(dir,'state.json'),ready=path.join(dir,'ready'),release=path.join(dir,'release'),script=path.join(dir,'hold.ps1');
 await fs.writeFile(file,'{"old":true}');
 await fs.writeFile(script,"param([string]$target,[string]$ready,[string]$release)\n$handle=[System.IO.File]::Open($target,[System.IO.FileMode]::Open,[System.IO.FileAccess]::Read,[System.IO.FileShare]::ReadWrite)\ntry { [System.IO.File]::WriteAllText($ready,'ready'); $until=[DateTime]::UtcNow.AddSeconds(8); while (-not [System.IO.File]::Exists($release) -and [DateTime]::UtcNow -lt $until) { Start-Sleep -Milliseconds 20 } } finally { $handle.Dispose() }\n");
 const powershell=path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
 const child=spawn(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,file,ready,release],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',bytes=>{stderr+=bytes;});let spawnError;child.on('error',error=>{spawnError=error;});
 const ended=new Promise(resolve=>child.on('close',code=>resolve(code)));
 t.after(async()=>{try{await fs.writeFile(release,'release');await ended;}finally{await fs.rm(dir,{recursive:true,force:true});}});
 for(let i=0;i<200;i++){if(spawnError)throw spawnError;try{await fs.access(ready);break;}catch{await delay(20);}}
 await fs.access(ready);
 const direct=path.join(dir,'direct.tmp');await fs.writeFile(direct,'replacement');
 await assert.rejects(fs.rename(direct,file),error=>['EPERM','EACCES','EBUSY'].includes(error.code));
 let retries=0;
 await atomicJSON(file,{new:true},{onRetry:async()=>{retries++;assert.equal(await fs.readFile(file,'utf8'),'{"old":true}');if(retries===1)await fs.writeFile(release,'release');}});
 assert.ok(retries>=1);assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),{new:true});assert.equal(await ended,0,stderr);
});

test('template saves create their directory and reload the exact committed record',async t=>{
 const dir=await scratch(t),folder=path.join(dir,'templates'),missingDefaults=path.join(dir,'missing-defaults.json');
 const store=new TemplateStore(folder,missingDefaults),saved=await store.save({name:'Atomic template',text:'Preserve the source.'});
 const data=JSON.parse(await fs.readFile(store.file,'utf8'));assert.equal(data.schemaVersion,1);assert.equal(data.templates.length,1);assert.equal(data.templates[0].id,saved.id);
 const reloaded=new TemplateStore(folder,missingDefaults);await reloaded.load();assert.equal(reloaded.list()[0].id,saved.id);assert.equal(reloaded.list()[0].text,saved.text);
});

test('color presets reload the committed atomic JSON without retaining a temporary file',async t=>{
 const dir=await scratch(t),folder=path.join(dir,'presets'),store=new ColorStore(folder);
 const saved=await store.save({name:'Atomic color',settings:{}}),data=JSON.parse(await fs.readFile(store.file,'utf8'));
 assert.equal(data.schemaVersion,1);assert.equal(data.presets.length,1);assert.equal(data.presets[0].id,saved.id);
 const reloaded=new ColorStore(folder);await reloaded.load();assert.equal(reloaded.list()[0].id,saved.id);assert.deepEqual(await fs.readdir(folder),['color-presets.json']);
});
