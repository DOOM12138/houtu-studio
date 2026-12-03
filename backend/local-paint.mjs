import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {AgentHardware,GiB} from './agent-hardware.mjs';
import {replaceFile} from '../lib/files.mjs';

export const PAINT_ROUTE_VERSION='local-paint-route-v1';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=message=>Object.assign(new Error(message),{code:'LOCAL_PAINT_ERROR'});
export function paintConfig(value={}){
 const mode=value.mode??'auto';if(!['auto','cloud'].includes(mode))throw fail('厚涂路由模式无效。');
 const url=new URL(value.baseUrl||'http://127.0.0.1:8188');if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw fail('本地厚涂服务只允许本机127.0.0.1地址。');
 const profile=value.profile?structuredClone(value.profile):null;if(profile)profile.operations??=['face'];
 if(profile){
  if(!/^[a-zA-Z0-9._-]{1,80}$/.test(profile.id||'')||!Number.isSafeInteger(profile.requiredFreeVramBytes)||profile.requiredFreeVramBytes<GiB||!Number.isSafeInteger(profile.maxPixels)||profile.maxPixels<4096||!Number.isSafeInteger(profile.requiredFreeRamBytes)||profile.requiredFreeRamBytes<0)throw fail('请提供本地模型实测的显存、内存和像素上限。');
  if(!profile.workflow||typeof profile.workflow!=='object'||Array.isArray(profile.workflow)||!Array.isArray(profile.styles)||!profile.styles.length||profile.styles.some(s=>!['cos','anime'].includes(s)))throw fail('请配置厚涂模型支持的风格与API工作流。');
  if(!Array.isArray(profile.operations)||!profile.operations.length||profile.operations.some(s=>!['face','full-body'].includes(s)))throw fail('请选择模型支持的脸部或整个人物厚涂范围。');
  if(!Array.isArray(profile.modelFiles)||!profile.modelFiles.length||profile.modelFiles.some(m=>!['checkpoints','diffusion_models','loras','vae','text_encoders','clip'].includes(m.folder)||typeof m.name!=='string'||!m.name||m.name.length>512||m.name.includes('..')))throw fail('请明确配置工作流所需的模型文件。');
  const values=Object.values(profile.workflow).flatMap(node=>Object.values(node.inputs||{}));if(profile.modelFiles.some(m=>!values.includes(m.name)))throw fail('模型文件清单与工作流实际输入不一致。');
  for(const key of ['image','prompt',...(profile.bindings?.context?['context']:[])]){const b=profile.bindings?.[key];if(!b||typeof b.input!=='string'||!Object.hasOwn(profile.workflow[b.node]?.inputs||{},b.input))throw fail('本地工作流输入映射不完整。');}
  for(const b of profile.bindings.references||[])if(!Object.hasOwn(profile.workflow[b.node]?.inputs||{},b.input))throw fail('参考图映射不完整。');
  if(profile.workflow[profile.outputNode]?.class_type!=='SaveImage')throw fail('请明确选择SaveImage输出节点。');
 }
 const result={schemaVersion:1,mode,baseUrl:url.origin,profile};if(JSON.stringify(result).length>512000)throw fail('本地厚涂配置过大。');return structuredClone(result);
}
export function selectPaintRoute(hardware,config,{style='cos',operation='face',pixels=0,context=false,references=0}={}){
 const base={version:PAINT_ROUTE_VERSION,effective:'cloud',reasonCode:'no-profile',reason:'尚未配置本地厚涂模型，使用已选云端连接。',profileId:config.profile?.id||null,configHash:hash(config)};
 if(config.mode==='cloud')return {...base,reasonCode:'cloud-selected',reason:'已选择云端厚涂。'};
 const p=config.profile;if(!p)return base;
 if(!p.styles.includes(style)||!p.operations.includes(operation)||pixels>p.maxPixels||context&&!p.bindings.context||references>(p.bindings.references||[]).length)return {...base,reasonCode:'unsupported-input',reason:'本地工作流无法完整处理本次功能、风格、尺寸或参考输入，使用已选云端连接。'};
 if(!Number.isFinite(hardware.freeRamBytes)||hardware.freeRamBytes<p.requiredFreeRamBytes)return {...base,reasonCode:'insufficient-ram',reason:'可用内存不足，使用已选云端连接。'};
 const gpu=(hardware.gpus||[]).find(g=>g.verified&&!g.software&&g.uuid&&Number.isFinite(g.freeBytes)&&g.freeBytes>=p.requiredFreeVramBytes&&g.dedicatedBytes>=p.requiredFreeVramBytes);
 if(!gpu)return {...base,reasonCode:'insufficient-vram',reason:'经确认的可用独立显存不足或无法读取，使用已选云端连接。'};
 return {...base,effective:'local',reasonCode:'hardware-ready',reason:'硬件满足已配置厚涂模型门槛，继续检查本地服务与模型文件。',gpu:{uuid:gpu.uuid,name:gpu.name,freeBytes:gpu.freeBytes},requiredFreeVramBytes:p.requiredFreeVramBytes};
}
export class LocalPaint {
 constructor({directory,hardware=new AgentHardware(),fetcher=fetch,pollMs=1000}={}){this.file=path.join(directory,'local-paint','config.json');this.hardware=hardware;this.fetcher=fetcher;this.pollMs=pollMs;this.config=paintConfig();this.active=new Map();this.queue=Promise.resolve();this.pending=new Set();}
 async load(){try{this.config=paintConfig(JSON.parse(await fs.readFile(this.file,'utf8')));}catch(e){if(e.code!=='ENOENT')throw e;}}
 view(){return {mode:this.config.mode,configured:!!this.config.profile,profileId:this.config.profile?.id||null};}
 save(value){const next=paintConfig(value),task=this.queue.catch(()=>{}).then(async()=>{await fs.mkdir(path.dirname(this.file),{recursive:true});const temporary=this.file+'.'+randomUUID()+'.tmp';await fs.writeFile(temporary,JSON.stringify(next,null,2));await replaceFile(temporary,this.file);this.config=next;return this.view();});this.queue=task;return task;}
 async request(base,route,options={}){const response=await this.fetcher(base+route,{...options,redirect:'error',signal:options.signal||AbortSignal.timeout(5000)});if(!response.ok)throw fail('本地厚涂服务返回HTTP '+response.status+'；未改走云端。');return response;}
 async detect(input={}){
  const config=structuredClone(this.config),hardware=input.probeHardware===false&&!config.profile?{gpus:[]}:await this.hardware.snapshot({refresh:true}),route=selectPaintRoute(hardware,config,input);
  if(route.effective==='local')try{
   const stats=await(await this.request(config.baseUrl,'/system_stats')).json(),gpu=stats.devices?.find(g=>g.type==='cuda'&&typeof g.name==='string'&&g.name.includes(route.gpu.name)&&Number.isFinite(g.vram_free)&&g.vram_free>=config.profile.requiredFreeVramBytes);
   if(!gpu||(hardware.gpus||[]).filter(g=>g.name===route.gpu.name&&!g.software).length!==1)throw fail('本地服务未确认唯一对应显卡或可用显存不足。');
   for(const folder of new Set(config.profile.modelFiles.map(m=>m.folder))){const names=await(await this.request(config.baseUrl,'/models/'+folder)).json();if(!Array.isArray(names)||config.profile.modelFiles.some(m=>m.folder===folder&&!names.includes(m.name)))throw fail('本地模型文件未安装完整。');}
   const info=await(await this.request(config.baseUrl,'/object_info')).json();for(const node of Object.values(config.profile.workflow))if(!info[node.class_type])throw fail('本地工作流节点未安装完整。');
   route.reasonCode='local-ready';route.reason='本地服务、模型文件和可用显存已确认，使用本地厚涂。';route.serviceDevice={name:gpu.name,freeBytes:gpu.vram_free};
  }catch{Object.assign(route,{effective:'cloud',reasonCode:'local-unavailable',reason:'本地服务、模型文件或实际显存未就绪，使用已选云端连接。'});}
  return {route,hardware:{detectedAt:hardware.detectedAt,ramBytes:hardware.ramBytes,freeRamBytes:hardware.freeRamBytes,gpus:(hardware.gpus||[]).map(g=>({name:g.name,dedicatedBytes:g.dedicatedBytes,freeBytes:g.freeBytes??null,verified:g.verified,software:g.software}))}};
 }
 cancel(job){this.active.get(job.id)?.abort();return Promise.resolve();}
 generate(...args){const task=this.runGeneration(...args);this.pending.add(task);task.finally(()=>this.pending.delete(task)).catch(()=>{});return task;}
 async runGeneration(job,prompt,input,context,references=[],record=async()=>{}){
  const check=()=>{if(job.cancelled||job.status==='cancelling')throw fail('本地厚涂已停止派发，原请求保留。');};check();
  const config=structuredClone(this.config),p=config.profile,route=job.paintRoute;if(route?.effective!=='local'||route.configHash!==hash(config))throw fail('本地厚涂配置已变化，请重新检测；未提交出图。');
  if(['submitting','submitted'].includes(job.paintSubmission?.phase))throw fail('已有本地提交回执未终结，请核对原请求，未再次提交。');
  const sizes=await Promise.all([input,...(context?[context]:[]),...references].map(async file=>{const m=await sharp(await fs.readFile(file)).metadata();return m.width*m.height;})),fresh=await this.detect({style:job.style,operation:job.operation,pixels:Math.max(...sizes),context:!!context,references:references.length});if(fresh.route.effective!=='local'||fresh.route.configHash!==route.configHash||fresh.route.gpu.uuid!==route.gpu.uuid)throw fail('本地设备、模型配置或可用显存已变化，未提交出图。');
  check();const controller=new AbortController();this.active.set(job.id,controller);const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30*60*1000)]),workflow=structuredClone(p.workflow);
  const set=(binding,value)=>{workflow[binding.node].inputs[binding.input]=value;};
  try{
   const files=[{binding:p.bindings.image,file:input},...(context?[{binding:p.bindings.context,file:context}]:[]),...references.map((file,i)=>({binding:p.bindings.references[i],file}))];
   for(const [i,entry]of files.entries()){check();if(!entry.binding)throw fail('本地输入映射缺失，未提交绘图。');const bytes=await fs.readFile(entry.file),form=new FormData();form.append('image',new Blob([bytes],{type:'image/png'}),'houtu-'+job.id+'-'+job.runId+'-'+i+'.png');form.append('overwrite','false');const uploaded=await(await this.request(config.baseUrl,'/upload/image',{method:'POST',body:form,signal})).json();if(typeof uploaded.name!=='string'||uploaded.name.includes('..')||/[\\/]/.test(uploaded.name)||uploaded.subfolder)throw fail('本地上传回执无法确认，未提交绘图。');set(entry.binding,uploaded.name);}
   set(p.bindings.prompt,prompt);job.paintSubmission={phase:'submitting',requestKey:job.runId,profileId:p.id,workflowHash:hash(workflow)};await record();
   check();signal.throwIfAborted();const queued=await(await this.request(config.baseUrl,'/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:workflow,client_id:job.id,extra_data:{houtu_request_key:job.runId}}),signal})).json();
   if(typeof queued.prompt_id!=='string'||!queued.prompt_id||queued.node_errors&&Object.keys(queued.node_errors).length)throw fail('本地出图未返回有效任务回执。');
   job.paintSubmission={...job.paintSubmission,phase:'submitted',promptId:queued.prompt_id};await record();
   while(!signal.aborted){const history=await(await this.request(config.baseUrl,'/history/'+encodeURIComponent(queued.prompt_id),{signal})).json(),item=history[queued.prompt_id];
    if(item?.status?.status_str==='error')throw fail('本地厚涂生成失败，原回执已保留；不会重复提交云端。');
    if(item?.status?.completed){const images=item.outputs?.[p.outputNode]?.images;if(!Array.isArray(images)||images.length!==1||images[0].type!=='output')throw fail('本地厚涂没有返回唯一明确的输出图片。');const u=new URLSearchParams({filename:images[0].filename,subfolder:images[0].subfolder||'',type:'output'}),response=await this.request(config.baseUrl,'/view?'+u,{signal}),bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>80*1024*1024)throw fail('本地出图过大。');await sharp(bytes).metadata();job.paintSubmission.phase='completed';await record();return bytes;}
    await new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(fail('已停止等待本地任务；请核对原回执，不会重新出图。'));},timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},this.pollMs);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});
   }throw fail('已停止等待本地任务，不会重新出图。');
  }finally{this.active.delete(job.id);}
 }
 async close(){for(const controller of this.active.values())controller.abort();await Promise.allSettled([...this.pending]);await this.queue.catch(()=>{});}
}
