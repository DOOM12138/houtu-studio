import sharp from 'sharp';
export const GUIDED_PROTECTION_VERSION='guided-identity-protection-2026-11-29-v1';
export function guidedCheckInstructions(protection){return protection?`本轮另有用户明确要求的身份像素保护，来源为助手对原图局部复核：${JSON.stringify(protection)}。眼唇核心要求保留原输入的眼型、唇线和自然不对称，不要求这些受保护核心出现重画变化；眼妆外围可增强层次。厚涂8/10的连续体积仍须在可编辑的受光颊面、鼻侧、颊下及相邻发束清楚可辨，不能用受保护核心未变来免除体积要求。收腰与去杂褶是本轮明确安排的独立任务，须各自对照相应局部验证实际改善；不能以节点调用或明暗均匀代替收腰，不能将清除结构褶或抹平纹理判作去杂褶成功。保持全部身份、光影、接缝与原生纹理门槛；失败须如实报告。`:'';}
export function guidedProtection(value,sourceAsset){
 if(value==null)return null;
 if(value.version!==GUIDED_PROTECTION_VERSION||value.origin!=='assistant-inspected'||!Array.isArray(value.person)||!Array.isArray(value.skin)||value.person.length>3||value.skin.length>3)throw Error('局部身份保护设置无效。');
 const normalize=regions=>regions.map(r=>{if(!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>1||r.y+r.height>1||r.width*r.height>.05||!['ellipse','rectangle'].includes(r.shape))throw Error('局部身份保护范围无效。');return Object.fromEntries(['x','y','width','height','shape'].map(k=>[k,r[k]]));});
 return {version:GUIDED_PROTECTION_VERSION,origin:value.origin,forSourceAsset:sourceAsset,person:normalize(value.person),skin:normalize(value.skin)};
}
export async function guidedProtectionImage(width,height,regions){
 const data=Buffer.alloc(width*height,255);
 for(const r of regions){const left=r.x*width,top=r.y*height,rw=r.width*width,rh=r.height*height,feather=Math.min(rw,rh)*.12;
  for(let y=Math.floor(top);y<Math.min(height,Math.ceil(top+rh));y++)for(let x=Math.floor(left);x<Math.min(width,Math.ceil(left+rw));x++){
   const distance=r.shape==='ellipse'?(1-Math.hypot((x+.5-left-rw/2)/(rw/2),(y+.5-top-rh/2)/(rh/2)))*Math.min(rw,rh)/2:Math.min(x+.5-left,left+rw-x-.5,y+.5-top,top+rh-y-.5);
   if(distance<=0)continue;const t=Math.max(0,Math.min(1,distance/feather)),keep=t*t*(3-2*t);data[y*width+x]=Math.min(data[y*width+x],Math.round(255*(1-keep)));
  }
 }
 return sharp(data,{raw:{width,height,channels:1}}).png().toBuffer();
}
