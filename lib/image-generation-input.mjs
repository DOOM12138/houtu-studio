import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';

// Keep the full-resolution source and composition checkpoints separate from transport.
async function defaultGenerationInput(bytes){
 const options={limitInputPixels:DESKTOP_PHOTO_PIXELS,failOn:'error'};
 const meta=await sharp(bytes,options).metadata();
 // Normalized working PNGs may use fast compression and carry many unnecessary
 // megabytes into both model and image requests. Repack 8-bit PNGs without
 // resizing, quantization, alpha loss or changes to the saved working master.
 const png={compressionLevel:9,adaptiveFiltering:true,palette:false};
 if(Math.max(meta.width,meta.height)<=4096&&bytes.length<=20*1024*1024){
  if(meta.format!=='png'||meta.depth!=='uchar'||bytes.length<512*1024)return bytes;
  const pack=sharp(bytes,options).keepMetadata();
  // An all-255 alpha plane is redundant; restoring it yields identical RGBA.
  if(meta.hasAlpha&&(await sharp(bytes,options).stats()).isOpaque)pack.removeAlpha();
  const packed=await pack.png(png).toBuffer();
  return packed.length<bytes.length?packed:bytes;
 }
 let output=await sharp(bytes,options).rotate().toColourspace('srgb').resize({width:4096,height:4096,fit:'inside',withoutEnlargement:true}).png(png).toBuffer();
 if(output.length>20*1024*1024)output=await sharp(output,options).resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png(png).toBuffer();
 return output;
}

// Provider transport limits never replace the full working master. All resizing
// below is rendered from the original input, not repeatedly from smaller copies.
export async function imageGenerationInput(bytes,{maxBytes=20*1024*1024,report=null}={}){
 if(!Number.isInteger(maxBytes)||maxBytes<256*1024||maxBytes>20*1024*1024)throw Error('AI图片发送体积上限无效。');
 const options={limitInputPixels:DESKTOP_PHOTO_PIXELS,failOn:'error'};
 let output=await defaultGenerationInput(bytes),meta=await sharp(output,options).metadata();
 if(output.length>maxBytes){
  let edge=Math.max(meta.width,meta.height);
  for(let n=0;n<12&&output.length>maxBytes;n++){
   const ratio=Math.min(.9,Math.sqrt(maxBytes/output.length)*.96);edge=Math.max(64,Math.floor(edge*ratio));
   output=await sharp(bytes,options).rotate().toColourspace('srgb').resize({width:edge,height:edge,fit:'inside',withoutEnlargement:true}).png({compressionLevel:9,adaptiveFiltering:true,palette:false}).toBuffer();
   if(edge===64)break;
  }
 }
 if(output.length>maxBytes)throw Error('AI发送副本仍超过体积上限，未提交图片请求。');
 if(report){const source=await sharp(bytes,options).metadata(),result=await sharp(output,options).metadata(),swap=[5,6,7,8].includes(source.orientation),width=swap?source.height:source.width,height=swap?source.width:source.height;Object.assign(report,{policy:maxBytes===9000000?'qwen-9mb-png-v1':'default-png-v1',maxBytes,sourceWidth:width,sourceHeight:height,sourceBytes:bytes.length,width:result.width,height:result.height,bytes:output.length,resized:width!==result.width||height!==result.height,format:result.format,hasAlpha:Boolean(result.hasAlpha),mapping:{method:'uniform-resize-pixel-rounding',scaleX:result.width/width,scaleY:result.height/height,offsetLeft:0,offsetTop:0}});}
 return output;
}
