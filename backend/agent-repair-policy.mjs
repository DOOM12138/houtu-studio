import sharp from 'sharp';
import {applyProtectionMask} from '../lib/images.mjs';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';
import {AGENT_LOCAL_REPAIR_POLICY} from '../public/retouch-agent-options.js';

export const localRepairEnabled=config=>config.localRepairPolicy===AGENT_LOCAL_REPAIR_POLICY;
export const localRepairInstructions=`局部修复决策：先列明已通过项与失败项，保留已合格效果。局部对比的部位与编号以本次输入说明为准，不把腿部局部当作面部；没有可靠面部细节时不得臆测小区域坐标。风格强度不足、真实纹理大范围消失、重大身份或构图改变时，不自动重画整脸。仅有面部小范围唇线、发际或饰件被改动，且恢复本步原输入像素即可解决时，额外返回localRepair:{kind:"restore-source",stage:"person",confidence:0..1,evidence:具体可见依据,regions:[{x,y,width,height}]}。坐标一律为原图完整画幅的0..1比例，不是裁片内坐标。只框实际出错的最小区域，不含已经合格的眼妆、鼻颊塑形或发束。没有可靠范围或不适合恢复原像素时返回localRepair:null。程序只允许一次有界本机修复，随后重新验收；不能把计划写成修好了。`;

export function repairProposal(value){
 if(!value||value.kind!=='restore-source'||value.stage!=='person'||!Number.isFinite(value.confidence)||value.confidence<0||value.confidence>1||typeof value.evidence!=='string'||!value.evidence.trim()||!Array.isArray(value.regions)||value.regions.length<1||value.regions.length>3)return null;
 const regions=value.regions.map(r=>r&&Object.fromEntries(['x','y','width','height'].map(k=>[k,r[k]])));
 if(regions.some(r=>!r||!Object.values(r).every(Number.isFinite)||r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>1||r.y+r.height>1))return null;
 return {kind:value.kind,stage:value.stage,confidence:value.confidence,evidence:value.evidence.trim().slice(0,1000),regions};
}

export function repairDecision(w,check){
 const failed=check.checks.filter(c=>!c.pass).map(c=>c.key),passed=check.checks.filter(c=>c.pass).map(c=>c.key);
 const result=(kind,reason,extra={})=>({version:AGENT_LOCAL_REPAIR_POLICY,kind,reason,failedChecks:failed,preservedChecks:passed,extraImageGenerations:0,...extra});
 if(check.pass)return result('none','全部检查通过，保留成片，不再修图。');
 if(check.severity!=='minor')return result('pause','存在重大问题，保留当前结果和失败证据，等待明确的新分支处理。');
 if(!failed.length||failed.some(k=>!['identity','seams'].includes(k)))return result('pause','不属于可局部恢复的身份或接缝问题；保留通过项，从失败步骤制定新分支方案。');
 const proposal=repairProposal(check.repairProposal),person=w.steps.find(s=>s.id==='person'),plan=w.steps.find(s=>s.id==='plan')?.output?.plan,action=plan?.actions.find(a=>a.id==='person'),scope=action?.parameters?.selection;
 if(!proposal||proposal.confidence<.9)return result('pause','没有高置信度、可验证的局部恢复范围，不猜测修复位置。');
 if(!scope||action.skip||person?.status!=='done'||!person.output?.inputAsset||!person.output?.imageAsset)return result('pause','缺少已执行的局部人物范围或原输入检查点，不能自动恢复。');
 let area=0;for(const r of proposal.regions){if(r.x<scope.x-1e-9||r.y<scope.y-1e-9||r.x+r.width>scope.x+scope.width+1e-9||r.y+r.height>scope.y+scope.height+1e-9||r.width*r.height>scope.width*scope.height*.12)return result('pause','修复框超出已编辑范围，或覆盖过大，保留结果等待重新定位。');area+=r.width*r.height;}
 if(area>scope.width*scope.height*.2)return result('pause','局部恢复累计范围过大，不能借局部修复重做整脸。');
 const after=w.steps.slice(w.steps.indexOf(person)+1,w.steps.findIndex(s=>s.id==='check')),replay=[];
 for(const step of after){if(step.status!=='done')return result('pause','后续检查点尚未确定，暂不自动恢复。');if(step.output?.skipped)continue;if(!['subject-color','background-color','color'].includes(step.id))return result('pause','人物后包含不能安全重放的编辑，需在新分支逐步确认。');replay.push(step.id);}
 return result('restore-source','保留已通过效果，仅恢复有证据的小范围原输入像素，再按原参数重放本机调色并复查。',{stage:'person',regions:proposal.regions,evidence:proposal.evidence,confidence:proposal.confidence,replaySteps:replay,maxAttempts:1});
}

export async function restoreLocalSource(service,w,decision){
 if(decision.kind!=='restore-source')throw Error('没有获得局部恢复计划。');
 const person=w.steps.find(s=>s.id===decision.stage),source=await service.bytes(w.id,person.output.inputAsset),edited=await service.bytes(w.id,person.output.imageAsset),options={limitInputPixels:DESKTOP_PHOTO_PIXELS},a=await sharp(source,options).metadata(),b=await sharp(edited,options).metadata();
 if(a.width!==b.width||a.height!==b.height)throw Object.assign(Error('恢复源图与人物结果尺寸不一致。'),{code:'INPUT_REQUIRED'});
 const mask=Buffer.alloc(a.width*a.height);let minEdge=Infinity;
 for(const r of decision.regions){const left=Math.floor(r.x*a.width),top=Math.floor(r.y*a.height),right=Math.min(a.width,Math.ceil((r.x+r.width)*a.width)),bottom=Math.min(a.height,Math.ceil((r.y+r.height)*a.height));if(right-left<16||bottom-top<16)throw Object.assign(Error('恢复范围过小，不能可靠羽化。'),{code:'INPUT_REQUIRED'});minEdge=Math.min(minEdge,right-left,bottom-top);for(let y=top;y<bottom;y++)mask.fill(255,y*a.width+left,y*a.width+right);}
 const maskBytes=await sharp(mask,{raw:{width:a.width,height:a.height,channels:1}}).png().toBuffer(),report={},restored=await applyProtectionMask(source,edited,maskBytes,{report,featherPx:Math.min(24,Math.max(3,Math.floor(minEdge*.12)))}),saved=await service.workflows.putAsset(w.id,restored,'image/png',{derivedImage:true}),maskAsset=await service.workflows.putAsset(w.id,maskBytes,'image/png');
 return {imageAsset:saved.id,restorationMaskAsset:maskAsset.id,restorationSource:person.output.inputAsset,restorationBase:person.output.imageAsset,composition:report,aiRegenerated:false};
}
