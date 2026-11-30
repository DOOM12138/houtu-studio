// Encoding, staging and the OS save are distinct steps. Only a native receipt
// can confirm a disk save; ordinary browser downloads remain submitted.
let urlSaver=null,blobSaver=null,intercepted=false;
const urlRequests=new Map(),blobRequests=new WeakMap(),anchorRequests=new Map();
function exportStatus(status,detail={}){window.dispatchEvent(new CustomEvent('houtu-export-status',{detail:{status,...detail}}));}
function browserSave(url,name){const link=document.createElement('a');link.href=url;link.download=name||'';link.dataset.houtuExportManaged='true';document.body.append(link);link.click();link.remove();return {status:'submitted',name};}
function outcome(value,name){return value&&typeof value.status==='string'?value:{status:'submitted',name};}
function runSave(task,name){exportStatus('pending',{name});return Promise.resolve().then(task).then(value=>{const result=outcome(value,name);exportStatus(result.status,{...result,name:result.name||name});return result;},error=>{exportStatus('error',{name,message:error.message});throw error;});}
window.houtuSetExportSaver=function({url,blob}={}){if(url)urlSaver=url;if(blob)blobSaver=blob;};
window.houtuSaveExport=function(url,name,mime){
 const address=new URL(url,location.origin).href;if(urlRequests.has(address))return urlRequests.get(address);
 const promise=runSave(()=>urlSaver?urlSaver(address,name,mime):browserSave(address,name),name).finally(()=>urlRequests.delete(address));urlRequests.set(address,promise);return promise;
};
window.houtuSaveBlob=function(blob,name){
 if(blobRequests.has(blob))return blobRequests.get(blob);
 const promise=runSave(async()=>{if(blobSaver)return blobSaver(blob,name);const url=URL.createObjectURL(blob);try{return browserSave(url,name);}finally{setTimeout(()=>URL.revokeObjectURL(url),60000);}},name).finally(()=>blobRequests.delete(blob));blobRequests.set(blob,promise);return promise;
};
window.houtuInterceptBlobDownloads = function (save) {
 blobSaver=save;if(intercepted)return;intercepted=true;
 const nativeClick = HTMLAnchorElement.prototype.click;
 const isBlobDownload = anchor => anchor?.hasAttribute('download') && /^(blob:|data:)/.test(anchor.href);
 const start = anchor => {
  const name = anchor.download || '成片.png', url = anchor.href;
  if(anchorRequests.has(url))return anchorRequests.get(url);
  const promise=(async () => {
   try {
    const response = await fetch(url);
    if (!response.ok) throw Error('导出文件已失效，请重新导出。');
    await window.houtuSaveBlob(await response.blob(), name);
   } catch (error) {
    alert(error.message || '本机保存失败，请重新导出。');
   }
  })().finally(()=>anchorRequests.delete(url));anchorRequests.set(url,promise);return promise;
 };
 document.addEventListener('click', event => {
  const anchor = event.target.closest?.('a[download]');
  if (event.defaultPrevented || anchor?.dataset.houtuExportManaged==='true' || !isBlobDownload(anchor)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  start(anchor);
 }, true);
 HTMLAnchorElement.prototype.click = function () {
  if (!this.isConnected && this.dataset.houtuExportManaged!=='true' && isBlobDownload(this)) return start(this);
  else nativeClick.call(this);
 };
};
window.houtuStageExport = async function (prefix, blob, name) {
 const health = await (await fetch('/api/health')).json();
 const query = new URLSearchParams({ name, mime:blob.type || 'application/octet-stream' });
 const response = await fetch(prefix + '?' + query, {
  method:'POST', headers:{'X-Paint-CSRF':health.csrf}, body:blob
 });
 const receipt = await response.json();
 if (!response.ok) throw Error(receipt.error || '本机保存失败，请重新导出。');
 return receipt;
};
