import {MASK_EVIDENCE_POLICY,prepareMaskEvidence,maskEvidencePrompt,validateMaskEvidence} from './mask-evidence.mjs';
import {agentActions} from '../public/retouch-agent-options.js';
import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';
import {checkPrompt,validateAgentCheck} from './agent-planning.mjs';
export const CLOUD_AGENT_VERSION='agent-cloud-models-v3';
export const MASK_CHECK_VERSION='agent-mask-check-v3-tiny-garment-edges';
export const needsSubject=config=>agentActions(config).some(id=>['person','belly','clean','shape','outfit','skin','subject-color','background-color','small','effects'].includes(id));
export const cloudInternalAction=(config,id)=>!!config.hardwarePolicy&&(id==='subject'?needsSubject(config):id==='upscale'&&config.tasks.includes('upscale'));
export function cloudInternalPrompt(config,id){
 if(id==='subject')return '任务：为附图制作一张用于照片编辑的二值分割标签图，只输出标签图。前景类别为画面中的主角及其全部可见衣物、头发、饰件和随身物品，像素值为255（白色）；其余背景像素值为0（黑色）。严格保持附图的宽高比、取景、位置和外轮廓，不新增、移除或改造照片中的对象。前景内部的衣纹、印花、绳结、垂饰和金属装饰也标为白色，不按它们原有的明暗或颜色挖孔；只有原图中确实能看到背景的空隙才标黑色。边缘可使用少量灰阶抗锯齿。输出不含照片纹理、文字、图例、描边或额外画面。';
 if(id==='upscale')return '仅对当前成片做细节增强与清晰度提升，尽可能输出原生4K长边。逐像素尊重原有构图、身份、眼型、妆容、发色、服装纹样、光向与颜色；不再次执行厚涂、瘦身、换背景或增加特效。皮肤、发丝与织物纹理清楚但不过锐，不产生新五官、文字或重复细节。保持当前媒介和宽高比。输出一张增强后的图片。';
 throw Error('此节点没有获得云端模型执行授权。');
}
export const maskCheckPrompt=()=> '图片1为原图，图片2为待验证的主体黑白蒙版，图片3为同坐标绿色覆盖叠加图。只分析原图实际可见的对象，不能生成图或调用工具。核对位置比例、面部及主要发团、躯干服装、手脚和实际可见的主要道具是否覆盖；背景、路人和灯具应排除。不因原图没有托盘或无法确认额外道具而判定缺失。放宽范围仅限少量孤立发梢、细发丝（包括脸颊与颈侧的零星细发）、小型头饰细环，以及遮挡边界上孤立、极小的衣边细缝。tiny-garment-edge仅指主要服装区域已完整覆盖时、指间或相似遮挡处少量可见衣边薄片的微小缺口；不能把漏掉手指、手掌、胸衣主体、躯干服装块或主要道具归入此类，不能把背景误选、成片缺口或长段轮廓缺失归入此类。只有全部缺陷确实局限于上述微小细节时，minorDetailGapsOnly才可为true。这些轻微缺口可以保留为瑕疵，但不能称作精确抠图。漏掉面部、主要发团、肢体、服装块、主要道具，或者整体错位、背景误选、大面积缺口或溢出，均不可放宽。完整性complete及边缘edgesAcceptable仍按严格标准报告；轻微瑕疵另报minorDetailGapsOnly、minorGapTypes和coreComplete、majorEdgeDefects，由程序决定容差。只返回JSON {aligned:boolean,complete:boolean,backgroundExcluded:boolean,edgesAcceptable:boolean,confidence:0..1,coreComplete:boolean,majorEdgeDefects:boolean,minorDetailGapsOnly:boolean,minorGapTypes:[仅可填hair-tip或thin-headpiece或tiny-garment-edge；其他缺陷填other],summary:中文具体证据与瑕疵说明}。无法判断主体完整性时coreComplete=false，无法判断严重边缘问题时majorEdgeDefects=true。不要识别真人姓名。';
export function validateCloudMask(value){
 if(!value||!['aligned','complete','backgroundExcluded','edgesAcceptable'].every(k=>typeof value[k]==='boolean')||!Number.isFinite(value.confidence)||value.confidence<0||value.confidence>1||typeof value.summary!=='string')throw Error('云端蒙版检查没有返回完整依据。');
 const strict=['aligned','complete','backgroundExcluded','edgesAcceptable'].every(k=>value[k]);
 const types=value.minorGapTypes;
 const minorOnly=value.aligned&&value.backgroundExcluded&&value.coreComplete===true&&value.majorEdgeDefects===false&&value.minorDetailGapsOnly===true&&Array.isArray(types)&&types.length>0&&types.every(k=>['hair-tip','thin-headpiece','tiny-garment-edge'].includes(k));
 return {...Object.fromEntries(['aligned','complete','backgroundExcluded','edgesAcceptable'].map(k=>[k,value[k]])),confidence:value.confidence,summary:value.summary.slice(0,1800),version:MASK_CHECK_VERSION,coreComplete:value.coreComplete??null,majorEdgeDefects:value.majorEdgeDefects??null,minorDetailGapsOnly:value.minorDetailGapsOnly===true,minorGapTypes:Array.isArray(types)?types:[],toleranceApplied:!strict&&!!minorOnly&&value.confidence>=.85,pass:value.confidence>=.85&&value.coreComplete!==false&&value.majorEdgeDefects!==true&&(strict||minorOnly)};
}
const inputRequired=message=>Object.assign(Error(message),{code:'INPUT_REQUIRED'});
export async function subjectMaskOverlay(original, mask) {
 const image = await sharp(original).rotate().toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true});
 const matte = await sharp(mask).greyscale().raw().toBuffer({resolveWithObject:true});
 const alpha=matte.data;
 const {width,height}=image.info;
 if(matte.info.width!==width||matte.info.height!==height)throw Error('蒙版与原图叠加尺寸不一致。');
 for(let p=0;p<alpha.length;p++){
  const amount=alpha[p]/255*.38;
  for(let c=0;c<3;c++)image.data[p*3+c]=Math.round(image.data[p*3+c]*(1-amount)+[36,193,120][c]*amount);
 }
 return sharp(image.data,{raw:{width,height,channels:3}}).png().toBuffer();
}

export async function cloudSubject(service,w,node,token,run,inputAsset){
 const reused=w.subjectMaskCandidate;if(reused&&reused.forInputAsset!==inputAsset)throw inputRequired('候选蒙版属于其他输入，不能直接继承。');
 const rendered=reused?{imageAsset:reused.assetId,maskCandidateSource:reused,engine:'saved-mask-candidate'}:await service.renderImage(w,node,token,run,inputAsset,{id:'subject',parameters:{}}),source=await service.workflows.asset(w.id,inputAsset),bytes=await service.bytes(w.id,rendered.imageAsset),mask=await sharp(bytes,{limitInputPixels:DESKTOP_PHOTO_PIXELS}).flatten({background:'black'}).removeAlpha().greyscale().resize(source.width,source.height,{fit:'fill'}).png().toBuffer(),saved=await service.workflows.putAsset(w.id,mask,'image/png'),stats=await sharp(mask).stats();
 const pixels=await sharp(mask).raw().toBuffer();let white=0,black=0;for(const value of pixels){if(value>=245)white++;if(value<=10)black++;}const metrics={whiteFraction:white/pixels.length,blackFraction:black/pixels.length,softFraction:1-(white+black)/pixels.length};
 const candidate={...rendered,imageAsset:inputAsset,estimatedMask:saved.id,origin:reused?'reused-mask-candidate':'cloud-generated-mask',engine:reused?'saved-mask-candidate':'ChatGPT-image',localNeuralInference:false,maskMetrics:metrics};await service.partial(w.id,node.id,token,candidate);
 if(stats.channels[0].mean<1||stats.channels[0].mean>250||metrics.whiteFraction<.005||metrics.blackFraction<.005||metrics.softFraction>.25)throw inputRequired('云端蒙版覆盖或黑白分区异常，请确认或上传白色保留主体的蒙版，原请求不会重发。');
 const overlay=await subjectMaskOverlay(await service.bytes(w.id,inputAsset),mask);
 const [preview,overlayPreview]=await Promise.all([service.preview(w.id,mask),service.preview(w.id,overlay)]);
 let evidence=null,inputs=[w.steps[0].output.previewAsset,preview,overlayPreview],prompt=maskCheckPrompt();
 if(w.config?.maskReviewPolicy===MASK_EVIDENCE_POLICY){
  const original=await service.bytes(w.id,inputAsset),inspection=w.steps.find(s=>s.id==='inspect')?.output||{};
  evidence=service.maskEvidence?await service.maskEvidence(original,mask,overlay,inspection):await prepareMaskEvidence(original,mask,overlay,inspection);
  const sheet=await service.workflows.putAsset(w.id,evidence.image,'image/png');inputs=[sheet.id];prompt=maskEvidencePrompt(evidence.report);candidate.maskEvidence={...evidence.report,sheetAsset:sheet.id};
 }
 candidate.maskOverlay=overlayPreview;candidate.maskPreview=preview;
 await service.partial(w.id,node.id,token,{...candidate,maskCheckInputs:inputs});
 const result=await service.analyzeCloud(w,node,token,run,inputs,prompt),baseReview=validateCloudMask(result.value),review=evidence?validateMaskEvidence(baseReview,result.value,evidence):baseReview;
 await service.partial(w.id,node.id,token,{...candidate,maskReview:review,analysis:result.receipt});
 if(!review.pass)throw inputRequired((review.evidenceStatus==='contradictory'?'蒙版检查证据不一致，已暂停；请复核已有蒙版，不会重新出图。':review.evidenceStatus==='incomplete'?'蒙版逐项证据不完整，已暂停。':'云端蒙版检查未通过。')+(review.evidenceReason?' '+review.evidenceReason:'')+(review.summary?' '+review.summary:''));
 return {...candidate,estimatedMask:null,maskAsset:saved.id,requiresReview:false,maskReview:review,analysis:result.receipt};
}
export async function cloudUpscale(service,w,node,token,run,inputAsset){
 const source=await service.workflows.asset(w.id,inputAsset);if(Math.max(source.width,source.height)>=4096)return {imageAsset:inputAsset,engine:null,localNeuralInference:false,report:{skipped:true,reason:'当前图片已达到4K长边，保留原尺寸与像素。'}};
 const rendered=await service.renderImage(w,node,token,run,inputAsset,{id:'upscale',parameters:{}});await service.partial(w.id,node.id,token,{...rendered,localNeuralInference:false});
 const preview=await service.preview(w.id,await service.bytes(w.id,rendered.imageAsset)),before=await service.preview(w.id,await service.bytes(w.id,inputAsset)),config={...w.config,tasks:['upscale'],style:'natural'},result=await service.analyzeCloud(w,node,token,run,[before,preview],'这是放大前后对照，只允许细节增强；不能改变原画风、身份、场景或颜色。'+checkPrompt(config)),review=validateAgentCheck(result.value,config);
 if(!review.pass){await service.partial(w.id,node.id,token,{...rendered,quality:review,analysis:result.receipt,localNeuralInference:false});throw inputRequired('云端4K细节增强检查未通过，结果保留；请检查后建立新分支，不会自动重复出图。');}
 const child=await service.workflows.get(rendered.childWorkflowId),compose=child.steps.find(s=>s.id==='compose')?.output,raw=compose?.rawAsset||child.steps.find(s=>s.id==='generate')?.output?.rawAsset||child.steps.find(s=>s.id==='generate')?.output?.imageAsset,native=raw?await service.workflows.asset(child.id,raw):null,delivered=await service.workflows.asset(w.id,rendered.imageAsset);
 return {...rendered,engine:'ChatGPT-image',quality:review,analysis:result.receipt,localNeuralInference:false,report:{runtime:'cloud',method:'云端细节增强；交付尺寸必要时由普通插值调整，不冒充本机Real-ESRGAN或原生4K细节证明',nativeGenerated:native?{width:native.width,height:native.height}:null,delivered:{width:delivered.width,height:delivered.height},resizedForDelivery:native?native.width!==delivered.width||native.height!==delivered.height:null}};
}
