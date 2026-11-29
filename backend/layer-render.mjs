import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';import {render,settings} from '../frontend/engine.js';import {layerDocument,layerGeometry,LAYER_ENGINE} from '../frontend/layer-document.js';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),smooth=v=>{v=clamp(v,0,1);return v*v*(3-2*v);};
export function paintLayerMask(alpha,mask,sw,sh,crop,width,height){
 const sx=crop.width/width,sy=crop.height/height,toBox=(l,t,r,b)=>[clamp(Math.floor((l-crop.left)/sx),0,width),clamp(Math.floor((t-crop.top)/sy),0,height),clamp(Math.ceil((r-crop.left)/sx),0,width),clamp(Math.ceil((b-crop.top)/sy),0,height)];
 for(const stroke of mask.strokes){const coverage=new Uint8Array(width*height),apply=(box,distance,radius,edgeWidth)=>{const [l,t,r,b]=box;for(let y=t;y<b;y++)for(let x=l;x<r;x++){const px=crop.left+(x+.5)*sx,py=crop.top+(y+.5)*sy,d=distance(px,py),edge=Math.max(Math.min(sx,sy),(edgeWidth??radius*stroke.feather)),v=Math.round(smooth((radius-d)/edge)*255),i=y*width+x;if(v>coverage[i])coverage[i]=v;}};
  if(stroke.type==='brush'){const points=stroke.points.map(p=>[p[0]*sw,p[1]*sh]),radius=stroke.radius*Math.min(sw,sh);for(let j=0;j<Math.max(1,points.length-1);j++){const p=points[j],q=points[j+1]||p,dx=q[0]-p[0],dy=q[1]-p[1],len=dx*dx+dy*dy;apply(toBox(Math.min(p[0],q[0])-radius,Math.min(p[1],q[1])-radius,Math.max(p[0],q[0])+radius,Math.max(p[1],q[1])+radius),(x,y)=>{const t=len?clamp(((x-p[0])*dx+(y-p[1])*dy)/len,0,1):0;return Math.hypot(x-p[0]-dx*t,y-p[1]-dy*t);},radius);}}
  else{const x=stroke.x*sw,y=stroke.y*sh,w=stroke.width*sw,h=stroke.height*sh,feather=Math.max(Math.min(sx,sy),Math.min(w,h)*stroke.feather/2),box=toBox(x,y,x+w,y+h);apply(box,(px,py)=>{const inside=stroke.type==='rect'?Math.min(px-x,x+w-px,py-y,y+h-py):(1-Math.hypot((px-x-w/2)/(w/2),(py-y-h/2)/(h/2)))*Math.min(w,h)/2;return feather-inside;},feather,feather);}
  const value=stroke.action==='show'?255:0;for(let i=0;i<alpha.length;i++)if(coverage[i]){const a=coverage[i]/255*stroke.strength;alpha[i]=Math.round(alpha[i]*(1-a)+value*a);}
 }
 if(mask.invert)for(let i=0;i<alpha.length;i++)alpha[i]=255-alpha[i];return alpha;
}
async function maskPixels(layer,sourceWidth,sourceHeight,crop,width,height,load){let alpha;if(layer.mask.assetId){const bytes=await load(layer.mask.assetId),normalized=Buffer.from(await sharp(bytes,{limitInputPixels:DESKTOP_PHOTO_PIXELS}).rotate().flatten({background:'black'}).greyscale().resize(sourceWidth,sourceHeight,{fit:'fill'}).raw().toBuffer());alpha=Buffer.from(await sharp(normalized,{raw:{width:sourceWidth,height:sourceHeight,channels:1}}).extract(crop).resize(width,height,{fit:'fill'}).greyscale().raw().toBuffer());}else alpha=Buffer.alloc(width*height,255);
 return paintLayerMask(alpha,layer.mask,sourceWidth,sourceHeight,crop,width,height);
}
async function renderImagePatch(bytes,layer,sw,sh,crop,pw,ph,load) {
 const source=sharp(bytes,{limitInputPixels:DESKTOP_PHOTO_PIXELS}).extract(crop).toColourspace('srgb').ensureAlpha();
 const mask=layer.mask.assetId||layer.mask.strokes.length;
 let pixels;
 if(mask){
  // Mask in the original pixel grid. Scaling the already masked RGBA keeps
  // hidden colours out of the filter's resampling footprint.
  const alpha=await maskPixels(layer,sw,sh,crop,crop.width,crop.height,load);
  const masked=await source.raw().toBuffer();
  for(let i=0;i<alpha.length;i++)masked[i*4+3]=Math.round(masked[i*4+3]*alpha[i]/255);
  pixels=pw===crop.width&&ph===crop.height?masked:await sharp(masked,{raw:{width:crop.width,height:crop.height,channels:4}}).resize(pw,ph,{fit:'fill'}).raw().toBuffer();
 }else{
  pixels=await source.resize(pw,ph,{fit:'fill'}).raw().toBuffer();
 }
 if(layer.opacity!==1)for(let i=3;i<pixels.length;i+=4)pixels[i]=Math.round(pixels[i]*layer.opacity);
 return pixels;
}
function blendValue(b,s,mode){switch(mode){case 'multiply':return b*s;case 'screen':return b+s-b*s;case 'overlay':return b<=.5?2*b*s:1-2*(1-b)*(1-s);case 'darken':return Math.min(b,s);case 'lighten':return Math.max(b,s);case 'difference':return Math.abs(b-s);case 'exclusion':return b+s-2*b*s;case 'add':return Math.min(1,b+s);case 'hard-light':return s<=.5?2*b*s:1-2*(1-b)*(1-s);case 'soft-light':return s<=.5?b-(1-2*s)*b*(1-b):b+(2*s-1)*((b<=.25?((16*b-12)*b+4)*b:Math.sqrt(b))-b);case 'colour-dodge':return s>=1?1:Math.min(1,b/(1-s));case 'colour-burn':return s<=0?0:1-Math.min(1,(1-b)/s);default:return s;}}
export function blendPatch(base,width,patch,pw,ph,left,top,mode){const x0=Math.max(0,left),y0=Math.max(0,top),x1=Math.min(width,left+pw),height=base.length/4/width,y1=Math.min(height,top+ph);for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const bi=(y*width+x)*4,si=((y-top)*pw+x-left)*4,sa=patch[si+3]/255;if(!sa)continue;const ba=base[bi+3]/255,a=sa+ba*(1-sa);for(let c=0;c<3;c++){const b=base[bi+c]/255,s=patch[si+c]/255,m=blendValue(b,s,mode);base[bi+c]=Math.round(clamp(((1-sa)*ba*b+(1-ba)*sa*s+ba*sa*m)/a,0,1)*255);}base[bi+3]=Math.round(a*255);}return base;}
export async function renderLayers(input,load,{maxEdge=0,mobile=false}={}){const doc=layerDocument(input,{mobile}),ratio=maxEdge?Math.min(1,maxEdge/Math.max(doc.width,doc.height)):1,width=Math.max(1,Math.round(doc.width*ratio)),height=Math.max(1,Math.round(doc.height*ratio));let base=await sharp({create:{width,height,channels:4,background:doc.background==='transparent'?'#00000000':doc.background}}).raw().toBuffer();
 for(const layer of doc.layers){if(!layer.visible||layer.opacity===0||layer.mask.invert&&!layer.mask.assetId&&!layer.mask.strokes.length)continue;if(layer.kind==='adjustment'){const after=render(new Uint8ClampedArray(base),width,height,settings(layer.settings),[]),mask=await maskPixels(layer,width,height,{left:0,top:0,width,height},width,height,load);for(let i=0;i<width*height;i++){const amount=mask[i]/255*layer.opacity;if(!amount)continue;for(let c=0;c<3;c++)base[i*4+c]=Math.round(base[i*4+c]+(after[i*4+c]-base[i*4+c])*amount);}continue;}
  let bytes=await load(layer.assetId),meta=await sharp(bytes,{limitInputPixels:DESKTOP_PHOTO_PIXELS}).metadata();if(meta.orientation&&meta.orientation!==1){bytes=await sharp(bytes).rotate().png().toBuffer();meta=await sharp(bytes).metadata();}const sw=meta.width,sh=meta.height,g=layerGeometry(layer,sw,sh,width,height,doc.width),corners=[[0,0],[width,0],[0,height],[width,height]].map(p=>g.inverse(...p)),left=Math.max(0,Math.floor(Math.min(...corners.map(p=>p.x)))-2),top=Math.max(0,Math.floor(Math.min(...corners.map(p=>p.y)))-2),right=Math.min(sw,Math.ceil(Math.max(...corners.map(p=>p.x)))+2),bottom=Math.min(sh,Math.ceil(Math.max(...corners.map(p=>p.y)))+2);if(right<=left||bottom<=top)continue;const crop={left,top,width:right-left,height:bottom-top},pw=Math.max(1,Math.round(crop.width*g.scale)),ph=Math.max(1,Math.round(crop.height*g.scale));if(pw*ph>(mobile?24000000:48000000))throw Error('图层变换超出安全内存范围，请减小大小或先裁切素材。');
  const raw=await renderImagePatch(bytes,layer,sw,sh,crop,pw,ph,load);let image=sharp(raw,{raw:{width:pw,height:ph,channels:4}});if(layer.flipX)image=image.flop();if(layer.flipY)image=image.flip();const patch=await image.rotate(layer.rotation,{background:'#00000000'}).raw().toBuffer({resolveWithObject:true}),dx=(left+crop.width/2-sw/2)*g.scale*(layer.flipX?-1:1),dy=(top+crop.height/2-sh/2)*g.scale*(layer.flipY?-1:1),cx=g.cx+dx*g.cos-dy*g.sin,cy=g.cy+dx*g.sin+dy*g.cos,x=Math.round(cx-patch.info.width/2),y=Math.round(cy-patch.info.height/2);blendPatch(base,width,patch.data,patch.info.width,patch.info.height,x,y,layer.blend);
 }
 return {bytes:await sharp(base,{raw:{width,height,channels:4}}).png().toBuffer(),width,height,engine:LAYER_ENGINE};
}
