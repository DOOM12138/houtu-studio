import sharp from 'sharp';
import {bodyRefinementEnabled} from './auto-body-preference.mjs';
import {contourEditMask,CONTOUR_BLEND_VERSION,preserveBodyMicrotexture,preserveStationaryBackdrop} from '../lib/contour-blend.mjs';
import {finishEditImage,applyProtectionMask} from '../lib/images.mjs';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';
import {sourceContourWarp} from '../lib/source-contour-warp.mjs';

export async function carryFabricEdits(sourceBytes,editedBytes,currentBytes){
 const opts={limitInputPixels:DESKTOP_PHOTO_PIXELS},[source,out,current]=await Promise.all([sourceBytes,editedBytes,currentBytes].map(b=>sharp(b,opts).ensureAlpha().raw().toBuffer({resolveWithObject:true})));
 if([out,current].some(v=>v.info.width!==source.info.width||v.info.height!==source.info.height))throw Error('衣料结果尺寸不一致。');let carriedPixels=0,protectedPixels=0;
 for(let i=0;i<source.data.length;i+=4){if([0,1,2,3].every(c=>source.data[i+c]===out.data[i+c]))continue;
  const mismatch=Math.max(...[0,1,2,3].map(c=>Math.abs(source.data[i+c]-current.data[i+c]))),t=Math.max(0,Math.min(1,(24-mismatch)/16)),weight=t*t*(3-2*t);
  if(!weight){protectedPixels++;continue;}let changed=false;for(let c=0;c<4;c++){const v=Math.round(Math.max(0,Math.min(255,current.data[i+c]+(out.data[i+c]-source.data[i+c])*weight)));changed||=v!==current.data[i+c];current.data[i+c]=v;}if(changed)carriedPixels++;
 }
 if(!carriedPixels)throw Error('身体修正与衣料编辑范围重叠，不能自动继承衣料效果。');
 return {bytes:await sharp(current.data,{raw:{width:current.info.width,height:current.info.height,channels:4}}).png().toBuffer(),report:{method:'carry-saved-fabric-delta-v2',carriedPixels,protectedPixels}};
}

export async function restoreBodySourceRegion(edited,source,scope,proposal){
 if(!proposal||proposal.origin!=='assistant-inspected'||typeof proposal.evidence!=='string'||!proposal.evidence.trim()||!Array.isArray(proposal.regions)||proposal.regions.length!==1||!scope)throw Error('缺少明确的局部身体接边修复依据。');const r=proposal.regions[0];if(!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.width<=0||r.height<=0||r.x<0||r.y<0||r.x+r.width>1||r.y+r.height>1||r.x<scope.x||r.y<scope.y||r.x+r.width>scope.x+scope.width+1e-9||r.y+r.height>scope.y+scope.height+1e-9||r.width*r.height>scope.width*scope.height*.12||r.width>.08||r.height>.2)throw Error('局部身体恢复超出已编辑范围或覆盖过大。');
 const opts={limitInputPixels:DESKTOP_PHOTO_PIXELS},a=await sharp(source,opts).metadata(),b=await sharp(edited,opts).metadata();if(a.width!==b.width||a.height!==b.height)throw Error('局部恢复输入尺寸不一致。');const mask=Buffer.alloc(a.width*a.height),left=Math.floor(r.x*a.width),top=Math.floor(r.y*a.height),right=Math.min(a.width,Math.ceil((r.x+r.width)*a.width)),bottom=Math.min(a.height,Math.ceil((r.y+r.height)*a.height)),fw=Math.min(24,(right-left)*.2),fh=Math.min(128,(bottom-top)*.2),smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};if(right-left<32||bottom-top<32)throw Error('身体接边恢复范围过小。');for(let y=top;y<bottom;y++)for(let x=left;x<right;x++)mask[y*a.width+x]=Math.round(255*smooth(Math.min(x-left,right-1-x)/fw)*smooth(Math.min(y-top,bottom-1-y)/fh));const matte=await sharp(mask,{raw:{width:a.width,height:a.height,channels:1}}).png().toBuffer(),report={},bytes=await applyProtectionMask(source,edited,matte,{matchBoundary:false,featherPx:1,report});return {bytes,report:{...report,kind:'bounded-body-source-restoration-v1',origin:proposal.origin,evidence:proposal.evidence.slice(0,1000),regions:proposal.regions,aiRegenerated:false}};
}

export async function recomposeBodySequence(service,old,step,{sourceRepair}={}){
 if(step!=='check'||!bodyRefinementEnabled(old.config)||!old.config.quality||old.steps[0].output.protectionMask||old.config.tasks.some(k=>!['shape','belly','outfit'].includes(k)))throw Error('身体重合成仅支持已启用自然美体、无额外手绘保护的独立身体补修，并须重新验收。');
 const actions=old.steps.filter(n=>['shape','belly','outfit'].includes(n.id));if(!actions.length||actions.some(n=>n.status!=='done'||n.output?.skipped))throw Error('身体步骤尚未完成，不能重合成。');
 let originalId=old.steps[0].output.imageAsset,bytes=await service.bytes(old.id,originalId);const outputs=[];
 for(const n of actions){
  const prior=n.output.bodyCompositionCheckpoint,originalOutput=prior?.originalOutputAsset||n.output.imageAsset,job=service.render.getJob(n.output.childJobId);if(!job||job.status!=='done'||job.requestKey!==n.output.requestKey||job.sourceAsset!==originalId||prior&&(prior.jobId!==job.id||prior.originalInputAsset!==originalId))throw Error('身体原始出图与原流程输入链不匹配。');
  if(job.sourceWorkflowId!==old.id){if(!prior)throw Error('身体出图属于其他流程。');const owner=await service.workflows.get(job.sourceWorkflowId),owned=owner.steps.find(s=>s.id===n.id);if(owner.kind!=='retouch-agent'||owner.steps[0].output.imageAsset!==old.steps[0].output.imageAsset||owned?.output?.childJobId!==job.id||owned.output.requestKey!==job.requestKey||owned.output.imageAsset!==originalOutput)throw Error('继承的身体出图来源不匹配。');}
  const child=await service.workflows.get(job.workflowId),generated=child.steps.find(s=>s.id==='generate'),prepared=child.steps.find(s=>s.id==='prepare')?.output,composed=child.steps.find(s=>s.id==='compose');
  if(generated?.status!=='done'||generated.attempts.length!==1||!generated.output.rawAsset||composed?.status!=='done'||!prepared?.region||prepared.sourceAsset!==originalId)throw Error('缺少唯一原始出图或裁片检查点。');
  if(child.steps[0].output?.maskAsset||job.compositionMaskOverride||job.targetMaskOverride)throw Error('已有手绘保护或单独重合成覆盖，不能自动替换。');
  const rawAsset=generated.output.rawAsset,previous=bytes;let report;
  if(['shape','belly'].includes(n.id)){
   if(job.operation!==(n.id==='shape'?'body-shape':'smooth-belly'))throw Error('身体工具与步骤不一致。');
   const selection=old.steps.find(s=>s.id==='plan').output.plan.actions.find(a=>a.id===n.id)?.parameters?.selection,mask=old.steps.find(s=>s.id==='subject').output.maskAsset,transition=await contourEditMask(await service.bytes(old.id,mask),selection),selectionReport={},targetReport={};
   bytes=await finishEditImage(await service.bytes(child.id,rawAsset),bytes,prepared.region,{matchBoundary:false,report:selectionReport});bytes=await applyProtectionMask(bytes,previous,transition.bytes,{matchBoundary:false,featherPx:2,report:targetReport});let detail;if(n.id==='shape'){const stable=await contourEditMask(await service.bytes(old.id,mask),selection,{expand:false});detail=await preserveBodyMicrotexture(bytes,previous,stable.bytes);}else{const matte=await service.bytes(old.id,mask),background=await preserveStationaryBackdrop(bytes,previous,matte,selection);detail=background;if(!background.report.skipped){const warped=await sourceContourWarp(previous,bytes,selection,matte);if(!warped.report.skipped)detail={bytes:warped.bytes,report:{...warped.report,backgroundEvidence:{foregroundMedian:background.report.foregroundMedian,backgroundMedian:background.report.backgroundMedian,backgroundGradient:background.report.backgroundGradient}}};}}bytes=detail.bytes;report={version:CONTOUR_BLEND_VERSION,radius:transition.radius,selection,sourceMaskAsset:mask,selectionReport,targetReport,[n.id==='shape'?'texture':'backdrop']:detail.report};
  }else{
   // Transfer the saved fabric delta, tapering it smoothly where geometry changed.
   // Copying absolute pixels or selecting exact equality creates visible patch boundaries.
   const carried=await carryFabricEdits(await service.bytes(old.id,originalId),await service.bytes(old.id,originalOutput),bytes);bytes=carried.bytes;report=carried.report;
  }
  if(prior&&prior.rawAsset!==rawAsset)throw Error('继承的原始出图不匹配。');outputs.push({step:n.id,bytes,checkpoint:{workflowId:child.id,jobId:job.id,rawAsset,originalInputAsset:originalId,originalOutputAsset:originalOutput,originalComposeAttemptId:composed.attempts.at(-1)?.id,report,aiRegenerated:false}});originalId=originalOutput;
 }
 const inherited=actions.at(-1)?.output?.bodyCompositionCheckpoint?.bodySourceRepair,effectiveRepair=sourceRepair||inherited;
 if(effectiveRepair){const check=old.steps.find(n=>n.id==='check')?.output,scope=old.steps.find(n=>n.id==='plan').output.plan.actions.find(n=>n.id==='shape')?.parameters?.selection;if(sourceRepair&&(!check||check.pass||check.checks.some(n=>!n.pass&&n.key!=='seams')))throw Error('仅可在其他检查已通过时局部恢复身体接边。');const last=outputs.at(-1),restored=await restoreBodySourceRegion(last.bytes,await service.bytes(old.id,old.steps[0].output.imageAsset),scope,effectiveRepair);last.bytes=restored.bytes;last.checkpoint.bodySourceRepair={...restored.report,...(!sourceRepair?{reusedFromWorkflowId:old.id}:{})};}
 return outputs;
}
