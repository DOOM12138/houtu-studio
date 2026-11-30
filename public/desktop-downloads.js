if (window.houtuDesktopExports && window.chrome?.webview) {
 const pending=new Map();
 window.chrome.webview.addEventListener?.('message',event=>{const value=event.data;const p=value?.type==='houtu-export-result'&&pending.get(value.requestId);if(!p)return;if(!['saved','cancelled','error'].includes(value.status))return;pending.delete(value.requestId);clearTimeout(p.timer);if(value.status==='error')p.reject(Error(value.message||'文件未能保存。'));else p.resolve(value);});
 const save = (url, name) => {
  const requestId=crypto.randomUUID(),message={type:'saveExport',url:new URL(url,location.origin).href,name,requestId};
  if(window.houtuDesktopExportProtocol!==1){window.chrome.webview.postMessage(JSON.stringify(message));return Promise.resolve({status:'submitted',name});}
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(requestId);reject(Error('尚未收到保存结果，请先核对另存为窗口和所选目录。'));},15*60*1000);pending.set(requestId,{resolve,reject,timer});try{window.chrome.webview.postMessage(JSON.stringify(message));}catch(error){pending.delete(requestId);clearTimeout(timer);reject(error);}});
 };
 window.houtuSetExportSaver({url:save});
 window.houtuInterceptBlobDownloads(async (blob, name) => {
  const receipt = await window.houtuStageExport('/api/desktop/downloads', blob, name);
  return save(new URL(receipt.downloadUrl,location.origin).href,receipt.name);
 });
 document.addEventListener('click',event => {
  const link = event.target.closest?.('a[href]');
  if (event.defaultPrevented || link?.dataset.houtuExportManaged==='true' || !link?.href.startsWith(location.origin+'/')) return;
  const url = new URL(link.href);
  const fileRoute = /^\/api\/(?:logs\/exports|studio\/downloads|desktop\/downloads)\/[a-f0-9-]{36}$/.test(url.pathname) ||
    /^\/api\/image-imports\/[a-f0-9-]{36}\/original$/.test(url.pathname) ||
    /^\/(?:api\/layers\/[a-f0-9-]{36}\/project|downloads\/package\/[a-f0-9-]{36})$/.test(url.pathname) ||
    (url.searchParams.has('download') &&
      (/^\/api\/workflows\/[a-f0-9-]{36}\/assets\/[a-f0-9]{64}$/.test(url.pathname) ||
       /^\/images\/[a-f0-9-]{36}\/(?:source|result(?:-[a-f0-9-]{36})?)\.(?:png|jpg|webp)$/.test(url.pathname)));
  if (!fileRoute) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  void window.houtuSaveExport(url.href,link.download).catch(error=>alert(error.message));
 },true);
}
