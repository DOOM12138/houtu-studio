import {FACE_RETOUCH_LEVEL_VERSION} from '/face-retouch-levels.js';
// The quick panel uses the existing durable single-face workflow and compose path.
export function createFacePanel(host) {
 const {mount,api}=host;
 const modes={cos:'质感厚涂',anime:'二次元厚涂',natural:'非厚涂精修'};
 let mode='cos',level=8,blend=0,rect=null,selectionIdentity=null,record=null,photoId=null;
 let locked=false,applying=false,polling=false,timer=null,message='',error=false;
 let controls={},loaded=false;
 const clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
 const same=(a,b)=>!!a&&!!b&&a.id===b.id&&a.cursor===b.cursor;
 const storageKey=id=>'houtu-face-panel-v1:'+id;
 const running=status=>['queued','pending','running','preparing','rendering','composing'].includes(status);
 const own=rec=>rec===record&&same(host.identify(),rec.displayIdentity);
 const connection=state=>state.connection?{connection:{id:state.connection.id,bindingId:state.connection.bindingId,kind:state.connection.kind}}:{};
 const binding=state=>JSON.stringify({model:state.model,...connection(state)});
 const authorized=state=>state.signedIn||state.connection?.kind==='relay';
 const unresolved=rec=>!!(rec?.prepareUnknown||rec?.nextUnknown);
 function save(rec=record) {
  if(!rec)return;
  // A durable request key must exist before preparation or advancement is sent.
  const {targetMask,...durable}=rec;
  localStorage.setItem(storageKey(rec.photoId),JSON.stringify(durable));
 }
 function tell(text,bad=false){message=text;error=bad;sync();}
 function validRectangle(value,state=host.state()){
  if(!value||!['x','y','width','height'].every(k=>Number.isFinite(value[k])))return false;
  return value.x>=0&&value.y>=0&&value.width>0&&value.height>0&&value.x+value.width<=1.000001&&value.y+value.height<=1.000001&&Math.round(value.width*state.width)>=64&&Math.round(value.height*state.height)>=64;
 }
 function mask(value,width,height){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d');if(!context)throw Error('无法建立脸部范围。');
  context.fillStyle='black';context.fillRect(0,0,width,height);
  context.fillStyle='white';
  const left=Math.round(value.x*width),top=Math.round(value.y*height);
  context.fillRect(left,top,Math.round(value.width*width),Math.round(value.height*height));
  const result=canvas.toDataURL('image/png');if(!result.startsWith('data:image/png;'))throw Error('脸部范围编码失败。');return result;
 }
 function node(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;}
 function button(id,label,action){const b=node('button',label);b.id=id;b.type='button';b.onclick=action;return b;}
 function field(label,input){const l=node('label',label,'panel-field');l.append(input);return l;}
 function range(id,value){const input=node('input');input.type='range';input.id=id;input.value=value;input.style.width='100%';input.style.minWidth='0';return input;}
 function render(){
  const root=node('section',undefined,'face-paint-panel');root.setAttribute('aria-label','脸部厚涂');
  const select=node('select');select.id='face-paint-mode';select.hidden=true;for(const [id,label]of Object.entries(modes))select.add(new Option(label,id));select.value=mode;
  select.onchange=()=>{mode=select.value;sync();};
  const choices=node('div',undefined,'face-paint-modes');choices.setAttribute('role','radiogroup');choices.setAttribute('aria-label','处理方式');
  const modeButtons=Object.entries(modes).map(([id,label])=>{const b=button('face-paint-mode-'+id,label,()=>{mode=id;sync();});b.setAttribute('role','radio');choices.append(b);return [id,b];});
  const strength=range('face-paint-level',level);strength.min=1;strength.max=10;strength.step=1;
  const levelLabel=node('span');const levelField=field('',strength);levelField.prepend(levelLabel);
  strength.oninput=()=>{level=Number(strength.value);sync();};
  const hint=node('p','','hint');
  const routeHint=node('p','厚涂出图：自动检测本机模型和可用显存；不可用时使用已选云端连接。','hint');routeHint.id='face-paint-route';routeHint.setAttribute('role','status');
  const detectRoute=button('face-paint-detect','检测本地厚涂硬件',async()=>{detectRoute.disabled=true;try{const r=await api('/api/local-paint?context=1&style='+mode);const g=r.hardware.gpus.filter(g=>g.verified&&!g.software).map(g=>g.name+' · '+(g.dedicatedBytes/1024**3).toFixed(1)+' GiB显存').join('；');routeHint.textContent=(g?g+'。':'')+r.route.reason;}catch{routeHint.textContent='硬件检测暂不可用；生成时仍会重新核对，不会猜测本地能力。';}finally{detectRoute.disabled=false;}});
  const choose=button('face-paint-select','矩形框选脸部',()=>{if(locked||host.state().preview)return;host.selectRectangle();tell('在照片上按住拖动矩形，框住脸部；松开即可确认。');});choose.className='outline wide';
  const selected=node('p','','hint');
  const generate=button('face-paint-generate','开始脸部厚涂',()=>void generateImage());generate.className='primary wide';
  const status=node('p','','hint');status.id='face-paint-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const recover=button('face-paint-refresh','刷新已保存任务',()=>void recoverRecord());
  const links=node('div',undefined,'panel-actions');
  const divider=node('hr');const blendTitle=node('h3','原图融合');
  const fusion=range('face-paint-blend',blend);fusion.min=0;fusion.max=100;fusion.step=1;
  const blendLabel=node('span');const blendField=field('',fusion);blendField.prepend(blendLabel);
  fusion.oninput=()=>{blend=Number(fusion.value);sync();};
  const compose=button('face-paint-compose','溶图并应用',()=>void recompose());compose.className='outline wide';
  root.append(choose,selected,node('h3','处理方式'),choices,select,hint,levelField,generate,status,recover,links,divider,blendTitle,blendField,node('p','0% 使用本次效果；100% 保留原图。溶图只使用已保存的出图。','hint'),compose);
  const model=host.modelElement?.();if(model)root.append(model);
  root.append(routeHint,detectRoute);mount.replaceChildren(root);controls={routeHint,detectRoute,select,modeButtons,strength,levelLabel,hint,choose,selected,generate,status,recover,links,fusion,blendLabel,compose};sync();
 }
 function sync(){
  if(!controls.generate)return;
  const s=host.state(),working=locked||!!record?.active||unresolved(record);
  controls.routeHint.hidden=controls.detectRoute.hidden=mode==='natural';
  controls.select.disabled=controls.strength.disabled=working;
  for(const [id,b]of controls.modeButtons){b.disabled=working;b.setAttribute('aria-checked',String(mode===id));b.setAttribute('aria-pressed',String(mode===id));}
  controls.select.value=mode;controls.strength.value=level;
  controls.levelLabel.textContent=(mode==='natural'?'自然精修程度':'厚涂程度')+' '+level+' / 10';
  controls.hint.textContent=mode==='natural'?'自然精修：保留原画风和实际纹理，不增加厚涂。':'只处理框选脸部，保留人物身份与原有结构。';
  controls.selected.textContent=rect?'脸部范围已设置':'请先框选脸部；选区外保留原图。';
  controls.choose.disabled=working||!s.hasPhoto||!!s.preview;
  controls.generate.disabled=working||s.busy||s.imageRuntimeReady===false||s.selecting||!s.hasPhoto||!authorized(s)||s.validModel===false||!!s.preview||!validRectangle(rect,s);
  controls.generate.textContent=working?'正在处理…':'开始'+modes[mode];
  controls.status.textContent=(error?message:'')||(s.imageRuntimeReady===false?s.imageRuntimeMessage:'')||message||s.imageRuntimeMessage||(!s.hasPhoto?'先导入照片。':!authorized(s)?'生成前请先连接可用账号。':s.validModel===false?'请在模型设置中重新选择可用模型。':'');
  controls.status.dataset.error=String(error);
  controls.recover.hidden=!record;controls.recover.disabled=locked||polling;
  controls.fusion.disabled=locked;controls.fusion.value=blend;controls.blendLabel.textContent='原图融合 '+blend+'%';
  controls.compose.disabled=locked||!!record?.active||unresolved(record)||s.busy||!record?.completed||!own(record)||!!s.preview;
  controls.links.replaceChildren();
  if(record?.childWorkflowId||record?.workflowId){const a=node('a','查看保存的工作流','small');a.href='/workflows/?id='+encodeURIComponent(record.childWorkflowId||record.workflowId);controls.links.append(a);}
 }
 function arm(){clearTimeout(timer);if(record?.active&&!locked)timer=setTimeout(()=>void readProgress(record),1200);}
 async function applyWorkflow(rec,workflow){
  const step=workflow.steps?.find(s=>s.id==='compose'&&s.status==='done');if(!step?.output?.imageAsset)return false;
  const attempt=[...(step.attempts||[])].reverse().find(a=>a.status==='done'&&a.output?.imageAsset===step.output.imageAsset);
  const ref={workflowId:workflow.id,assetId:step.output.imageAsset,stepId:'compose',attemptId:attempt?.id||null};
  const key=JSON.stringify(ref);if(rec.applied===key)return true;
  rec.completed=true;save(rec);if(!own(rec)){tell('成片已保存；当前照片或历史位置已变化，请查看工作流。');return false;}
  applying=true;
  try{const next=await host.accept(ref,modes[rec.mode]+' · '+(rec.composing?'溶图':'脸部'),rec.displayIdentity);rec.displayIdentity=clone(next||host.identify());selectionIdentity=clone(rec.displayIdentity);rec.applied=key;save(rec);}
  finally{applying=false;}
  return true;
 }
 async function readProgress(rec){
  if(polling||!rec?.runId)return;polling=true;
  try{
   const run=await api('/api/studio/ai-runs/'+rec.runId);rec.workflowId=run.workflowId;
   const child=run.steps?.[0]?.child;if(child){rec.childWorkflowId=child;rec.nextUnknown=false;}
   let workflow=child?await api('/api/workflows/'+child):null;
   if(workflow?.jobId)rec.jobId=workflow.jobId;
   const job=rec.jobId?await api('/api/jobs/'+rec.jobId):null;
   const routeLabel=mount.querySelector('#face-paint-route');if(job?.paintRoute&&routeLabel)routeLabel.textContent=(job.paintRoute.effective==='local'?'本次：本地厚涂。':'本次：云端厚涂。')+job.paintRoute.reason;
   rec.active=Boolean(run.busy||['running','pausing'].includes(run.queue)||job&&running(job.status));
   if(job?.status==='done'){
    workflow=await api('/api/workflows/'+rec.childWorkflowId);rec.active=false;rec.completed=true;save(rec);
    if(rec===record&&await applyWorkflow(rec,workflow)){const geometry=job.composition?.stages?.[0]?.geometry;tell(geometry?.mapping==='ai-result-to-source-context'?'已定位回贴并保存。'+(geometry.supportCoverage<.98?'AI未覆盖的区域保留原图，请对照检查接缝。':'请对照原图检查人物和细节。'):rec.composing?'溶图结果已保存并应用。':'脸部效果已保存。');}
   }else if(rec===record)tell(rec.nextUnknown?'提交结果尚未确认，请刷新已有任务；不会重复生成。':job?.message||run.message||(rec.active?'正在处理…':'已读取保存的任务；没有重新调用 AI。'),['error','interrupted','cancelled'].includes(job?.status)||['error','interrupted'].includes(run.queue));
   save(rec);
  }catch(e){if(rec===record)tell('读取进度失败：'+e.message+'；可刷新已有任务。',true);}
  finally{polling=false;sync();arm();}
 }
 async function generateImage(){
  if(controls.generate?.disabled||locked)return;
  locked=true;clearTimeout(timer);sync();
  let rec;
  try{
   const initial=clone(host.identify()),s=host.state(),initialBinding=binding(s),frozenConnection=clone(connection(s)),frozenModel=clone(s.model),selection=clone(rect),chosenMode=mode,chosenLevel=level;
   if(!validRectangle(selection,s))throw Error('请框选至少 64 × 64 原图像素的脸部范围。');
   const source=await host.pin();const identity=clone(host.identify());
   if(!identity||identity.id!==initial?.id||!same(identity,initial))throw Error('当前照片或历史位置已变化，请重新开始。');
   const latest=host.state();
   if(binding(latest)!==initialBinding||!authorized(latest)||latest.validModel===false)throw Error('模型或账号连接已变化，请确认当前选择后重新开始。');
   rec={photoId:identity.id,displayIdentity:identity,mode:chosenMode,level:chosenLevel,selection,created:Date.now(),requestKey:crypto.randomUUID(),active:true,completed:false,
    width:latest.width,height:latest.height,prepareUnknown:true,
    intent:{mode:'semi',operations:['face'],source,model:frozenModel,...frozenConnection},
    options:{operation:'face',style:chosenMode,paintLevel:chosenLevel,preserve:true,areas:['face'],selection,task:{level:chosenLevel,faceRetouchVersion:FACE_RETOUCH_LEVEL_VERSION,autoTarget:false,sourceRetention:0}},
   };
   record=rec;save(rec);host.changed?.();tell('正在准备脸部任务…');
   const run=await api('/api/studio/ai-runs',{...rec.intent,requestKey:rec.requestKey});rec.runId=run.id;rec.workflowId=run.workflowId;rec.prepareUnknown=false;save(rec);
   if(!own(rec)){rec.active=false;save(rec);throw Error('照片已切换，已保存准备记录；未继续生成。');}
   if(binding(host.state())!==initialBinding||!authorized(host.state())||host.state().validModel===false)throw Error('模型或账号连接已变化；准备记录已保存，未继续生成。');
   const step=run.steps?.find(s=>s.id===run.next);if(!step||run.busy)throw Error('任务已准备，请刷新任务状态。');
   const targetMask=mask(selection,rec.width,rec.height);
   rec.nextSubmitted=true;rec.nextUnknown=true;save(rec);tell('正在处理框选脸部…');
   await api('/api/studio/ai-runs/'+run.id+'/next',{workflowId:run.workflowId,revision:run.revision,step:step.id,options:rec.options,targetMask,...frozenConnection});
   rec.nextUnknown=false;save(rec);
  }catch(e){if(rec){rec.active=!!rec.nextSubmitted;try{save(rec);}catch{}}tell(e.message+' 已保存的任务可刷新查看。',true);}
  finally{locked=false;sync();if(rec?.runId)await readProgress(rec);arm();}
 }
 async function recoverRecord(){
  if(locked||!record)return;locked=true;clearTimeout(timer);sync();const rec=record;
  try{
   if(!rec.runId){
    // Idempotently recover a lost preparation receipt; never advance it here.
    save(rec);
    const run=await api('/api/studio/ai-runs',{...rec.intent,requestKey:rec.requestKey});rec.runId=run.id;rec.workflowId=run.workflowId;rec.prepareUnknown=false;rec.active=!!run.busy;save(rec);
   }
  }catch(e){tell('恢复回执失败：'+e.message,true);}
  finally{locked=false;if(rec.runId)await readProgress(rec);sync();arm();}
 }
 async function recompose(){
  if(controls.compose?.disabled||locked)return;locked=true;clearTimeout(timer);sync();const rec=record,value=blend;
  try{
   if(!own(rec))throw Error('当前照片或历史位置已变化，请查看保存的工作流。');
   const workflow=await api('/api/workflows/'+rec.childWorkflowId);
   if(!own(rec))throw Error('当前照片或历史位置已变化。');
   rec.composing=true;rec.blend=value;save(rec);tell('正在溶图，不会重新调用 AI…');
   const job=await api('/api/workflows/'+rec.childWorkflowId+'/retry',{step:'compose',revision:workflow.revision,targetSettings:{autoTarget:false,sourceRetention:value}});
   rec.jobId=job.id||rec.jobId;rec.active=running(job.status);save(rec);
   if(job.status==='done'&&await applyWorkflow(rec,await api('/api/workflows/'+rec.childWorkflowId)))tell('溶图结果已保存并应用。');
  }catch(e){tell('溶图状态：'+e.message+'；请刷新已保存任务。',true);}
  finally{locked=false;sync();if(rec?.runId)await readProgress(rec);arm();}
 }
 function sourceChanged(){
  if(applying)return;
  const identity=host.identify();if(!same(identity,selectionIdentity)){rect=null;selectionIdentity=null;host.repaint?.();}
  if(identity?.id!==photoId||!loaded){
   clearTimeout(timer);photoId=identity?.id||null;record=null;loaded=true;
   if(photoId){try{record=JSON.parse(localStorage.getItem(storageKey(photoId))||'null');}catch{message='已保存的脸部任务记录无法读取。';}}
   if(record){mode=record.mode||'cos';level=record.level||8;blend=record.blend||0;message='已恢复任务记录，可刷新进度；不会自动重新生成。';if(record.runId)void readProgress(record);}
   else message='';
  }
  sync();arm();
 }
 return {render,sync,rectangle:()=>clone(rect),setRectangle(value){if(value&&!validRectangle(value)){rect=null;selectionIdentity=null;host.repaint?.();tell('脸部选区至少需要原图 64 × 64 像素。',true);return;}rect=clone(value);selectionIdentity=clone(host.identify());host.repaint?.();sync();},sourceChanged,isBusy:()=>locked||!!record?.active||unresolved(record)};
}
