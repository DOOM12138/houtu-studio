import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';

// Keep the full-resolution source and composition checkpoints separate from transport.
export async function imageGenerationInput(bytes){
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
