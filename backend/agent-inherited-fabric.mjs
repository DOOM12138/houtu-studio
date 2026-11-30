import sharp from 'sharp';
import {AGENT_LOCAL_PAINT_REVISION,AGENT_REFINED_LOCAL_PAINT_REVISIONS} from '../public/retouch-agent-options.js';
import {detailReviewBox} from './agent-paint-detail.mjs';
export async function inheritConfirmedFabric(service,w,inputAsset){
 if(!AGENT_REFINED_LOCAL_PAINT_REVISIONS.includes(w.config.promptRevision))return null;
 const body=['belly','outfit','skin'],sameBody=prior=>prior.projectId===w.projectId&&prior.photoId===w.photoId&&prior.steps[0].output.imageAsset===w.steps[0].output.imageAsset&&body.every(id=>{const a=w.steps.find(n=>n.id===id),b=prior.steps.find(n=>n.id===id);return a?.status==='done'&&b?.status==='done'&&a.output.imageAsset===b.output.imageAsset;});
 let ancestor=w.branchOrigin?.workflowId;const visited=new Set([w.id]),limit=w.config.promptRevision===AGENT_LOCAL_PAINT_REVISION?16:8;
 for(let depth=0;ancestor&&depth<limit;depth++){
  if(visited.has(ancestor))throw Error('衣料继承来源形成循环');visited.add(ancestor);
  const prior=await service.get(ancestor);if(!sameBody(prior))return null;
  const review=[...prior.steps].reverse().find(n=>['check','recheck'].includes(n.id)&&n.status==='done'&&n.output?.checks);
  const finish=prior.faceBalance?.fabricFoldPreference?prior.faceBalance:w.config.promptRevision===AGENT_LOCAL_PAINT_REVISION&&prior.guidedFinish?prior.steps.find(n=>n.id==='check')?.output?.inheritedFabric:null;
  if(finish?.fabricFoldPreference==='reduce-visible-fold'&&review?.output.pass&&review.output.checks.length===6&&review.output.checks.every(c=>c.pass)){
   const r=w.steps.find(n=>n.id==='plan')?.output?.plan.actions.find(a=>a.id==='outfit')?.parameters?.selection,original=prior.steps.find(n=>n.id==='plan')?.output?.plan.actions.find(a=>a.id==='outfit')?.parameters?.selection;
   if(!r||JSON.stringify(r)!==JSON.stringify(original)||r.width*r.height>.02)throw Error('衣料继承选区与原检查不匹配');
   const current=await service.bytes(w.id,inputAsset),accepted=await service.bytes(prior.id,review.output.imageAsset),a=await sharp(current).metadata(),b=await sharp(accepted).metadata();if(a.width!==b.width||a.height!==b.height)throw Error('衣料继承尺寸不匹配');
   const box=detailReviewBox(r,a.width,a.height),tile=await sharp(accepted).extract(box).png().toBuffer(),bytes=await sharp(current).composite([{input:tile,left:box.left,top:box.top}]).png().toBuffer(),asset=await service.workflows.putAsset(w.id,bytes,'image/png',{derivedImage:true});
   return {imageAsset:asset.id,report:{version:w.config.promptRevision===AGENT_LOCAL_PAINT_REVISION?'inherited-confirmed-fabric-2026-11-30-v2':'inherited-confirmed-fabric-2026-11-30-v1',sourceWorkflowId:prior.id,sourceReviewAttempt:review.attempts.at(-1).id,sourceAsset:review.output.imageAsset,inputAsset,selection:r,fabricFoldFocus:finish.fabricFoldFocus,fabricFoldPreference:finish.fabricFoldPreference,extraImageGenerations:0,requiresFreshReview:true}};
  }
  ancestor=prior.branchOrigin?.workflowId;
 }
 return null;
}
