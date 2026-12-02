import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';
import sharp from 'sharp';
import {blendBoundary,calibrateContext,SEAM_VERSION} from './seam.mjs';
import {registerCrop,warpRegistered} from './crop-registration.mjs';

const OPTIONS = { limitInputPixels: DESKTOP_PHOTO_PIXELS, failOn: 'error' };
export const REGION_GEOMETRY_MESSAGE='AI回传图片与发送裁片的长宽比不符，已停止回贴，未拉伸或裁切人物。原图与AI原始图已保留；请核对图1裁片与回传取景。不会自动重新生成。';
export const REGION_REGISTRATION_MESSAGE='未能可靠定位AI回传图，已停止回贴，保留原图与AI原始图。未猜测缩放位置、未修改当前画布，也不会自动重新生成；请核对已保存的两张图片。';

export async function orientedDimensions(bytes) {
  const metadata=await sharp(bytes,OPTIONS).metadata();
  const swap=[5,6,7,8].includes(metadata.orientation);
  return {width:swap?metadata.height:metadata.width,height:swap?metadata.width:metadata.height};
}

// Normalize EXIF orientation once so browser coordinates and pixel crop coordinates agree.
export async function prepareEditImage(bytes, selection, {contextRatio=.12,smoothing=null}={}) {
  let source, info;
  try {
    const normalized = await sharp(bytes, OPTIONS).rotate().toColourspace('srgb').png().toBuffer({ resolveWithObject: true });
    source = normalized.data; info = normalized.info;
  } catch { throw new Error('图片无法读取，或像素超过 6400 万；请换一张图片。'); }
  const { width, height } = info;
  if (!selection) return { source, width, height, editImage: null, region: null };
  const x = Math.min(width - 1, Math.round(selection.x * width));
  const y = Math.min(height - 1, Math.round(selection.y * height));
  const w = Math.min(width - x, Math.round(selection.width * width));
  const h = Math.min(height - y, Math.round(selection.height * height));
  if (w < 64 || h < 64) throw new Error('局部选区至少需要 64 × 64 像素，请画大一点。');
  if(!Number.isFinite(contextRatio)||contextRatio<0||contextRatio>.5)throw new Error('编辑上下文范围无效。');
  const padding = Math.round(Math.max(w, h) * contextRatio);
  const left = Math.max(0, x - padding), top = Math.max(0, y - padding);
  const edit = { left, top, width: Math.min(width, x + w + padding) - left, height: Math.min(height, y + h + padding) - top };
  const region = { left: x, top: y, width: w, height: h, edit, ...(smoothing?{smoothing}:{}) };
  const editImage = await sharp(source).extract(edit).png().toBuffer();
  return { source, width, height, editImage, region };
}

export async function finishEditImage(generated, source, region,{report={},matchBoundary=true}={}) {
  if (!Buffer.isBuffer(generated) || generated.length > 64 * 1024 * 1024) throw new Error('生成的图片文件无效或过大。');
  let normalized;
  try { normalized = await sharp(generated, OPTIONS).rotate().toColourspace('srgb').png().toBuffer(); }
  catch { throw new Error('生成结果不是可读取的图片文件。'); }
  if (!region){const input=await orientedDimensions(source),output=await orientedDimensions(normalized),aspectMismatch=Math.round(Math.abs((output.width/output.height)/(input.width/input.height)-1)*1000)/1000;Object.assign(report,{method:SEAM_VERSION,skipped:'whole-frame',aspectMismatch,needsReview:aspectMismatch>.08});return normalized;}
  const shape=await sharp(source,OPTIONS).metadata(),generatedShape=await sharp(normalized).metadata();
  const {width:ew,height:eh}=region.edit,target={left:region.left-region.edit.left,top:region.top-region.edit.top,width:region.width,height:region.height};
  const mismatch=Math.abs((generatedShape.width/generatedShape.height)/(ew/eh)-1),tolerance=Math.max(.005,1/Math.min(ew,eh)+1/Math.min(generatedShape.width,generatedShape.height));
  report.geometry={policy:'crop-geometry-v1',sourceWidth:shape.width,sourceHeight:shape.height,cropLeft:region.left,cropTop:region.top,cropWidth:region.width,cropHeight:region.height,contextLeft:region.edit.left,contextTop:region.edit.top,contextWidth:ew,contextHeight:eh,returnedWidth:generatedShape.width,returnedHeight:generatedShape.height,aspectMismatch:mismatch};
  report.aspectMismatch=Math.round(mismatch*1000)/1000;
  let context=await sharp(source,OPTIONS).extract(region.edit).ensureAlpha().raw().toBuffer();
  const registered=await registerCrop(context,ew,eh,normalized,target);report.geometry.registration=registered.report;Object.assign(report.geometry,{reasonCode:registered.report.reason,registrationTrusted:registered.report.trusted,registeredMatches:registered.report.inliers||0,registrationCorrelation:registered.report.heldOutCorrelation??registered.report.correlation??0});
  const recovered=registered.report.trusted&&registered.transform&&(!registered.identity||mismatch>tolerance);
  if(mismatch>tolerance&&!recovered)throw Object.assign(new Error(REGION_GEOMETRY_MESSAGE),{code:'IMAGE_GEOMETRY_MISMATCH',geometry:report.geometry});
  if(!registered.report.trusted&&['ambiguous-match','weak-spatial-consensus','no-consensus'].includes(registered.report.reason))throw Object.assign(new Error(REGION_REGISTRATION_MESSAGE),{code:'IMAGE_REGISTRATION_UNCERTAIN',geometry:report.geometry});
  let generatedContext,coverage;
  if(recovered){const aligned=await warpRegistered(normalized,context,ew,eh,registered.transform);generatedContext=aligned.pixels;coverage=aligned.coverage;Object.assign(report.geometry,{mapping:'ai-result-to-source-context',resizeScale:1/registered.transform.scale,offsetLeft:-registered.transform.x/registered.transform.scale,offsetTop:-registered.transform.y/registered.transform.scale});}
  else{const scaled=await sharp(normalized).resize({width:ew,height:eh,fit:'inside'}).ensureAlpha().raw().toBuffer({resolveWithObject:true}),ox=Math.floor((ew-scaled.info.width)/2),oy=Math.floor((eh-scaled.info.height)/2);
  // Uniform scaling only. Pixel-rounding gaps retain the original context;
  // the generated face is never stretched independently in x and y.
  generatedContext=scaled.data;if(scaled.info.width!==ew||scaled.info.height!==eh){generatedContext=Buffer.from(context);for(let y=0;y<scaled.info.height;y++)scaled.data.copy(generatedContext,((oy+y)*ew+ox)*4,y*scaled.info.width*4,(y+1)*scaled.info.width*4);}
  Object.assign(report.geometry,{resizeScale:Math.min(ew/generatedShape.width,eh/generatedShape.height),offsetLeft:ox,offsetTop:oy});
  }
  const calibration=matchBoundary&&!recovered?calibrateContext(context,generatedContext,ew,eh,target):{applied:false,reason:recovered?'registered-partial-support':'intentional-colour'};report.contextCalibration=calibration;
  let patch=Buffer.alloc(region.width*region.height*4);
  for(let y=0;y<region.height;y++)generatedContext.copy(patch,y*region.width*4,((target.top+y)*ew+target.left)*4,((target.top+y)*ew+target.left+region.width)*4);
  const selected=await sharp(source,OPTIONS).extract({left:region.left,top:region.top,width:region.width,height:region.height}).ensureAlpha().raw().toBuffer();
  if(calibration.applied)for(let i=0;i<patch.length;i+=4){if(patch[i+3]===0||patch[i]===selected[i]&&patch[i+1]===selected[i+1]&&patch[i+2]===selected[i+2]&&patch[i+3]===selected[i+3])continue;for(let c=0;c<3;c++)patch[i+c]=Math.round(Math.max(0,Math.min(255,patch[i+c]*calibration.gains[c]+calibration.biases[c])));}
  context=null;generatedContext=null;
  const smoothing=region.smoothing;
  if(smoothing&&(!Number.isFinite(smoothing.featherRatio)||smoothing.featherRatio<=0||smoothing.featherRatio>.5||!Number.isInteger(smoothing.maxFeather)||smoothing.maxFeather<1||smoothing.maxFeather>256||smoothing.curve!=='smoothstep'))throw new Error('局部过渡设置无效。');
  const feather = Math.max(1, Math.min(smoothing?.maxFeather||48, Math.floor(Math.min(region.width, region.height) * (smoothing?.featherRatio||0.06))));
  let alpha = Buffer.alloc(region.width * region.height),supported=0;
  for (let y = 0; y < region.height; y++) {
    for (let x = 0; x < region.width; x++) {
      // A crop touching the image frame has no external seam on that side.
      const edge = Math.min(region.left>0?x:Infinity,region.top>0?y:Infinity,region.left+region.width<shape.width?region.width-1-x:Infinity,region.top+region.height<shape.height?region.height-1-y:Infinity);
      const t=Math.min(1,edge/feather);
      alpha[y * region.width + x] = Math.round((coverage?coverage[(target.top+y)*ew+target.left+x]:255)*t*t*(3-2*t));
      if(!coverage||coverage[(target.top+y)*ew+target.left+x]>=250)supported++;
    }
  }
  const blended=await blendBoundary(selected,patch,alpha,region.width,region.height,{feather,colourBand:feather*2,soften:false,matchBoundary,report});
  report.geometry.supportCoverage=supported/(region.width*region.height);if(coverage)report.needsReview||=report.geometry.supportCoverage<.98;
  patch=null;alpha=null;
  // Copy the replacement bytes, rather than alpha-compositing the original twice.
  // This preserves *all four* original channels outside the selected rectangle.
  const original=await sharp(source,OPTIONS).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  for(let y=0;y<region.height;y++)blended.copy(original.data,((region.top+y)*shape.width+region.left)*4,y*region.width*4,(y+1)*region.width*4);
  return sharp(original.data,{raw:{width:shape.width,height:shape.height,channels:4}}).png().toBuffer();
}

export async function applyProtectionMask(edited,source,mask,{report={},matchBoundary=true,featherPx}={}){
 const original=await sharp(source,OPTIONS).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true}),{width,height}=original.info;
 const metadata=await sharp(mask,OPTIONS).metadata();if(Math.abs(metadata.width/metadata.height-width/height)>.025)throw Error('人物蒙版与当前图片长宽比不一致，请重新分析或上传对应蒙版。');
 const base=await sharp(mask,OPTIONS).flatten({background:'#000000'}).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true}),mw=base.info.width,mh=base.info.height;
 const alpha=mw===width&&mh===height?Buffer.from(base.data):await sharp(base.data,{raw:{width:mw,height:mh,channels:1}}).resize(width,height,{fit:'fill',kernel:'linear'}).greyscale().raw().toBuffer();
 // Project the complete area of each black source cell, including when shrinking.
 // Interpolation may soften gray values, but cannot unlock an originally black area.
 if(mw!==width||mh!==height)for(let y=0;y<mh;y++)for(let x=0;x<mw;x++)if(base.data[y*mw+x]===0){const left=Math.floor(x*width/mw),right=Math.min(width,Math.ceil((x+1)*width/mw)),top=Math.floor(y*height/mh),bottom=Math.min(height,Math.ceil((y+1)*height/mh));for(let yy=top;yy<bottom;yy++)alpha.fill(0,yy*width+left,yy*width+right);}
 const result=await sharp(edited,OPTIONS).rotate().toColourspace('srgb').resize(width,height,{fit:'fill'}).ensureAlpha().raw().toBuffer();
 if(featherPx!==undefined&&(!Number.isInteger(featherPx)||featherPx<1||featherPx>128))throw Error('蒙版羽化像素无效。');const feather=featherPx??Math.max(3,Math.min(24,Math.round(Math.min(width,height)*.012)));
 await blendBoundary(original.data,result,alpha,width,height,{feather,colourBand:feather*3,matchBoundary,report});
 const editedShape=await orientedDimensions(edited);report.aspectMismatch=Math.round(Math.abs((editedShape.width/editedShape.height)/(width/height)-1)*1000)/1000;if(report.editablePixels)report.needsReview||=report.aspectMismatch>.08;
 return sharp(original.data,{raw:{width,height,channels:4}}).png().toBuffer();
}
