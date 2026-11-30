import {AGENT_REFINED_LOCAL_PAINT_REVISIONS} from '../public/retouch-agent-options.js';

export const USER_FACE_DIRECTION_VERSION='user-face-direction-2026-11-30-v1';
const assetId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const preferredFaceApproval=w=>w.faceApproval?.version===USER_FACE_DIRECTION_VERSION?w.faceApproval:w.faceBalance?.preserveApprovedVolume?w.faceBalance:w.faceApproval;
export const latestFaceReview=w=>[...w.steps].reverse().find(n=>['check','recheck'].includes(n.id)&&n.status==='done'&&n.output?.checks);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

export function prepareFaceDirection(w,value){
 const review=latestFaceReview(w),attempt=review?.attempts?.at(-1),person=w.steps.find(n=>n.id==='person'),face=w.steps.find(n=>n.id==='plan')?.output?.plan?.actions?.find(a=>a.id==='person'),selection=face?.parameters?.selection;
 if(value?.version!==USER_FACE_DIRECTION_VERSION||value.origin!=='user-feedback'||typeof value.feedback!=='string'||!value.feedback.trim()||value.feedback.length>1000)throw Error('面部方向需要明确的版本和用户反馈。');
 if(!AGENT_REFINED_LOCAL_PAINT_REVISIONS.includes(w.config.promptRevision)||w.config.style!=='cos'||w.config.paintLevel!==8||!w.config.tasks.includes('paint')||w.config.paintScope==='full-body'||person?.status!=='done'||!assetId(person.output?.inputAsset)||!assetId(person.output?.guidedProtection?.maskAsset)||person.output.guidedProtection.forInputAsset!==person.output.inputAsset||!person.output.childJobId||face?.skip||!selection||!['x','y','width','height'].every(k=>Number.isFinite(selection[k]))||selection.x<0||selection.y<0||selection.width<=0||selection.height<=0||selection.x+selection.width>1.000001||selection.y+selection.height>1.000001)throw Error('请在已有眼唇保护和明确选区的新版COS8人物结果上选择面部方向。');
 if(!review||!attempt?.id||!assetId(review.output.imageAsset)||value.reviewStep!==review.id||value.reviewAttemptId!==attempt.id||value.imageAsset!==review.output.imageAsset)throw Error('请选择当前最后一次检查的确切图片与尝试，历史结果不能替代当前候选。');
 return {version:USER_FACE_DIRECTION_VERSION,origin:'user-feedback',feedback:value.feedback.trim(),preserveApprovedVolume:true,approvedReference:{workflowId:w.id,assetId:review.output.imageAsset},selection:{...selection},sourceReviewWorkflow:w.id,sourceReviewStep:review.id,sourceReviewAttempt:attempt.id,sourceReviewAsset:review.output.imageAsset,originalAsset:w.steps[0].output.imageAsset,personJobId:person.output.childJobId,personInputAsset:person.output.inputAsset,identityMaskAsset:person.output.guidedProtection.maskAsset};
}

export async function faceDirectionReviewPending(service,w){
 const s=w.faceApproval,recheck=w.steps.find(n=>n.id==='recheck'),repair=w.steps.find(n=>n.id==='repair'),person=w.steps.find(n=>n.id==='person'),face=w.steps.find(n=>n.id==='plan')?.output?.plan?.actions?.find(a=>a.id==='person');
 if(s?.version!==USER_FACE_DIRECTION_VERSION||w.branchOrigin?.step!=='recheck'||w.branchOrigin.workflowId!==s.sourceReviewWorkflow||recheck?.status!=='pending'||recheck.attempts?.length||repair?.status!=='done'||repair.output?.skipped||repair.output?.imageAsset!==s.sourceReviewAsset||person?.output?.childJobId!==s.personJobId||person.output.inputAsset!==s.personInputAsset||person.output.guidedProtection?.maskAsset!==s.identityMaskAsset||w.steps[0].output.imageAsset!==s.originalAsset||!same(face?.parameters?.selection,s.selection)||w.steps.some(n=>!['recheck','deliver'].includes(n.id)&&n.status!=='done'))return false;
 try{
  const origin=await service.get(s.sourceReviewWorkflow),verified=prepareFaceDirection(origin,{version:s.version,origin:s.origin,feedback:s.feedback,reviewStep:s.sourceReviewStep,reviewAttemptId:s.sourceReviewAttempt,imageAsset:s.sourceReviewAsset});
  return same(origin.faceApproval,s)&&same(verified,s);
 }catch{return false;}
}

export function selectedFaceLegend(index,s){
 return {legend:`\n图${index}为用户本轮明确选定的面部方向，版本${USER_FACE_DIRECTION_VERSION}；用户反馈：${JSON.stringify(s.feedback)}。该图只确定鼻颊与发束的柔和体积和眼妆深浅，不是整图验收，也不证明其他项目通过。原片继续用于身份、现场光色、原生纹理及身体衣料对照。`,finalLegend:`\n本轮面部方向的最终约束：用户已在查看此候选后明确选择图${index}的强度。面部scope须核对当前鼻颊及发束保持该基准的可辨塑造、没有回退或变成只磨皮；本轮此前“继续加强”的指令和乐色外观参考仍可说明塑造方法，但不得要求超出用户已选择的柔和体积再加深。用户选择没有免除scope，其余实际执行项尤其收腰、指定横褶减淡仍独立检查。眼唇形状、身份、纹理、光影、接缝与色彩均须重新判断；黑白斑块、硬鼻沟、蜡面、身份或衣料不合格仍须失败。不得把选择面部方向写成用户接受整张成片，不修改任何旧失败结论。`};
}
