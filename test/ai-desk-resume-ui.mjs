import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {browserExecutable} from '../backend/platform-browser.mjs';
import {deskFixture} from './helpers/desk-fixture.mjs';

const f=await deskFixture(),out=path.resolve('.impeccable/review/ai-desk-resume');
const browser=await chromium.launch({executablePath:await browserExecutable(),headless:true});
const context=await browser.newContext({viewport:{width:1280,height:900}});
const page=await context.newPage(),errors=[];
page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
let harnessIndex=0,posts=0,readView=null,postHandler=null,getHandler=null;
const routePattern='**/api/studio/ai-runs/**';
await page.route('**/__resume-harness*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/ai-desk.css"><style>:root{--ink:#262626;--muted:#666;--accent:#8f442c;--line:#ddd;--surface:white}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}main{width:100%;max-width:420px;padding:12px}</style><main id="mount"></main>'}));
await page.route(routePattern,async route=>{
 const request=route.request();
 if(request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/next')){
  posts++;
  if(postHandler)return postHandler(route);
  return route.fulfill({status:500,json:{error:'Unexpected AI continuation in UI fixture'}});
 }
 if(request.method()==='GET'&&getHandler)return getHandler(route);
 if(request.method()==='GET'&&readView)return route.fulfill({json:readView});
 return route.continue();
});
async function mount(run,{signedIn=true,validModel=true}={}){
 readView=run;getHandler=null;
 await page.goto(f.origin+'/__resume-harness?case='+(++harnessIndex));
 await page.evaluate(async({run,signedIn,validModel,index})=>{
  const {createAiDesk}=await import('/ai-desk.js');
  const health=await(await fetch('/api/health')).json();
  window.resumeRequestLog=[];
  const host={
   mount:document.querySelector('#mount'),
   state:()=>({hasPhoto:true,signedIn,validModel,busy:false,name:'synthetic.png',model:'test-model'}),
   setClassic(){},showPicture(){},remember(){},owns(){return true;},
   async api(url,body){
    const request={url,method:body===undefined?'GET':'POST',done:false};window.resumeRequestLog.push(request);
    const response=await fetch(url,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Paint-CSRF':health.csrf},body:JSON.stringify(body)});
    const result=await response.json();
    request.done=true;
    if(!response.ok)throw Object.assign(Error(result.error||'本机连接暂时中断，请刷新进度。'),{status:response.status});
    return result;
   }
  };
  window.deskResumeTest=createAiDesk(host);
  window.deskResumeTest.restoreRun(run,'resume-ui-'+index);
 },{run,signedIn,validModel,index:harnessIndex});
}
const text=()=>page.locator('.desk-notice').textContent();
async function deadline(promise,label){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),15000);})]);}finally{clearTimeout(timer);}}
try{
 await fs.mkdir(out,{recursive:true});
 const source=await f.source();
 f.bridge.paintTexturePass=false;
 const fresh=await f.ok('/api/studio/ai-runs',{mode:'auto',auto:{paint:true,paintStyle:'anime',paintLevel:4,referenceProvider:'none'},requestKey:randomUUID(),source});
 await f.ok('/api/studio/ai-runs/'+fresh.id+'/next',{workflowId:fresh.workflowId,step:fresh.next,revision:fresh.revision});
 const failed=await f.wait(fresh.id),generationCount=f.bridge.images.length;
 assert.equal(failed.queue,'paused');assert.equal(failed.resumeBlock?.kind,'quality-review');
 assert.equal(failed.done,false);assert.ok(generationCount>0);
 // A quality block is visible without opening hidden step details. Inspecting it
 // remains a read-only action even if the model is unavailable or signed out.
 for(const width of [1280,320]){
  await page.setViewportSize({width,height:900});
  await mount(failed,{signedIn:false,validModel:false});
  assert.equal(await page.locator('#desk-start').textContent(),'查看验收问题');
  assert.equal(await page.locator('#desk-start').isDisabled(),false);
  assert.match(await page.locator('.desk-resume-block').textContent(),/成片验收未通过/);
  assert.ok((await text()).includes(failed.resumeBlock.message));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:path.join(out,'quality-'+width+'.png')});
 }
 const beforeReviewPosts=posts;
 await page.route('**/studio/?*',route=>route.fulfill({contentType:'text/html',body:'<title>Existing quality review</title>'}));
 await page.locator('#desk-start').click();
 await page.waitForURL(url=>url.pathname==='/studio/');
 const target=new URL(page.url());
 assert.equal(target.searchParams.get('project'),failed.id);
 assert.equal(target.searchParams.get('photo'),failed.photoId);
 assert.equal(target.searchParams.get('agent'),failed.resumeBlock.agentId);
 assert.equal(posts,beforeReviewPosts);assert.equal(f.bridge.images.length,generationCount);
 await page.unroute('**/studio/?*');
 const inputBlocked={...failed,resumeBlock:{...failed.resumeBlock,kind:'input-required',stepId:'skin',message:'原图片请求未成功，请核对保留的原请求。'}};
 await mount(inputBlocked);
 assert.equal(await page.locator('#desk-start').textContent(),'查看待处理步骤');
 assert.ok((await text()).includes(inputBlocked.resumeBlock.message));
 // An ordinary paused run still resumes. While its POST is in flight, an
 // immediate message and lock make repeated clicks unambiguous and harmless.
 const paused={...fresh,queue:'paused',busy:false,resumeBlock:null,message:'已完成正在处理的步骤并暂停；继续时复用检查点。'};
 await mount(paused);
 assert.equal(await page.locator('#desk-start').textContent(),'继续全自动');
 let releasePost;
 const gate=new Promise(resolve=>{releasePost=resolve;});
 const running={...paused,busy:true,queue:'running',message:'流程已恢复，正在复用已有检查点。'};
 postHandler=async route=>{await gate;readView=running;await route.fulfill({status:202,json:running});};
 const beforeResume=posts;
 await page.locator('#desk-start').evaluate(button=>{button.click();button.click();});
 await page.waitForFunction(()=>document.querySelector('.desk-notice')?.textContent==='正在恢复全自动…');
 assert.equal(await page.locator('#desk-start').isDisabled(),true);
 await page.waitForFunction(()=>window.deskResumeTest.locked());
 assert.equal(posts,beforeResume+1);
 await page.screenshot({path:path.join(out,'resume-pending-320.png')});
 releasePost();
 await page.waitForFunction(()=>!window.deskResumeTest.locked()&&document.querySelector('#desk-start')?.textContent==='正在处理…');
 assert.equal(posts,beforeResume+1);
 // Failed POSTs and stale revisions are explained and do not silently loop.
 for(const [status,message] of [[503,'本机连接暂时中断，请刷新进度。'],[409,'照片版本已变化，请重新打开工作流。']]){
  await mount(paused);
  postHandler=route=>route.fulfill({status,json:{error:message}});
  const beforeError=posts;
  await page.locator('#desk-start').click();
  await page.waitForFunction(expected=>document.querySelector('.desk-notice')?.textContent===expected,message);
  assert.equal(await page.locator('#desk-start').isDisabled(),false);
  assert.equal(posts,beforeError+1);
 }
 // A background read that started before explicit refresh must not put the
 // screen back into Running after the refreshed view has shown a QA block.
 await mount(running);
 let releaseOldRead,oldReadStarted;
 const oldReadGate=new Promise(resolve=>{releaseOldRead=resolve;}),oldReadSeen=new Promise(resolve=>{oldReadStarted=resolve;});
 let readNumber=0;
 getHandler=async route=>{
  if(++readNumber===1){oldReadStarted();await oldReadGate;return route.fulfill({json:running});}
  return route.fulfill({json:failed});
 };
 await deadline(oldReadSeen,'Background poll did not reach the controlled stale-read fixture');
 await page.getByRole('button',{name:'刷新状态',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#desk-start')?.textContent==='查看验收问题');
 releaseOldRead();
 await page.waitForFunction(()=>window.resumeRequestLog.filter(r=>r.method==='GET'&&r.done).length===2);
 assert.equal(await page.locator('#desk-start').textContent(),'查看验收问题');
 assert.ok((await text()).includes(failed.resumeBlock.message));
 // A previous informational notice from viewing a completed intermediate image
 // must yield to a newly returned semantic blocker.
 const inspecting={...failed,resumeBlock:null,busy:true,queue:'running',message:'正在进行整图验收。'};
 await mount(inspecting);
 readView=failed;
 await page.locator('summary').filter({hasText:/查看全部/}).click();
 await page.locator('[data-desk-step=person] button').click();
 assert.match(await text(),/正在查看/);
 await page.waitForFunction(expected=>document.querySelector('.desk-notice')?.textContent===expected,failed.resumeBlock.message);
 assert.equal(await page.locator('#desk-start').textContent(),'查看验收问题');
 // Refresh is itself an explicit action. It locks destructive context changes
 // and explains failure rather than leaving an apparently inert button.
 await mount(paused);
 let releaseRefresh;
 const refreshGate=new Promise(resolve=>{releaseRefresh=resolve;});
 getHandler=async route=>{await refreshGate;return route.fulfill({json:failed});};
 await page.getByRole('button',{name:'刷新状态',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.desk-notice')?.textContent==='正在刷新状态…');
 const newRound=page.getByRole('button',{name:'另开一轮',exact:true});
 assert.equal(await newRound.isDisabled(),true);
 await newRound.evaluate(button=>button.click());
 assert.equal(new URL(page.url()).searchParams.get('deskRun'),paused.id);
 releaseRefresh();
 await page.waitForFunction(()=>!window.deskResumeTest.locked()&&document.querySelector('#desk-start')?.textContent==='查看验收问题');
 await mount(paused);
 getHandler=route=>route.fulfill({status:503,json:{error:'读取进度失败，请稍后刷新。'}});
 await page.getByRole('button',{name:'刷新状态',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.desk-notice')?.textContent==='读取进度失败，请稍后刷新。');
 assert.equal(await page.getByRole('button',{name:'刷新状态',exact:true}).isDisabled(),false);
 assert.equal(f.bridge.images.length,generationCount);
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({pass:true,realAiCalls:0,qualityBlockVisible:true,reviewNeedsNoLogin:true,reviewNoResubmit:true,normalResumeFeedback:true,doubleClickSinglePost:true,networkAndStaleErrorsVisible:true,lateReadCannotOverwriteRefresh:true,blockOverridesOldNotice:true,newRoundLockedDuringRefresh:true,refreshErrorVisible:true,display320:true}));
}catch(error){
 console.error('Resume UI failure:',page.url(),await page.locator('.desk-notice').allTextContents(),errors);
 await page.screenshot({path:path.join(out,'failure.png')});throw error;
}finally{await context.close();await browser.close();await f.close();}
