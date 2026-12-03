import path from 'node:path';
import {readFile,mkdir} from 'node:fs/promises';
import {atomicJSON} from '../lib/files.mjs';
import {PRESETS} from '../public/catalog.js';
import {CAPABILITY_GROUPS} from '../public/capabilities.js';

export const EXECUTION_MODES=[
 {id:'legacy',name:'旧模式（默认）',description:'沿用原分析、生成和硬件路由，不改变已有任务。'},
 {id:'hybrid-face',name:'本地分析＋云端生成（脸部试点）',description:'明确框选的脸部厚涂：本地CPU分析、原云端生成、本地回图与合成检查；任一检查失败即暂停，不追加出图。'},
 {id:'cloud',name:'云端生成',description:'新建单项AI修图固定使用原云端连接；分析沿用原设置。'},
 {id:'local',name:'仅本地生成',description:'新建单项AI修图只允许已接通的本地厚涂执行器；缺失模型或功能不支持时暂停，不上传生成素材。'}
];
export const policyError=message=>Object.assign(Error(message),{status:409,code:'EXECUTION_UNAVAILABLE'});
export function normalizeExecution(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||!EXECUTION_MODES.some(m=>m.id===value.mode))throw Object.assign(Error('请选择有效运行模式。'),{status:400});
 return {version:1,mode:value.mode};
}
export class ExecutionSettings {
 constructor(directory){this.file=path.join(directory,'execution','settings.json');this.value={version:1,mode:'legacy'};this.queue=Promise.resolve();}
 async load(){try{this.value=normalizeExecution(JSON.parse(await readFile(this.file,'utf8')));}catch(e){if(e.code!=='ENOENT')throw e;}}
 snapshot(){return structuredClone(this.value);}
 save(input){const value=normalizeExecution(input);const task=this.queue.catch(()=>{}).then(async()=>{await mkdir(path.dirname(this.file),{recursive:true});await atomicJSON(this.file,value);this.value=value;return this.snapshot();});this.queue=task;return task;}
}
export function capabilityRegistry(paint={}){
 const items=CAPABILITY_GROUPS.flatMap(group=>group.items.map((item,index)=>({id:`${group.id}.${index+1}`,name:item.name,group:group.name,implemented:item.status,local:['layers','color','portrait','delivery'].includes(group.id)&&item.status==='ready'?'existing':'not-registered',cloud:'unchanged',note:item.description})));
 for(const tool of PRESETS)items.push({id:'ai.'+tool.id,name:tool.name,group:tool.group||'AI修图',implemented:'ready',local:['face','full-body'].includes(tool.id)?(paint.configured?'configured-unverified':'model-missing'):'not-supported',cloud:'existing-connection',note:['face','full-body'].includes(tool.id)?'仅COS／二次元厚涂支持本地执行器；仍需逐请求硬件、模型、输入自检，未做真实权重效果验收。':'本地生成尚未接入；旧模式的云端实现保留。'});
 return {version:1,items,analysis:{local:'face-pilot',note:'已接通脸部厚涂本地分析、原始回图与候选合成验收；需要配置已安装的视觉模型，其余功能尚未接入。'},scope:'脸部厚涂支持可选本地分析与回传验证试点；新建单项AI修图；自动编排与独立分析在新模式下暂不开放，旧模式沿用原实现。'};
}
// Only new top-level AI operations are gated. Existing workflow continuation,
// recomposition, exports and deterministic local editing retain their owners.
export function gatedNewOperation(route){
 return /^\/api\/(?:critique|portrait-audit|color\/critique|portrait\/(?:analyze|diagnose))$/.test(route)||
 /^\/api\/creative$/.test(route)||
 /^\/api\/studio\/projects\/[^/]+\/(?:agents|plans|run|planning-preflight)$/.test(route);
}
