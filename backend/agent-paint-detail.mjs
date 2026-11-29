import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';
import {AGENT_LOCAL_PAINT_REVISION,AGENT_LEGACY_LOCAL_PAINT_REVISION} from '../public/retouch-agent-options.js';
import {EYE_TONE_FINISH_VERSION} from '../lib/eye-tone-finish.mjs';

export const scopedPaint=config=>[AGENT_LOCAL_PAINT_REVISION,AGENT_LEGACY_LOCAL_PAINT_REVISION].includes(config.promptRevision)&&config.tasks.includes('paint')&&config.style==='cos'&&config.paintLevel===8&&config.paintScope!=='full-body';
export function recomposedPersonCheckpoint(old,job,child,requested,step){
 const person=old.steps.find(n=>n.id==='person');
 const savedFinish=child?.steps.find(n=>n.id==='compose')?.output?.composition?.stages?.find(s=>s.eyeToneFinish)?.eyeToneFinish,finishFields=v=>JSON.stringify(v&&Object.fromEntries(['version','origin','contrast','exposure','regions'].map(k=>[k,v[k]]))),toneOnly=savedFinish?.version===EYE_TONE_FINISH_VERSION&&savedFinish.changedPixels>0&&job?.eyeToneFinish?.version===EYE_TONE_FINISH_VERSION&&finishFields(savedFinish)===finishFields(job.eyeToneFinish)&&job.maskAsset&&job.maskAsset===person?.output?.guidedProtection?.maskAsset;
 if(step!=='subject-color'||![AGENT_LOCAL_PAINT_REVISION,AGENT_LEGACY_LOCAL_PAINT_REVISION].includes(old.config.promptRevision)||person?.status!=='done'||job?.status!=='done'||job.id!==person.output.childJobId||job.requestKey!==person.output.requestKey||job.sourceWorkflowId!==old.id||job.sourceAsset!==person.output.inputAsset||!(job.targetMaskOverride&&job.compositionTargetMaskAsset||toneOnly)||job.rawAsset!==requested.rawAsset)throw Error('仅可继承同一人物输入与原始出图的已完成重合成。');
 const generated=child?.steps.find(n=>n.id==='generate'),composed=child?.steps.find(n=>n.id==='compose'),attempt=composed?.attempts.at(-1);
 if(child?.id!==job.workflowId||generated?.status!=='done'||generated.attempts.length!==1||generated.output.rawAsset!==requested.rawAsset||composed?.status!=='done'||composed.attempts.length<2||attempt?.id!==requested.attemptId||!composed.output.imageAsset)throw Error('重合成检查点不匹配；不能替换为另一张AI生成结果。');
 return {workflowId:child.id,imageAsset:composed.output.imageAsset,rawAsset:requested.rawAsset,attemptId:attempt.id,targetMaskAsset:job.compositionTargetMaskAsset||job.targetMaskAsset,...(toneOnly?{eyeToneFinish:savedFinish,identityProtectionMaskAsset:job.maskAsset}:{}),jobId:job.id,aiRegenerated:false};
}
export function scopedPaintPrompt(action,refs,{override='',revision=AGENT_LOCAL_PAINT_REVISION}={}){
 const selected=!!action.parameters?.selection,start=selected?3:2;
 return ['面部COS质感厚涂，8/10 强厚涂。真人身份和摄影光向不变，编辑选区内的眼妆、面部体积及相邻发束。',
 selected?'图1是实际面部编辑裁片，图2是同一人物的完整上下文，只核对身份、色温与光向，不编辑图2。返回图1原取景与长宽比。':'图1是当前编辑图，仅处理实际可见的面部及相邻发际，不改变完整取景。',
 revision===AGENT_LOCAL_PAINT_REVISION?'强度8以连续细腻的形体转面、发束层次和原生材质体现，不按黑白反差大小打分。在原片主光下细化鼻梁、鼻侧、上颊到颊下的中间调与柔和软影，保留自然体积；发束有层间明暗且仍可辨单丝。眼妆已有层次时沿用原有深浅，不强制加黑眼窝和眼尾。禁止黑眼圈、鼻侧黑沟、抬白颊面、灰白孤岛或下颌描边。变化须在材质、转面与真实细节中可辨，不能只做磨皮或把全脸提白。':'先完成三组清楚可辨的变化：①沿原眼型和原妆色加深眼睑、眼窝及眼尾的层次，让原虹膜明暗与高光清楚；②按原主光组织受光颊面、鼻侧和颊下的亮面、灰面与软影，形成明显而连续的立体塑形；③按实际发束区分灰白底色、层间阴影与暖反光，保留束内细丝。强度8要求这些变化可见，不能以几乎不变或只磨皮交付。',
 '增强的是明暗与妆面层次，保留原眼型、眼距、视线、瞳色、唇线、脸型和自然不对称，不换脸、不放大眼睛。妆色不变，允许在原妆范围内加强深浅和清晰度。',
 '皮肤细小明暗与面部大块面分别保留：眼下、鼻翼旁、上颊的原有颗粒、粉底细纹及小痣不能变成均匀色块。不要降噪磨皮、整体模糊或生成假毛孔；强化体积时保留真实微纹理。头发亮面内仍须可见细丝，避免油亮平滑色带。',
 '保持原白平衡、主光方向与脸颈光色，不统一提白、不增加人为单侧光。选区外保持原图；边界自然回贴，不拉扯发缘、饰件、衣领或背景。不要粗刷痕、乱线、碎色和硬切色块。',
 ...refs.map((r,i)=>`图${start+i}仅用于${({design:'核对角色饰件',lighting:'借鉴明暗组织',appearance:'借鉴材质层次'})[r.guideRole]||'本步视觉参考'}，不复制参考人物或改变目标妆色。`),
 override||action.prompt,'输出一张实际编辑图片，不输出说明、文字或水印。'].filter(Boolean).join('\n');
}

export function detailReviewBox(selection,width,height){
 if(!selection||![selection.x,selection.y,selection.width,selection.height].every(Number.isFinite)||selection.x<0||selection.y<0||selection.width<=0||selection.height<=0||selection.x+selection.width>1.000001||selection.y+selection.height>1.000001)throw Error('面部细节复核范围无效。');
 const left=Math.floor(selection.x*width),top=Math.floor(selection.y*height);
 return {left,top,width:Math.min(width-left,Math.ceil(selection.width*width)),height:Math.min(height-top,Math.ceil(selection.height*height))};
}
export async function paintDetailInputs(service,id,before,after,selection){
 const opts={limitInputPixels:DESKTOP_PHOTO_PIXELS},m=await sharp(before,opts).metadata(),n=await sharp(after,opts).metadata();
 if(m.width!==n.width||m.height!==n.height)throw Error('前后图尺寸不同，不能进行同坐标细节验收。');
 const box=detailReviewBox(selection,m.width,m.height);
 return Promise.all([before,after].map(async b=>{const image=await sharp(b,opts).extract(box).resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).png().toBuffer();return (await service.workflows.putAsset(id,image,'image/png')).id;}));
}
export function scopedPaintCheckPrompt(config,plan){
 const actions=plan?.actions||[],face=actions.find(a=>a.id==='person');
 const detail=face&&!face.skip&&face.parameters?.selection;
 return `${detail?'比较图1原图整图、图2修后整图、图3原图面部同坐标细节、图4修后同坐标细节。图3和图4未放大补细节，图1和图2只用于整体一致性；面部纹理以图3和图4实际可见信息为准。':'比较图1原图整图、图2修后整图。本次没有已执行的面部局部选区，不存在图3或图4；面部明确跳过时不要求厚涂变化。'}只分析，不生成或调用工具。
本轮是面部COS厚涂8/10，允许范围${JSON.stringify(face?.parameters?.selection||null)}。只在该范围评估眼妆层次、颊鼻体积和相邻发束的厚涂表现，不要求修改选区外的腰间长发、躯干、衣物或四肢。其他实际执行项${JSON.stringify(actions.map(({id,skip,parameters})=>({id,skip,selection:parameters?.selection||null})))}；明确跳过项不以未变化判失败。
${config.promptRevision===AGENT_LOCAL_PAINT_REVISION?'scope：8/10核对鼻颊的连续柔和转面、材质层次、相邻发束及真实细节的可辨改善。原有眼妆已清楚时允许沿用深浅，不要求加黑眼窝或扩大白色高光；不得以黑白反差、黑眼圈或下颌暗条充当厚涂。只美颜、磨平、全脸提白或几乎没有材质及体积改善时不通过。用户明确选定的自然体积方向须按实际参考图核对，不要求改变被保护的眼唇造型。':'scope：8/10需要面部原有眼妆眼神层次、连续的受光颊面/鼻侧/颊下塑形和选区内相邻发束明暗都有明显可辨的变化；几乎不变、只美颜或全脸提亮不通过。只按输入真正可见的细节判断，不要求补造原图看不清的睫毛虹膜。'}
identity：眼型、眼距、视线、瞳色、唇线、颌线、表情及自然不对称应保留，允许原妆范围内加强深浅，但不换妆色或换脸。lighting/color：保持现场主光、白平衡和脸颈受光关系，不抬白或人为重做单侧光。seams：检查发际、两颊、下巴衣领边界，不能有硬边、色圈、错位或旧轮廓双边。
${detail?'texture为必检项：对照图3和图4的眼下、鼻翼旁、上颊皮肤/粉底细纹与发丝。':'texture为必检项：只对照图1、图2实际可辨的纹理，面部明确跳过时不要求其发生变化。'}真实可见细节被抹平、变成均匀色块、蜡面或塑料发束时必须false；不要用整图缩图的模糊代替局部证据，也不要把保留微纹理的正常大块面明暗塑形误判为丢纹理。纹理失败时先恢复细节，不能再靠磨皮加深风格。
保留严格门槛，按真实可见证据返回JSON {pass:boolean,severity:minor|major,summary:中文具体结论,checks:[{key:scope|identity|lighting|seams|color|texture,pass:boolean,note:中文具体部位与证据}],repairable:boolean,repairStage:person|skin|null,repairPrompt:仅针对允许范围的建议}。6项各一条，任何一项不通过均不得宣称合格。`;
}
