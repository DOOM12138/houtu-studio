import sharp from 'sharp';
export const LOCAL_VOLUME_VERSION='local-volume-sculpt-2026-11-30-v1';
export function volumeSculpt(value,selection){
 if(value?.version!==LOCAL_VOLUME_VERSION||value.origin!=='assistant-inspected'||!Array.isArray(value.planes)||!value.planes.length||value.planes.length>8||!Array.isArray(value.hair)||value.hair.length>4||!Number.isFinite(value.hairGain)||value.hairGain<0||value.hairGain>1.5)throw Error('局部体积参数无效');
 const validate=r=>{if(!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.width<=0||r.height<=0||r.width*r.height>.005||r.x<selection.x||r.y<selection.y||r.x+r.width>selection.x+selection.width+1e-7||r.y+r.height>selection.y+selection.height+1e-7)throw Error('局部体积范围超出已确认面部');return {x:r.x,y:r.y,width:r.width,height:r.height};};
 return {version:LOCAL_VOLUME_VERSION,origin:value.origin,planes:value.planes.map(r=>{if(!Number.isFinite(r.delta)||Math.abs(r.delta)>10)throw Error('形体明暗幅度过大');return {...validate(r),delta:r.delta};}),hair:value.hair.map(validate),hairGain:value.hairGain};
}
export async function applyVolumeSculpt(input,protection,spec){
 const a=await sharp(input).ensureAlpha().raw().toBuffer({resolveWithObject:true}),m=await sharp(protection).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true}),{width,height}=a.info;if(m.info.width!==width||m.info.height!==height)throw Error('体积保护尺寸不匹配');
 const low=await Promise.all([8,48,2].map(s=>sharp(input).removeAlpha().greyscale().blur(s).raw().toBuffer())),smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);},weight=(r,x,y)=>smooth((1-Math.hypot((x+.5-(r.x+r.width/2)*width)/(r.width*width/2),(y+.5-(r.y+r.height/2)*height)/(r.height*height/2)))/.65);let changedPixels=0,maxDelta=0;
 const regions=[...spec.planes,...spec.hair],x0=Math.max(0,Math.floor(Math.min(...regions.map(r=>r.x))*width)),x1=Math.min(width,Math.ceil(Math.max(...regions.map(r=>r.x+r.width))*width)),y0=Math.max(0,Math.floor(Math.min(...regions.map(r=>r.y))*height)),y1=Math.min(height,Math.ceil(Math.max(...regions.map(r=>r.y+r.height))*height));
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const i=y*width+x,p=i*4;if(!m.data[i]||a.data[p+3]!==255)continue;const rgb=[a.data[p],a.data[p+1],a.data[p+2]],skin=rgb[0]-rgb[1]>10&&rgb[0]-rgb[2]>18,neutral=Math.max(...rgb)-Math.min(...rgb)<28&&Math.min(...rgb)>90;
  let delta=skin?spec.planes.reduce((v,r)=>v+r.delta*weight(r,x,y),0):0;if(skin){const coverage=spec.planes.reduce((v,r)=>Math.max(v,weight(r,x,y)),0),luma=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];delta-=Math.min(6,Math.max(0,luma-low[2][i]-6))*coverage;}if(neutral){const h=spec.hair.reduce((v,r)=>Math.max(v,weight(r,x,y)),0);delta+=Math.max(-12,Math.min(12,(low[0][i]-low[1][i])*spec.hairGain))*h;}
  delta=Math.max(-12,Math.min(12,delta))*m.data[i]/255;if(!delta)continue;const luma=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2],ratio=luma>1?(luma+delta)/luma:1;let changed=false;for(let c=0;c<3;c++){const v=Math.max(0,Math.min(255,Math.round(rgb[c]*ratio)));changed||=v!==a.data[p+c];a.data[p+c]=v;}if(changed)changedPixels++;maxDelta=Math.max(maxDelta,Math.abs(delta));
 }
 return {bytes:await sharp(a.data,{raw:{width,height,channels:4}}).png().toBuffer(),report:{...spec,method:'bounded-soft-planes-and-coarse-hair-bands',brightOutlierLimit:6,changedPixels,maxDelta,geometry:'identity-no-resampling',extraImageGenerations:0}};
}
