import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';

// The AI image supplies only a conservative contour guide. All delivered pixels come from the source.
export async function sourceContourWarp(source,guide,selection,subjectMask){
 const opts={limitInputPixels:DESKTOP_PHOTO_PIXELS},m=await sharp(source,opts).metadata(),left=Math.round(selection.x*m.width),top=Math.round(selection.y*m.height),box={left,top,width:Math.min(m.width-left,Math.round(selection.width*m.width)),height:Math.min(m.height-top,Math.round(selection.height*m.height))},[a,b,mask]=await Promise.all([source,guide,subjectMask].map((bytes,i)=>i===2?sharp(bytes,opts).extract(box).removeAlpha().greyscale().raw().toBuffer():sharp(bytes,opts).extract(box).toColourspace('srgb').ensureAlpha().raw().toBuffer()));
 const w=box.width,h=box.height,report={version:'source-contour-warp-2026-11-29-v1',guideRole:'contour-only',generatedPixelsCopied:0};let fg=0,bg=0,fgx=0,bgx=0;
 for(let i=3;i<a.length;i+=4)if(a[i]!==255||b[i]!==255)return {bytes:guide,report:{...report,skipped:'non-opaque-contour-input'}};
 for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){const p=y*w+x;if(mask[p]>=245){fg++;fgx+=x;}if(mask[p]<=10){bg++;bgx+=x;}}
 if(fg<50||bg<50||Math.abs(fgx/fg-bgx/bg)<w*.12)return {bytes:guide,report:{...report,skipped:'ambiguous-contour-side'}};const direction=bgx/bg>fgx/fg?1:-1,edges=data=>{const out=new Float32Array(h);out.fill(-1);for(let y=0;y<h;y++)for(let i=0;i<w;i++){const x=direction===1?w-1-i:i,p=(y*w+x)*4;if((data[p]+data[p+1]+data[p+2])/3<90){out[y]=x;break;}}return out;},from=edges(a),to=edges(b),delta=new Float32Array(h);let reliable=0;
 for(let y=0;y<h;y++){if(from[y]<0||to[y]<0)continue;const d=from[y]-to[y];if(direction*d<0||Math.abs(d)>Math.min(96,w*.25))continue;delta[y]=d;if(Math.abs(d)>=2)reliable++;}
 if(reliable<Math.max(8,h*.05))return {bytes:guide,report:{...report,skipped:'no-conservative-contour-displacement'}};
 const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);},shift=new Float32Array(h),fy=Math.max(4,Math.min(48,h*.1)),fx=Math.max(4,Math.min(64,w*.2)),radius=Math.max(12,Math.min(85,w*.22));
 for(let y=0;y<h;y++){let sum=0,weight=0;for(let d=-16;d<=16;d++){const yy=Math.max(0,Math.min(h-1,y+d)),k=Math.exp(-d*d/128);sum+=delta[yy]*k;weight+=k;}shift[y]=sum/weight*smooth(Math.min(y,h-1-y)/fy);}
 let maxShift=0;for(const value of shift)maxShift=Math.max(maxShift,Math.abs(value));if(maxShift>radius*.45)return {bytes:guide,report:{...report,skipped:'displacement-exceeds-smooth-warp-limit'}};
 const patch=Buffer.from(a);for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(to[y]<0)continue;const weight=Math.exp(-((x-to[y])**2)/(2*radius*radius))*smooth(Math.min(x,w-1-x)/fx)*smooth(1+direction*(x-to[y])/radius),sx=Math.max(0,Math.min(w-1,x+shift[y]*weight)),ix=Math.floor(sx),t=sx-ix,i=(y*w+x)*4;for(let c=0;c<4;c++)patch[i+c]=Math.round(a[(y*w+ix)*4+c]*(1-t)+a[(y*w+Math.min(w-1,ix+1))*4+c]*t);}
 const full=await sharp(source,opts).toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});for(let y=0;y<h;y++)patch.copy(full.data,((box.top+y)*m.width+box.left)*4,y*w*4,(y+1)*w*4);
 return {bytes:await sharp(full.data,{raw:{width:m.width,height:m.height,channels:4}}).png().toBuffer(),report:{...report,side:direction===1?'right':'left',selection,maxSourceDisplacementPx:maxShift,reliableRows:reliable}};
}
