export const IDENTITY_EDGE_FINISH_VERSION='identity-edge-compose-2026-11-30-v1';
export const IDENTITY_EDGE_AGENT_REVISION='agent-prompts-2026-11-30-r15';

export function identityEdgeFinish(value,{job,owner,maskAsset}={}){
 if(value?.version!==IDENTITY_EDGE_FINISH_VERSION||value.origin!=='assistant-inspected'||value.featherPx!==12)throw Error('身份边缘重合成需要明确的版本化12像素方案。');
 const person=owner?.steps?.find(n=>n.id==='person'),face=owner?.steps?.find(n=>n.id==='plan')?.output?.plan?.actions?.find(n=>n.id==='person'),sameSelection=job?.selection&&face?.parameters?.selection&&['x','y','width','height'].every(k=>Math.abs(job.selection[k]-face.parameters.selection[k])<1e-7);
 if(owner?.kind!=='retouch-agent'||owner.id!==job?.sourceWorkflowId||owner.config?.promptRevision!==IDENTITY_EDGE_AGENT_REVISION||owner.config.style!=='cos'||owner.config.paintLevel!==8||!owner.config.tasks?.includes('paint')||owner.config.paintScope==='full-body'||job.operation!=='cos-paint'||job.style!=='cos'||job.paintLevel!==8||!job.rawAsset||!sameSelection||person?.status!=='done'||person.output?.childJobId!==job.id||person.output.requestKey!==job.requestKey||person.output.inputAsset!==job.sourceAsset||person.output.guidedProtection?.maskAsset!==job.maskAsset||person.output.guidedProtection?.forInputAsset!==job.sourceAsset||!maskAsset||maskAsset!==job.maskAsset||job.compositionMaskOverride||job.targetMaskOverride||job.eyeToneFinish)throw Error('身份边缘重合成仅用于同一r15 COS8人物输入、原始出图与原眼唇蒙版。');
 return {version:IDENTITY_EDGE_FINISH_VERSION,origin:value.origin,featherPx:12,colourBandPx:36,agentWorkflowId:owner.id,retouchWorkflowId:job.workflowId,jobId:job.id,sourceAsset:job.sourceAsset,rawAsset:job.rawAsset,identityMaskAsset:maskAsset,aiRegenerated:false};
}

export function identityEdgeCheckpoint(owner,job,composed){
 const stage=composed?.output?.composition?.stages?.find(s=>s.scope==='protection'),saved=stage?.identityEdgeFinish;
 if(!job?.identityEdgeFinish||!saved)return null;
 try{const verified=identityEdgeFinish(job.identityEdgeFinish,{job,owner,maskAsset:stage.maskAsset||saved.identityMaskAsset});if(JSON.stringify(verified)!==JSON.stringify(job.identityEdgeFinish)||JSON.stringify(verified)!==JSON.stringify(saved)||stage.featherPx!==12||stage.colourBandPx!==36||composed.output.maskAsset!==verified.identityMaskAsset)return null;return verified;}catch{return null;}
}
