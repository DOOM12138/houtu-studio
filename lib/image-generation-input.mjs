import sharp from 'sharp';
import {DESKTOP_PHOTO_PIXELS} from '../public/upload-limits.js';

// Keep the full-resolution source and composition checkpoints separate from transport.
export async function imageGenerationInput(bytes){
 const options={limitInputPixels:DESKTOP_PHOTO_PIXELS,failOn:'error'};
 const meta=await sharp(bytes,options).metadata();
 if(Math.max(meta.width,meta.height)<=4096&&bytes.length<=20*1024*1024)return bytes;
 let output=await sharp(bytes,options).rotate().toColourspace('srgb').resize({width:4096,height:4096,fit:'inside',withoutEnlargement:true}).png().toBuffer();
 if(output.length>20*1024*1024)output=await sharp(output,options).resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer();
 return output;
}
