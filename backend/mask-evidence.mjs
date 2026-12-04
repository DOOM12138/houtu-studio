import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';
export const MASK_EVIDENCE_POLICY='mask-evidence-2026-12-03-v1';
export const MASK_REVIEW_PARTS=['face','hair','clothing','arms-hands','legs-feet','accessories','props','background'];
const boxValid=b=>b&&['x','y','width','height'].every(k=>Number.isFinite(b[k]))&&b.x>=0&&b.y>=0&&b.width>0&&b.height>0&&b.x+b.width<=1.000001&&b.y+b.height<=1.000001;
const pixelBox=(b,w,h)=>{const left=Math.min(w-1,Math.floor(b.x*w)),top=Math.min(h-1,Math.floor(b.y*h));return {left,top,width:Math.max(1,Math.min(w-left,Math.ceil(b.width*w))),height:Math.max(1,Math.min(h-top,Math.ceil(b.height*h)))};};
const digest=b=>createHash('sha256').update(b).digest('hex');
// Fixed diagnostic labels use a small built-in bitmap alphabet. No host fonts,
// SVG renderer or first-use font-cache scan belongs on the review critical path.
const labelGlyphs={
 A:[14,17,17,31,17,17,17],B:[30,17,17,30,17,17,30],C:[14,17,16,16,16,17,14],D:[30,17,17,17,17,17,30],E:[31,16,16,30,16,16,31],F:[31,16,16,30,16,16,16],G:[14,17,16,23,17,17,15],H:[17,17,17,31,17,17,17],I:[31,4,4,4,4,4,31],J:[7,2,2,2,18,18,12],K:[17,18,20,24,20,18,17],L:[16,16,16,16,16,16,31],M:[17,27,21,21,17,17,17],N:[17,25,21,19,17,17,17],O:[14,17,17,17,17,17,14],P:[30,17,17,30,16,16,16],Q:[14,17,17,17,21,18,13],R:[30,17,17,30,20,18,17],S:[15,16,16,14,1,1,30],T:[31,4,4,4,4,4,4],U:[17,17,17,17,17,17,14],V:[17,17,17,17,17,10,4],W:[17,17,17,21,21,21,10],X:[17,17,10,4,10,17,17],Y:[17,17,10,4,4,4,4],Z:[31,1,2,4,8,16,31],'/':[1,2,2,4,8,8,16],' ':[0,0,0,0,0,0,0]
};
function evidenceLabel(text){
 const width=400,height=34,scale=3,data=Buffer.alloc(width*height*3,255);
 if(8+text.length*18>width)throw Error('Evidence label is too wide.');
 for(const [i,char]of [...text].entries()){
  const glyph=labelGlyphs[char];if(!glyph)throw Error('Unsupported evidence label.');
  for(let y=0;y<7;y++)for(let x=0;x<5;x++)if(glyph[y]&(1<<(4-x)))for(let dy=0;dy<scale;dy++)for(let dx=0;dx<scale;dx++){
   const p=((5+y*scale+dy)*width+8+i*18+x*scale+dx)*3;data[p]=data[p+1]=data[p+2]=0;
  }
 }
 return {input:data,raw:{width,height,channels:3}};
}
export function opacityEvidence(data,width,height,box){
 if(!boxValid(box))throw Error('蒙版复核选区无效。');const r=pixelBox(box,width,height);let white=0,black=0,sum=0;
 for(let y=r.top;y<r.top+r.height;y++)for(let x=r.left;x<r.left+r.width;x++){const a=data[y*width+x];white+=a>=245;black+=a<=10;sum+=a;}
 const pixels=r.width*r.height;return {box:{...box},whiteFraction:white/pixels,blackFraction:black/pixels,meanOpacity:sum/(255*pixels)};
}
export async function prepareMaskEvidence(original,mask,overlay,inspection={}){
 const options={limitInputPixels:DESKTOP_PHOTO_PIXELS},m=await sharp(mask,options).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true});
 const source=await sharp(original,options).rotate().png().toBuffer(),sourceMeta=await sharp(source).metadata(),width=sourceMeta.width,height=sourceMeta.height;
 if(m.info.width!==width||m.info.height!==height)throw Error('蒙版证据与当前输入尺寸不一致。');
 const rows=[{key:'FULL FRAME',box:{x:0,y:0,width:1,height:1},height:600}];
 for(const key of ['face','outfit','arms','legs']){const part=inspection.photoReview?.find(p=>p.key===key&&p.visible===true&&boxValid(p.selection));if(part)rows.push({key:key.toUpperCase(),box:part.selection,height:260});}
 const cell=400,header=34,fullHeight=rows.reduce((s,r)=>s+r.height+header,0),layers=[],metrics=[];let y=0;
 for(const row of rows){const crop=pixelBox(row.box,width,height);metrics.push({key:row.key,...opacityEvidence(m.data,width,height,row.box)});
  for(const [i,bytes]of [source,mask,overlay].entries()){
   const image=await sharp(bytes,options).extract(crop).resize(cell,row.height,{fit:'contain',background:i===1?'black':'#eeeeee'}).removeAlpha().raw().toBuffer({resolveWithObject:true});
   layers.push({...evidenceLabel(`${row.key} / ${['SOURCE','MASK','COVERAGE'][i]}`),left:i*cell,top:y},{input:image.data,raw:{width:image.info.width,height:image.info.height,channels:image.info.channels},left:i*cell,top:y+header});
  }y+=row.height+header;
 }
 const image=await sharp({create:{width:cell*3,height:fullHeight,channels:3,background:'white'}}).composite(layers).png().toBuffer();
 const mapping={face:'face',outfit:'clothing',arms:'arms-hands',legs:'legs-feet'},requiredKeys=(inspection.photoReview||[]).filter(p=>p.visible===true&&mapping[p.key]).map(p=>mapping[p.key]);
 return {image,maskPixels:m.data,width,height,requiredKeys,report:{version:MASK_EVIDENCE_POLICY,renderVersion:'mask-evidence-raster-v2',width,height,sourceSha256:digest(original),maskSha256:digest(mask),overlaySha256:digest(overlay),sheetSha256:digest(image),sheetWidth:cell*3,sheetHeight:fullHeight,columns:['source','mask','coverage'],requiredKeys,rows:metrics}};
}
export function maskEvidencePrompt(report){return `你正在逐部位复核同一次主体蒙版。MASK_EVIDENCE_V1。附图是本机生成且带标签的对照表，不是三张不同作品：每行左列SOURCE=同坐标原图，中列MASK=实际蒙版，右列COVERAGE=同坐标绿色覆盖。FULL FRAME是全图，其余行是原图实际选区的局部放大，不能把它们误当另一个人物或另一张蒙版。白色255=完整选中，黑色0=未选中，灰色是部分透明度，不能把灰色、原衣物暗色或绿色覆盖说成黑色大洞。绿色是已覆盖而非缺失。先观察，再逐项记录；不要先决定失败后编造理由。\n本机真实像素统计（矩形可能包含背景，统计不代替语义完整性）：${JSON.stringify(report.rows)}。逐项核对面部与主要头发、服装、手臂手指、腿脚、饰件、主要道具、背景排除。只分析实际可见部位，画外或原图没有的部分标not-visible，不凭空要求腿或道具。真实主要区域缺损、背景泄漏、错位仍须fail；孤立发梢、小头饰细环或极小衣边缺口按原窄容差报告minor，不把整块服装、手掌、长段轮廓归入轻微瑕疵。每项给原图归一化坐标box和具体可见证据；not-visible的box=null。若图片、统计与自己的文字冲突，应标uncertain并解释，不假装确认。\n只返回JSON {aligned:boolean,complete:boolean,backgroundExcluded:boolean,edgesAcceptable:boolean,confidence:0..1,coreComplete:boolean,majorEdgeDefects:boolean,minorDetailGapsOnly:boolean,minorGapTypes:[hair-tip|thin-headpiece|tiny-garment-edge|other],summary:中文,parts:[{key:face|hair|clothing|arms-hands|legs-feet|accessories|props|background,status:ok|minor|fail|not-visible|uncertain,issue:none|missing-coverage|background-leak|misalignment|soft-opacity|edge-gap|unconfirmed,box:{x,y,width,height}或null,evidence:中文具体证据}]}。parts必须恰好包含全部八项，不可省略。全局标志必须与逐项证据一致。无法确认时暂停，不将未完成的复核写成通过。不要识别真人姓名，不调用工具或生成图片。`;}
export function validateMaskEvidence(base,value,evidence){
 const parts=value?.parts,keys=MASK_REVIEW_PARTS;
 const invalid=!Array.isArray(parts)||parts.length!==keys.length||new Set(parts.map(p=>p?.key)).size!==keys.length||parts.some(p=>!p||!keys.includes(p.key)||!['ok','minor','fail','not-visible','uncertain'].includes(p.status)||!['none','missing-coverage','background-leak','misalignment','soft-opacity','edge-gap','unconfirmed'].includes(p.issue)||typeof p.evidence!=='string'||!p.evidence.trim()||p.evidence.length>1800||(p.status==='not-visible'?p.box!==null:!boxValid(p.box)));
 if(invalid)return {...base,version:MASK_EVIDENCE_POLICY,pass:false,evidenceStatus:'incomplete',evidenceReason:'逐部位蒙版复核缺少完整、有效的证据，结果保留待确认。',parts:[]};
 const rows=parts.map(p=>({...p,evidence:p.evidence.slice(0,1000),...(p.box?{pixels:opacityEvidence(evidence.maskPixels,evidence.width,evidence.height,p.box)}:{})}));
 const minorAllowed=p=>p.issue==='edge-gap'&&(p.key==='hair'&&base.minorGapTypes.includes('hair-tip')||p.key==='accessories'&&base.minorGapTypes.includes('thin-headpiece')||p.key==='clothing'&&base.minorGapTypes.includes('tiny-garment-edge'));
 const contradiction=rows.some(p=>p.status==='fail'&&p.issue==='missing-coverage'&&(p.pixels?.whiteFraction>=.98||p.pixels?.blackFraction<=.005&&p.pixels?.meanOpacity>=.97))||rows.some(p=>p.status==='ok'&&(p.issue!=='none'||p.key!=='background'&&p.pixels?.meanOpacity<=.05||p.key==='background'&&p.pixels?.whiteFraction>=.98))||rows.some(p=>p.status==='not-visible'&&(p.issue!=='none'||evidence.requiredKeys?.includes(p.key)))||rows.some(p=>['fail','uncertain'].includes(p.status)&&p.issue==='none')||(!base.pass&&base.confidence>=.85&&rows.every(p=>['ok','not-visible'].includes(p.status)))||(base.pass&&rows.some(p=>['fail','uncertain'].includes(p.status)))||(base.complete&&base.edgesAcceptable&&rows.some(p=>p.status==='minor'));
 const unresolved=rows.some(p=>['fail','uncertain'].includes(p.status)||p.status==='minor'&&!minorAllowed(p));
 return {...base,version:MASK_EVIDENCE_POLICY,parts:rows,evidenceStatus:contradiction?'contradictory':unresolved?'failed':'consistent',evidenceReason:contradiction?'检查文字与逐项证据或实际蒙版像素不一致；请逐部位复核已有蒙版，不会重新出图。':unresolved?'部分主体范围存在真实缺损或尚未确认；保留原图并等待处理。':'逐项证据与总体结论一致。',pass:base.pass&&!contradiction&&!unresolved};
}
