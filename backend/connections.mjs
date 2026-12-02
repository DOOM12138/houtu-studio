import path from 'node:path';
import {mkdir,readFile,writeFile,chmod,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {replaceFile} from '../lib/files.mjs';
import {normalizeModel} from '../public/model-options.js';
import {isDeepSeekOfficialUrl,isQwenLegacyUrl} from '../public/connection-presets.js';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const analysisProtocols=['responses','chat-completions'],imageProtocols=['responses','images-edits','qwen-images','none'];
const own=(value,key)=>Object.hasOwn(value,key);
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
export function connectionBaseUrl(value,{allowLoopback=false}={}){
 if(typeof value!=='string'||value.length>2048)throw Error('请填写有效的中转站 API 地址。');
 let url;try{url=new URL(value.trim());}catch{throw Error('请填写有效的中转站 API 地址。');}
 if(url.username||url.password||url.href.includes('?')||url.href.includes('#')||url.protocol!=='https:'&&!(allowLoopback&&url.protocol==='http:'&&url.hostname==='127.0.0.1'))throw Error('中转站地址需要 HTTPS，且不能包含账号、密码、查询参数或片段。');
 return url.href.replace(/\/+$/,'');
}
function keyValue(value){if(typeof value!=='string'||!value.trim()||value.length>8192||/[\r\n\x00]/.test(value))throw Error('请输入有效的 API Key，不支持换行。');return value.trim();}
const modelValue=normalizeModel;
function profileValue(input,previous,{allowLoopback=false}={}){
 if(!object(input))throw Error('连接设置格式无效。');
 const id=input.id??previous?.id??randomUUID();if(!UUID.test(id))throw Error('连接编号无效。');
 const name=input.name??previous?.name;if(typeof name!=='string'||!name.trim()||name.trim().length>80||/[\x00-\x1f\x7f]/.test(name))throw Error('连接名称需要 1–80 个字。');
 const baseUrl=connectionBaseUrl(input.baseUrl??previous?.baseUrl,{allowLoopback});
 const deepseek=isDeepSeekOfficialUrl(baseUrl),analysisProtocol=input.analysisProtocol??previous?.analysisProtocol??(deepseek?'chat-completions':'responses'),imageProtocol=input.imageProtocol??previous?.imageProtocol??(deepseek?'none':'responses');
 if(!analysisProtocols.includes(analysisProtocol)||!imageProtocols.includes(imageProtocol))throw Error('连接协议无效。');
 const apiKey=own(input,'apiKey')&&input.apiKey!==''?keyValue(input.apiKey):previous?.apiKey;
 if(!apiKey)throw Error('新连接需要 API Key。');
 let encodedKey;try{encodedKey=encodeURIComponent(apiKey);}catch{throw Error('请输入有效的 API Key。');}
 if(baseUrl.includes(apiKey)||baseUrl.includes(encodedKey))throw Error('中转站 API 地址不能包含 API Key，请将密钥只填写在 Key 栏。');
 const defaultModel=modelValue(own(input,'defaultModel')?input.defaultModel:previous?.defaultModel),imageModel=imageProtocol==='none'?null:modelValue(own(input,'imageModel')?input.imageModel:previous?.imageModel);
 if(imageProtocol==='qwen-images'&&!['qwen-image-3.0','qwen-image-3.0-pro'].includes(imageModel))throw Error('Qwen 图像编辑请明确选择 qwen-image-3.0 或 qwen-image-3.0-pro；不自动更换模型。');
 const execution={baseUrl,analysisProtocol,imageProtocol,apiKey,defaultModel,imageModel};
 const same=previous&&Object.entries(execution).every(([key,value])=>previous[key]===value);
 return {id,bindingId:same?previous.bindingId:randomUUID(),name:name.trim(),...execution};
}
export function publicConnection(profile){return {id:profile.id,bindingId:profile.bindingId,name:profile.name,baseUrl:profile.baseUrl,analysisProtocol:profile.analysisProtocol,imageProtocol:profile.imageProtocol,defaultModel:profile.defaultModel,imageModel:profile.imageModel,hasKey:true};}
export class ConnectionStore{
 constructor(directory,{allowLoopback=false}={}){this.directory=path.join(directory,'connections');this.file=path.join(this.directory,'credentials.json');this.allowLoopback=allowLoopback;this.queue=Promise.resolve();this.state={schemaVersion:1,selectedId:'official',connections:[]};}
 async load(){
  await mkdir(this.directory,{recursive:true,mode:0o700});
  let value;try{value=JSON.parse(await readFile(this.file,'utf8'));}catch(error){if(error.code==='ENOENT'){await this.write(this.state);return;}throw Error('连接配置无法读取，请保留原文件并从备份恢复。');}
  try{
   if(!object(value)||value.schemaVersion!==1||!Array.isArray(value.connections)||value.connections.length>100)throw Error();
   const ids=new Set(),bindings=new Set();const connections=value.connections.map(p=>{if(!object(p)||!UUID.test(p.id||'')||!UUID.test(p.bindingId||'')||ids.has(p.id)||bindings.has(p.bindingId))throw Error();ids.add(p.id);bindings.add(p.bindingId);const normalized=profileValue(p,p,{allowLoopback:this.allowLoopback});if(normalized.bindingId!==p.bindingId)throw Error();return normalized;});
   if(value.selectedId!=='official'&&!ids.has(value.selectedId))throw Error();this.state={schemaVersion:1,selectedId:value.selectedId,connections};
   await chmod(this.file,0o600);
  }catch{throw Error('连接配置无法读取，请保留原文件并从备份恢复。');}
 }
 async write(state){const temporary=this.file+'.'+randomUUID()+'.tmp';try{await writeFile(temporary,JSON.stringify(state,null,2),{mode:0o600});await chmod(temporary,0o600);await replaceFile(temporary,this.file);}catch{await unlink(temporary).catch(()=>{});throw Error('连接配置保存失败，现有连接保持不变。');}}
 update(fn){const next=this.queue.catch(()=>{}).then(async()=>{const draft=structuredClone(this.state),result=fn(draft);await this.write(draft);this.state=draft;return result;});this.queue=next;return next;}
 view(){return {selectedId:this.state.selectedId,connections:this.state.connections.map(publicConnection)};}
 current(){const p=this.state.connections.find(p=>p.id===this.state.selectedId);return p?structuredClone(p):null;}
 get(id){const p=this.state.connections.find(p=>p.id===id);return p?structuredClone(p):null;}
 save(input){return this.update(draft=>{if(!object(input))throw Error('连接设置格式无效。');const previous=input.id?draft.connections.find(p=>p.id===input.id):null;if(input.id&&!previous)throw Error('连接不存在。');if(!previous&&draft.connections.length>=100)throw Error('最多保存 100 个连接。');const profile=profileValue(input,previous,{allowLoopback:this.allowLoopback});if(profile.imageProtocol==='qwen-images'&&isQwenLegacyUrl(profile.baseUrl))throw Error('Qwen Image 3.0 请填写百炼业务空间专属地址，不能使用旧 DashScope 地址；现有连接未修改。');if(previous)draft.connections.splice(draft.connections.indexOf(previous),1,profile);else draft.connections.push(profile);return publicConnection(profile);});}
 select(id){return this.update(draft=>{if(id!=='official'&&!draft.connections.some(p=>p.id===id))throw Error('连接不存在。');draft.selectedId=id;return this.safeView(draft);});}
 remove(id){return this.update(draft=>{if(id==='official'||draft.selectedId===id)throw Error('请先切换到其他连接，再删除此连接。');const i=draft.connections.findIndex(p=>p.id===id);if(i<0)throw Error('连接不存在。');draft.connections.splice(i,1);return this.safeView(draft);});}
 safeView(state){return {selectedId:state.selectedId,connections:state.connections.map(publicConnection)};}
}
