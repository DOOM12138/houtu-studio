
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

const text=value=>typeof value==='string'?value.replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,2000):null;
export const imageToolUnavailable=value=>/(?:没有可用的|未提供|未开放|不开放).{0,24}(?:图片|图像).{0,12}工具|(?:图片|图像).{0,16}(?:生成|编辑)工具.{0,12}(?:不可用|未开放|不开放)|(?:image_gen|image generation|image editing).{0,35}(?:unavailable|not available|not enabled)|(?:no|without).{0,24}(?:image generation|image editing).{0,16}tool/i.test(String(value||''));
export function generationFailure(item){
 const failure=item?.failure||{},error=failure.error||failure,details=error.moderation_details||failure.moderation_details||{};
 const type=text(failure.type),message=text(error.message||failure.message);
 const code=text(error.code||failure.code)||(message?.includes('moderation_blocked')?'moderation_blocked':null);
 const categories=Array.isArray(details.categories)?details.categories.filter(x=>typeof x==='string').slice(0,8):[];
 const blocked=code==='moderation_blocked'||type==='moderationBlocked';
 const requestId=text(error.request_id||failure.requestId)||message?.match(/request ID\s+([a-f0-9-]{36})/i)?.[1]||null;
 return {code:code||(type==='usageLimitExceeded'?'usage_limit_exceeded':'image_generation_failed'),type,status:text(item?.status)||'failed',message,stage:text(details.moderation_stage),categories,requestId,blocked,retryable:!blocked&&!['usageLimitExceeded','toolUnavailable'].includes(type)};
}
export function generationFailureMessage(failure){
 if(failure.code==='image_tool_unavailable')return '当前模型会话未提供内置图片生成工具，因此没有出图。已保留原请求；请核对当前连接的绘图能力，不会自动重试或切换账号、模型。';
 if(failure.blocked)return '图片服务内容检查未通过，当前步骤已暂停。服务代码：'+failure.code+'。'+(failure.requestId?'请求编号：'+failure.requestId+'。':'')+(failure.stage?'阶段：'+failure.stage+'。':'')+(failure.categories.length?'服务分类：'+failure.categories.join('、')+'。':'')+'已保留原请求与完成步骤，不自动重试。';
 if(failure.code==='usage_limit_exceeded')return '当前账号的图片额度已用完，请等待额度恢复。';
 return '图片服务未返回成功结果，已保留失败回执，请核对原因后处理。';
}
export async function recordGenerationFailure(workflows,job,item){
 const runId=job.runId,failure=generationFailure(item);
 const receipt={runId,jobId:job.id,model:job.model||null,resolvedModel:job.resolvedModel||null,sentInputs:job.sentInputs||null,compiledPrompt:job.actualPrompt||null,failure};
 await writeFile(path.join(job.directory,'generation-failure-'+runId+'.json'),JSON.stringify(receipt,null,2));
 if(job.runId!==runId)return null;
 await workflows.mutate(job.workflowId,w=>{
  if(job.runId!==runId)return {};
  const node=w.steps.find(s=>s.id==='generate');
  if(!node||node.token!==job.workflowToken)return {};
  const output={...(node.output||{}),sentInputs:job.sentInputs||node.output?.sentInputs||null,compiledPrompt:job.actualPrompt||node.output?.compiledPrompt||null,generationRunId:runId,model:job.model||null,resolvedModel:job.resolvedModel||null,generationFailure:failure};
  node.output=output;const attempt=node.attempts.at(-1);if(attempt)attempt.output=output;
  job.generationFailure=failure;
  return {};
 });
 return failure;
}
