import {AUTO_BODY_REFINEMENT_VERSION,AUTO_WRINKLE_REFINEMENT_VERSION} from '../public/retouch-agent-options.js';
import {paintDetailInputs} from './agent-paint-detail.mjs';
import {independentParts,unavailablePart} from './part-visibility.mjs';
export const BODY_PREFERENCE_INSTRUCTION_REVISION='auto-review-instructions-2026-11-29-r3';
export const bodyRefinementEnabled=config=>config?.bodyRefinement===AUTO_BODY_REFINEMENT_VERSION;
export const wrinkleRefinementEnabled=config=>config?.wrinkleRefinement===AUTO_WRINKLE_REFINEMENT_VERSION;
const requested=(config,key)=>bodyRefinementEnabled(config)&&(key==='legs'&&config.tasks.includes('shape')||key==='belly'&&config.tasks.includes('belly'))||wrinkleRefinementEnabled(config)&&key==='outfit'&&config.tasks.includes('outfit');
export const wrinkleInstructions=config=>wrinkleRefinementEnabled(config)?`默认轻柔去褶皱：outfit必须逐项给bodyPreference:{applicable:boolean,confidence:0..1,reasonCode:visible-fabric|not-visible|occluded-contour|pose-risk|proportion-risk|uncertain|user-excluded|no-removable-creases,reason:本图具体依据}。可见衣料存在可安全减淡的细碎杂褶时，applicable=true、reasonCode=visible-fabric，并给可靠selection及具体褶皱位置；不能仅因衣服没有异常或体型自然就跳过。无可整理杂褶、只有坐姿受力褶/结构褶时，applicable=false、reasonCode=no-removable-creases。保留接缝、滚边、红绳、印花、松量、覆盖范围、织物肌理和受力方向，不将衣料磨平，不借去褶皱修改身体轮廓。用户明确排除时优先。`:'';
const skippedReasons=new Set(['not-visible','occluded-contour','pose-risk','proportion-risk','uncertain','user-excluded','contour-not-confirmed']);
export const naturalBodyInstructions=config=>bodyRefinementEnabled(config)?`用户已启用自然美体偏好：轻柔瘦腿、整理可见腰腹外轮廓。它是明确的审美选择，不以诊断身体缺陷为前提；不能仅因“比例自然、姿态连贯、没有异常”就忽略偏好。先核对腿部与腰腹是否存在可安全编辑的可见外轮廓，保持关节、肢体长度、动作、自然体积、衣物覆盖、衣料纹样和背景直线。衣服覆盖不等于无法处理可见衣料外轮廓，但不能猜测衣下真实腹部形状；仅有衣褶时交给outfit，不冒充收腹。legs、belly每项另给bodyPreference:{applicable:boolean,confidence:0..1,reasonCode:visible-contour|not-visible|occluded-contour|pose-risk|proportion-risk|uncertain|user-excluded,reason:本图具体依据}。可见且适合自然微调时applicable=true、reasonCode=visible-contour，并给可靠selection及具体处理目标；belly同时给correctionType=contour或both。不适用时给具体原因，不能只写“已自然”。用户补充指令明确排除的部位优先，使用user-excluded并说明对应指令。不清楚时uncertain，不凭固定模板猜范围。`:'';

export function applyBodyPreference(item,config){
 if(!requested(config,item.key))return item;
 const p=item.bodyPreference;
 if(independentParts(config)&&(!item.visible||!p||typeof p.applicable!=='boolean'||!Number.isFinite(p.confidence)||typeof p.reason!=='string'||!p.reason.trim()))return {...unavailablePart(item,!item.visible?'本图未识别到可处理的'+item.key+'部位；只跳过本项，其他部位继续。':'本部位缺少可靠适用判断，只跳过本项，其他已识别部位继续。'),decisionOrigin:'independent-part-skip'};
 if(!p||typeof p.applicable!=='boolean'||!Number.isFinite(p.confidence)||p.confidence<0||p.confidence>1||typeof p.reason!=='string'||!p.reason.trim()||!(p.applicable?p.reasonCode===(item.key==='outfit'?'visible-fabric':'visible-contour'):skippedReasons.has(p.reasonCode)||item.key==='outfit'&&p.reasonCode==='no-removable-creases'))throw Error('自然美体需要逐项说明是否适用及具体原因：'+item.key);
 let applicable=p.applicable,reasonCode=p.reasonCode,reason=p.reason.trim().slice(0,1000);
 if(reasonCode==='user-excluded'&&!String(config.goal||'').trim())throw Error('美体排除理由缺少实际用户指令。');
 if(applicable&&(!item.visible||p.confidence<.85)){applicable=false;reasonCode=item.visible?'uncertain':'not-visible';reason=item.visible?'轮廓判断置信度不足，保留并等待确认。':'本图没有可靠可见范围，保留原样。';}
 if(applicable&&item.key==='belly'&&!['contour','both'].includes(item.correctionType)){applicable=false;reasonCode='contour-not-confirmed';reason='未确认可见腰腹外轮廓，不能把衣料褶皱当作收腹依据。';}
 if(applicable&&!item.selection){if(independentParts(config))return {...unavailablePart(item,'本部位缺少可靠局部范围，只跳过本项，其他已识别部位继续。'),decisionOrigin:'independent-part-skip'};throw Error('自然美体缺少可靠局部范围：'+item.key);}
 const observedDecision=item.observedDecision||item.decision,fabricOnly=!applicable&&item.key==='belly'&&item.correctionType==='fabric'&&observedDecision==='edit',decision=applicable||fabricOnly?'edit':reasonCode==='uncertain'?'uncertain':'keep';
 return {...item,observedDecision,decision,decisionOrigin:fabricOnly?'observed-fabric-only':'body-refinement-preference',suggestion:applicable?(item.suggestion||naturalBodyTarget(item.key)):item.suggestion,bodyPreference:{requested:true,applicable,confidence:p.confidence,reasonCode,reason}};
}
export function naturalBodyTarget(key){return key==='outfit'?'轻柔减淡已确认杂褶，保留受力褶、结构线、纹样和织物肌理。':key==='legs'?'在本图可见腿部轮廓做轻柔且可辨的自然瘦腿，固定膝踝、长度、动作及袜纹，不追求统一细长体型。':key==='arms'?'只按实际可见证据整理手臂轮廓，保留肩肘腕位置、长度、手指和姿态。':'只对可靠可见的腰腹/衣料外轮廓做适度自然收整，保留胸腰胯衔接、衣物覆盖和结构纹样，不推测衣下身体。';}
export function bodyPreferenceAction(action,edits){
 const chosen=edits.filter(i=>i.bodyPreference?.applicable);
 if(!chosen.length||!['shape','belly','outfit'].includes(action.id))return action;
 return {...action,prompt:edits.map(i=>`${naturalBodyTarget(i.key)}本图依据：${i.evidence}。本步目标：${i.suggestion}。`).join('\n'),preferenceApplied:true};
}
export function bodyCheckInstructions(config,plan){
 if(!bodyRefinementEnabled(config)&&!wrinkleRefinementEnabled(config))return '';
 const fabricCheck=wrinkleRefinementEnabled(config)?'去褶皱须独立对照原图与成片同坐标衣料：已安排的杂褶应有可辨减淡；不得用瘦腿或收腰变化代替。结构褶、受力方向、印花、绳结和织物纹理仍须保留；完全无变化、塑料磨平或纹样损失均不通过。':'';
 const actions=(plan?.actions||[]).filter(a=>['shape','belly'].includes(a.id)&&!a.skip);
 return fabricCheck+`自然美体验收：实际安排的轮廓任务${JSON.stringify(actions.map(({id,parameters})=>({id,selection:parameters?.selection,parts:parameters?.parts,correctionType:parameters?.correctionType})))}。scope必须分别说明原图与成片的可见腿部/腰侧轮廓变化；不能用“没有异常、总体自然”或节点已调用代替完成证据。自然微调可以轻柔，但完全看不出改变时须如实不通过；仅衣褶明暗减弱不能当作腰腹外轮廓收整。保持膝踝、长度、姿态、自然体积、袜纹、衣物覆盖和背景几何；过度收窄或连带变形也不能通过。明确跳过的部位不强行要求变化。以实际输入说明中的同坐标局部对比判断细节，整图用于检查整体比例和取景。`;
}
export async function bodyCheckDetails(service,id,before,after,config,plan,startIndex){
 if(!bodyRefinementEnabled(config)&&!wrinkleRefinementEnabled(config))return {inputs:[],legends:[]};
 const inputs=[],legends=[];
 for(const key of ['shape','belly',...(wrinkleRefinementEnabled(config)?['outfit']:[])]){const a=plan?.actions?.find(a=>a.id===key);if(!a||a.skip||!a.parameters?.selection)continue;const pair=await paintDetailInputs(service,id,before,after,a.parameters.selection),first=startIndex+inputs.length,label=key==='shape'?'四肢/腿部':key==='outfit'?'衣料杂褶':'腰侧轮廓及相邻衣料';inputs.push(...pair);legends.push(`图${first}原图${label}局部，图${first+1}修后同坐标局部；不放大补造细节，大选区仅缩小至1600长边。`);}
 return {inputs,legends};
}
