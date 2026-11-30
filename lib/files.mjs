import {constants} from 'node:fs';
import {rename,link,copyFile,open} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

const sharingErrors=new Set(['EPERM','EACCES','EBUSY']);
const replacementDelays=Object.freeze([40,80,160,320,640,1280,2000]);
let candidateSequence=0;

// Android's app sandbox forbids hard links. Copy without replacing an existing
// destination; callers must validate EEXIST before reusing immutable content.
export async function linkOrCopyFile(source,target,{platform=process.platform,linkFile=link}={}){
 if(platform!=='android'){
  try{await linkFile(source,target);return;}
  catch(error){if(!['EACCES','EPERM','EXDEV','EOPNOTSUPP','ENOTSUP'].includes(error.code))throw error;}
 }
 await copyFile(source,target,constants.COPYFILE_EXCL);
}

// Windows scanners and concurrent readers can briefly deny replacement. Keep the
// existing checkpoint intact and retry the atomic rename; never unlink it first.
export async function replaceFile(source,target,{renameFile=rename,wait=delay,retryDelays=replacementDelays,onRetry}={}){
 if(!Array.isArray(retryDelays)||retryDelays.some(ms=>!Number.isFinite(ms)||ms<0))throw TypeError('Invalid local rename retry delays');
 for(let attempt=0;;attempt++){
  try{await renameFile(source,target);return;}
  catch(error){
   error.candidatePath=source;error.renameAttempts=attempt+1;
   if(!sharingErrors.has(error.code)||attempt>=retryDelays.length)throw error;
   await onRetry?.({code:error.code,attempt:attempt+1,waitMs:retryDelays[attempt],candidatePath:source});
   await wait(retryDelays[attempt]);
  }
 }
}

// Write once and close the candidate before replacing. Retries concern only the
// local rename, never an AI/network operation represented by the saved state.
export async function atomicJSON(file,value,{rename:renameFile=rename,wait=delay,retryDelays=replacementDelays,onRetry}={}){
 if(!Array.isArray(retryDelays)||retryDelays.some(ms=>!Number.isFinite(ms)||ms<0))throw TypeError('Invalid local rename retry delays');
 const payload=JSON.stringify(value,null,2);
 const candidate=file+'.'+process.pid+'.'+Date.now().toString(36)+'.'+(++candidateSequence)+'.tmp';
 const handle=await open(candidate,'wx');
 try{await handle.writeFile(payload,'utf8');await handle.sync();}finally{await handle.close();}
 await replaceFile(candidate,file,{renameFile,wait,retryDelays,onRetry});
}
