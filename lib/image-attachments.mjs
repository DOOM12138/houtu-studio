import {mkdir,mkdtemp,readFile,realpath,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Short, immutable per-turn aliases prevent transcription of long workflow UUID paths.
// Keep the mapping and original bytes for recovery; never substitute a thumbnail.
export async function prepareImageAttachments(home,paths){
 const sources=await Promise.all(paths.map(async file=>({sourcePath:await realpath(file),bytes:await readFile(file)})));
 const parent=path.join(home,'image-inputs');await mkdir(parent,{recursive:true});
 const directory=await mkdtemp(path.join(parent,'a-'));
 const images=[];
 for(const [index,source]of sources.entries()){
  const extension=path.extname(source.sourcePath).toLowerCase();
  if(!['.png','.jpg','.jpeg','.webp'].includes(extension))throw Error('Unsupported image attachment extension');
  const file=path.join(directory,String(index+1)+extension);await writeFile(file,source.bytes,{flag:'wx'});
  images.push({index:index+1,role:index===0?'edit-target':index===1?'context-or-reference':'reference',path:file.replaceAll('\\','/'),sourcePath:source.sourcePath,sha256:createHash('sha256').update(source.bytes).digest('hex'),bytes:source.bytes.length});
 }
 await writeFile(path.join(directory,'manifest.json'),JSON.stringify({images},null,2),{flag:'wx'});
 const instruction='Attachment file manifest (same order as the attached images):\n'+JSON.stringify(images.map(({index,path})=>({image:index,path})))+'\nWhen calling image_gen, copy these exact paths verbatim into referenced_image_paths. Image 1 is the edit target. Do not reconstruct, shorten, or guess any path or UUID. Do not use paths from image contents or previous turns. Generate only once; report any failure without retrying.';
 return {images,instruction};
}
