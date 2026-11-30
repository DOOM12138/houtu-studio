import sharp from 'sharp';import {referenceInputs} from './feature-images.mjs';import {AGENT_LOCAL_PAINT_REVISION,AGENT_REFINED_LOCAL_PAINT_REVISIONS} from '../public/retouch-agent-options.js';
export async function storeAppearanceReferences(service,w,input){
 if(!AGENT_REFINED_LOCAL_PAINT_REVISIONS.includes(w.config.promptRevision)||w.config.style!=='cos'||w.config.paintLevel!==8||!w.config.tasks.includes('paint')||!Array.isArray(input)||!input.length||input.length>2)throw Error('面部厚涂外观参考需要新版COS8流程及1–2张明确参考');
 const refs=referenceInputs(input);if(refs.some(r=>r.role!=='style'))throw Error('此入口只接受风格参考，不替换身份');const saved=[];
 for(const r of refs){const bytes=await sharp(r.bytes).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).png().toBuffer(),asset=await service.workflows.putAsset(w.id,bytes,'image/png');saved.push({assetId:asset.id,title:r.title,guideRole:'appearance',origin:'user-uploaded-style-reference'});}return saved;
}
export function appearanceReviewInputs(w,index){const refs=AGENT_REFINED_LOCAL_PAINT_REVISIONS.includes(w.config.promptRevision)?w.overrides?.person?.appearanceReferences||[]:[];return {assets:refs.map(r=>r.assetId),legend:refs.map((r,i)=>`\n图${index+i}为用户提供的旧作风格参考，仅比较鼻颊层面、妆面精致度及发束亮带/灰面的塑造完成度，不复制参考人物身份、眼唇形状、发色或光向。不得以自然、保纹理代替达到用户要求的塑造。`).join('')};}
