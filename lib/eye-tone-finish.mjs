import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';
export const EYE_TONE_FINISH_VERSION='protected-eye-tone-2026-11-29-v1';
export function eyeToneFinish(input,selection){
 if(input===null)return null;
 if(!selection||input?.version!==EYE_TONE_FINISH_VERSION||input.origin!=='assistant-inspected'||!Array.isArray(input.regions)||input.regions.length<1||input.regions.length>4||!Number.isFinite(input.contrast)||input.contrast<0||input.contrast>.4||!Number.isFinite(input.exposure)||input.exposure<-.15||input.exposure>0)throw Error('眼周局部明暗设置无效。');
 const regions=input.regions.map(r=>{if(!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.x<selection.x||r.y<selection.y||r.width<=0||r.height<=0||r.width*r.height>.005||r.x+r.width>selection.x+selection.width+1e-7||r.y+r.height>selection.y+selection.height+1e-7)throw Error('眼周明暗范围必须位于已确认的面部选区内。');return Object.fromEntries(['x','y','width','height'].map(k=>[k,r[k]]));});
 return {version:EYE_TONE_FINISH_VERSION,origin:input.origin,contrast:input.contrast,exposure:input.exposure,regions};
}
export async function applyEyeToneFinish(bytes,protection,spec){
 const options={limitInputPixels:DESKTOP_PHOTO_PIXELS},image=await sharp(bytes,options).ensureAlpha().raw().toBuffer({resolveWithObject:true}),{width,height}=image.info,mask=await sharp(protection,options).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true});
 if(mask.info.width!==width||mask.info.height!==height)throw Error('眼周保护蒙版尺寸不同。');
 const weights=new Float32Array(width*height),smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
 for(const r of spec.regions){const cx=(r.x+r.width/2)*width,cy=(r.y+r.height/2)*height,rx=r.width*width/2,ry=r.height*height/2;for(let y=Math.max(0,Math.floor(cy-ry));y<Math.min(height,Math.ceil(cy+ry));y++)for(let x=Math.max(0,Math.floor(cx-rx));x<Math.min(width,Math.ceil(cx+rx));x++){const d=Math.hypot((x+.5-cx)/rx,(y+.5-cy)/ry),i=y*width+x;weights[i]=Math.max(weights[i],smooth((1-d)/.3)*mask.data[i]/255);}}
 let changedPixels=0,maxLumaDelta=0;
 for(let i=0;i<weights.length;i++){const amount=weights[i];if(!amount)continue;const p=i*4,y=.2126*image.data[p]+.7152*image.data[p+1]+.0722*image.data[p+2],target=Math.max(0,Math.min(255,((y-160)*(1+spec.contrast)+160)*2**spec.exposure)),delta=Math.max(-18,Math.min(18,target-y))*amount,ratio=y>1?(y+delta)/y:1;let changed=false;
  for(let c=0;c<3;c++){const value=Math.max(0,Math.min(255,Math.round(image.data[p+c]*ratio)));changed||=value!==image.data[p+c];image.data[p+c]=value;}if(changed){changedPixels++;maxLumaDelta=Math.max(maxLumaDelta,Math.abs(delta));}
 }
 return {bytes:await sharp(image.data,{raw:{width,height,channels:4}}).png().toBuffer(),report:{...spec,method:'local-luminance-curve-no-geometry',changedPixels,maxLumaDelta,extraImageGenerations:0}};
}
