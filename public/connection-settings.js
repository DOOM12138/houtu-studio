import {DEEPSEEK_PRESET,QWEN_PRESET,isDeepSeekOfficialUrl,isQwenLegacyUrl,qwenWorkspace,qwenWorkspaceUrl,QWEN_REGIONS} from './connection-presets.js';
// Connection management never reads a saved secret back into the browser.
export function mountConnectionSettings(mount,{onChange=()=>{}}={}){
 const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const label=(text,control)=>{const n=node('label',text);n.style.display='grid';n.style.gap='5px';n.append(control);return n;};
 const input=(id,type='text')=>{const n=node('input');n.id=id;n.type=type;n.style.minWidth='0';n.style.width='100%';n.style.maxWidth='100%';n.style.boxSizing='border-box';return n;};
 const button=(text,id,fn)=>{const n=node('button',text);n.type='button';n.id=id;n.onclick=fn;return n;};
 const paragraph=text=>{const p=node('p',text);p.className='hint';p.style.overflowWrap='anywhere';return p;};
 mount.style.minWidth='0';mount.replaceChildren(node('h3','API Key 与整套连接'));
 const guide=node('a','本地测试与云端配置说明');guide.href='/docs/LOCAL_CLOUD_TESTING.html';guide.target='_blank';guide.rel='noopener';mount.append(guide);
 mount.append(paragraph('无需登录 ChatGPT，可直接配置 DeepSeek、Qwen 百炼或中转站。每套连接单独保存；同一地址可以绑定不同 Key。整套切换后，新任务使用所选连接，已有任务保留原绑定。'));
 const current=paragraph('正在读取当前连接…');current.id='connection-current';
 const select=node('select');select.id='connection-select';select.style.width='100%';select.style.maxWidth='100%';select.style.minWidth='0';
 const status=paragraph('');status.id='connection-status';status.setAttribute('role','status');
 const cards=node('div');cards.id='connection-list';
 const form=node('form');form.id='connection-form';form.style.display='grid';form.style.gap='10px';form.style.minWidth='0';
 const heading=node('h4','新增中转连接'),name=input('connection-name'),url=input('connection-url','url'),key=input('connection-key','password'),defaultModel=input('connection-default-model'),imageModel=input('connection-image-model');
 const preset=node('select');preset.id='connection-preset';preset.add(new Option('自定义 API／中转站','custom'));preset.add(new Option('DeepSeek V4 Flash · 官方 Key','deepseek'));preset.add(new Option('Qwen 图像编辑 · 百炼 Key','qwen'));preset.style.maxWidth='100%';preset.style.minWidth='0';
 name.required=true;name.maxLength=80;url.required=true;url.maxLength=2000;url.placeholder='https://relay.example/v1';key.autocomplete='new-password';key.spellcheck=false;key.setAttribute('autocapitalize','off');key.placeholder='输入此连接的 API Key';defaultModel.maxLength=128;imageModel.maxLength=128;
 const analysis=node('select');analysis.id='connection-analysis-protocol';analysis.add(new Option('Responses API','responses'));analysis.add(new Option('Chat Completions API','chat-completions'));
 const image=node('select');image.id='connection-image-protocol';image.add(new Option('Responses 内置绘图','responses'));image.add(new Option('Images Edits API','images-edits'));image.add(new Option('Qwen Images JSON · 图像编辑','qwen-images'));image.add(new Option('仅分析／不提供出图','none'));
 for(const n of [analysis,image]){n.style.width='100%';n.style.minWidth='0';n.style.maxWidth='100%';}
 const save=node('button','保存连接');save.type='submit';save.id='connection-save';const cancel=button('取消编辑','connection-cancel',()=>reset());cancel.hidden=true;
 const workspace=input('connection-qwen-workspace'),region=node('select');region.id='connection-qwen-region';region.style.maxWidth='100%';region.style.minWidth='0';for(const [id,text]of Object.entries(QWEN_REGIONS))region.add(new Option(text,id));workspace.placeholder='从百炼控制台复制业务空间 ID（不是 Key）';workspace.maxLength=63;workspace.spellcheck=false;workspace.autocomplete='off';
 const workspaceFields=node('div');workspaceFields.id='connection-qwen-fields';workspaceFields.style.minWidth='0';workspaceFields.append(label('百炼业务空间 ID',workspace),label('API Key 所在地域',region),paragraph('填入后生成同一套分析和绘图地址。也可直接粘贴控制台的完整 API 基础地址；第三方中转保持其原地址。'));
 const actions=node('div');actions.className='settings-actions';actions.append(save,cancel);
 const protocolHint=paragraph('');protocolHint.id='connection-image-hint';
 form.append(heading,label('快捷配置',preset),label('连接名称',name),label('API 基础地址',url),workspaceFields,label('API Key',key),label('分析协议',analysis),label('出图协议',image),label('默认主模型／Images Edits 出图模型（选填）',defaultModel),label('绘图模型（Qwen 必填／Responses 选填）',imageModel),protocolHint,paragraph('已存 Key 不会显示。编辑时留空表示保留原 Key；输入新 Key 表示替换并建立新的绑定版本。出图协议与模型需由服务实际支持。'),actions);
 mount.append(current,label('整套任务连接',select),status,cards,form);
 let profiles=[],selectedId='official',editing=null,pending=false,runtimeBusy=false,loaded=false,stopped=false,epoch=0;
 const announce=()=>{window.dispatchEvent(new Event('houtu:connections-changed'));try{localStorage.setItem('houtu-connections-updated',String(Date.now()));}catch{}onChange();};
 const message=(text,error=false)=>{status.textContent=text;status.classList.toggle('settings-error',error);};
 async function request(route,body){
  let init;
  if(body!==undefined){const h=await fetch('/api/health'),v=await h.json();if(!h.ok||!v.csrf)throw Error('本机连接校验失败，请刷新。');init={method:'POST',headers:{'Content-Type':'application/json','X-Paint-CSRF':v.csrf},body:JSON.stringify(body)};}
  const response=await fetch(route,init),data=await response.json();if(!response.ok)throw Error(data.error||'连接操作未完成。');return data;
 }
 const controls=()=>[...mount.querySelectorAll('input,select,button')];
 function disabled(){
  for(const c of controls())c.disabled=pending||runtimeBusy||!loaded;
  imageModel.required=image.value==='qwen-images';
  workspaceFields.hidden=image.value!=='qwen-images';workspace.required=image.value==='qwen-images'&&(!url.value.trim()||isQwenLegacyUrl(url.value));
  if(workspaceFields.hidden)workspace.setCustomValidity('');
  imageModel.disabled=pending||runtimeBusy||!loaded||!['responses','qwen-images'].includes(image.value)||isDeepSeekOfficialUrl(url.value);protocolHint.textContent=isDeepSeekOfficialUrl(url.value)?'DeepSeek Flash 用于读图分析与修图规划，不直接出图。deepseek-v4-flash 是官方保留的兼容名，现由官方路由至新版 Flash；请求名和实际回执分别记录。':image.value==='qwen-images'?'Qwen：同一套地址和 Key，主模型负责读图分析，绘图模型负责编辑。请使用业务空间专属地址，旧 DashScope 地址可能返回404。业务空间、区域、地址与 Key 必须匹配；3.0 系列最多3张输入，每张发送副本自动适配至9MB以内，原图保留。不支持服务端蒙版，框选由本站裁片与回贴保护；不自动换模型。':image.value==='none'?'此连接仅用于分析，不提交图片生成；本地调色和导出可继续使用。':image.value==='images-edits'?'Images Edits 使用当前所选主模型或此连接明确配置的默认模型；不另行替换绘图模型。':'Responses 可选择独立绘图工具模型；主模型与返回绘图引擎分别记录。';
  for(const c of mount.querySelectorAll('[data-remove-connection]'))if(c.dataset.removeConnection===selectedId)c.disabled=true;
 }
 function render(){
  select.replaceChildren(new Option('官方 ChatGPT 登录','official'));
  for(const p of profiles)select.add(new Option(p.name+' · '+p.id.slice(-6),p.id));select.value=selectedId;
  const p=profiles.find(p=>p.id===selectedId);current.textContent='当前整套连接：'+(p?p.name+(isDeepSeekOfficialUrl(p.baseUrl)?' · DeepSeek 官方 API':' · 中转 API'):'官方 ChatGPT 登录')+(runtimeBusy?'。任务正在运行，连接配置暂不能修改。':'');
  cards.replaceChildren();
  for(const p of profiles){
   const card=node('article');card.className='settings-group';card.style.minWidth='0';card.append(node('h4',p.name),paragraph(p.baseUrl),paragraph((p.id===selectedId?'当前使用 · ':'')+(p.hasKey?'Key 已保存':'尚未配置 Key')+' · 分析：'+p.analysisProtocol+' · 出图：'+(isDeepSeekOfficialUrl(p.baseUrl)||p.imageProtocol==='none'?'不提供出图':p.imageProtocol==='qwen-images'?'Qwen 图像编辑':p.imageProtocol)+' · 主模型：'+(p.defaultModel||'手动选择')+(p.imageModel?' · 绘图模型：'+p.imageModel:'')));
   if(p.imageProtocol==='qwen-images'&&isQwenLegacyUrl(p.baseUrl))card.append(paragraph('需要更新地址：旧 DashScope 域名未接入 Qwen Image 3.0 新接口。点击编辑，填写同地域业务空间 ID；Key 可留空保留。不会重发失败任务。'));
   const row=node('div');row.className='settings-actions';
   row.append(button('编辑','connection-edit-'+p.id,()=>edit(p)),button('测试模型列表','connection-test-'+p.id,()=>perform(async()=>{const result=await request('/api/connections/test',{id:p.id});const count=Array.isArray(result.models)?result.models.length:result.modelCount;message('模型列表读取成功'+(Number.isFinite(count)?'（'+count+' 个）':'')+'，未调用 AI 出图。');})),button('删除','connection-remove-'+p.id,()=>perform(async()=>{if(p.id===selectedId)throw Error('请先明确切换到其他连接，再删除这一套。');if(!confirm('删除连接“'+p.name+'”？已有任务记录会保留；需要继续时仍须原绑定。'))return;await request('/api/connections/remove',{id:p.id});if(editing===p.id)reset();await refresh();announce();message('已删除连接，历史任务保持原绑定。');})));
   const remove=row.lastElementChild;remove.dataset.removeConnection=p.id;if(p.id===selectedId){remove.title='请先切换到其他连接';card.append(paragraph('当前连接不能直接删除，请先在上方明确切换。'));}card.append(row);cards.append(card);
  }
  disabled();
 }
 function reset(){editing=null;form.reset();workspace.setCustomValidity('');url.placeholder='https://relay.example/v1';key.value='';key.required=true;key.placeholder='输入此连接的 API Key';heading.textContent='新增中转连接';save.textContent='保存连接';cancel.hidden=true;disabled();}
 function syncWorkspace(){const saved=qwenWorkspace(url.value);workspace.value=saved?.id||'';region.value=saved?.region||'cn-beijing';workspace.setCustomValidity('');}
 function edit(p){editing=p.id;preset.value=isDeepSeekOfficialUrl(p.baseUrl)?'deepseek':p.imageProtocol==='qwen-images'?'qwen':'custom';name.value=p.name;url.value=p.baseUrl;syncWorkspace();key.value='';key.required=false;key.placeholder='留空保留已存 Key；输入新 Key 替换';analysis.value=p.analysisProtocol;image.value=p.imageProtocol;defaultModel.value=p.defaultModel||'';imageModel.value=!['responses','qwen-images'].includes(image.value)?'':p.imageModel||'';heading.textContent='编辑 API 连接';save.textContent='保存修改';cancel.hidden=false;disabled();name.focus();message('正在编辑“'+p.name+'”。已存 Key 不会回显。');}
 async function refresh(){
  const token=++epoch;
  try{const data=await request('/api/connections');if(token!==epoch||stopped)return;
   profiles=(Array.isArray(data.connections)?data.connections:[]).filter(p=>p.id!=='official');selectedId=data.selectedId||'official';runtimeBusy=Boolean(data.busy);loaded=true;render();
  }catch(error){if(token!==epoch||stopped)return;loaded=false;message('连接配置暂时无法读取，请刷新重试。',true);disabled();}
 }
 async function perform(action){if(pending||runtimeBusy)return;pending=true;disabled();const submittedKey=key.value.trim();try{await action();}catch(error){message(String(error.message||'连接操作未完成。').split(submittedKey||'\u0000').join('[Key 已隐藏]'),true);await refresh();}finally{pending=false;disabled();}}
 preset.onchange=()=>{const choice=preset.value;reset();preset.value=choice;if(choice==='deepseek'){name.value=DEEPSEEK_PRESET.name;url.value=DEEPSEEK_PRESET.baseUrl;analysis.value=DEEPSEEK_PRESET.analysisProtocol;image.value=DEEPSEEK_PRESET.imageProtocol;defaultModel.value=DEEPSEEK_PRESET.defaultModel;heading.textContent='新增 DeepSeek 连接';cancel.hidden=false;disabled();message('已填入 DeepSeek 官方设置，请输入此连接自己的 Key；保存后再明确选用。');key.focus();}else if(choice==='qwen'){name.value=QWEN_PRESET.name;url.value=QWEN_PRESET.baseUrl;url.placeholder='https://业务空间ID.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';analysis.value=QWEN_PRESET.analysisProtocol;image.value=QWEN_PRESET.imageProtocol;defaultModel.value=QWEN_PRESET.defaultModel;imageModel.value=QWEN_PRESET.imageModel;heading.textContent='新增 Qwen 图像编辑连接';cancel.hidden=false;disabled();message('请填写百炼业务空间 ID 并选择 Key 所在地域，或粘贴控制台的完整业务空间地址；不再预填旧 DashScope 地址。保存后明确选择整套连接。');key.focus();}};
 function useWorkspace(){try{url.value=qwenWorkspaceUrl(workspace.value.trim(),region.value);workspace.setCustomValidity('');}catch(error){if(!workspace.value.trim())url.value='';workspace.setCustomValidity(error.message);}disabled();}
 workspace.oninput=useWorkspace;region.onchange=()=>{if(workspace.value.trim())useWorkspace();};
 url.onchange=()=>{syncWorkspace();if(isDeepSeekOfficialUrl(url.value)){image.value='none';imageModel.value='';}disabled();};
 image.onchange=()=>{if(!['responses','qwen-images'].includes(image.value))imageModel.value='';disabled();};
 select.onchange=()=>{const id=select.value;void perform(async()=>{await request('/api/connections/select',{id});await refresh();announce();message('已整套切换到'+(profiles.find(p=>p.id===id)?.name||'官方 ChatGPT')+'；已有任务不会更换绑定。');});};
 form.onsubmit=event=>{event.preventDefault();if(!form.reportValidity())return;if(image.value==='qwen-images'&&isQwenLegacyUrl(url.value)){message('请先填写百炼业务空间 ID 和地域，更新旧 DashScope 地址；未保存或发起出图。',true);workspace.focus();return;}void perform(async()=>{const body={...(editing?{id:editing}:{}),name:name.value.trim(),baseUrl:url.value.trim(),analysisProtocol:analysis.value,imageProtocol:image.value,defaultModel:defaultModel.value.trim()||null,imageModel:!['responses','qwen-images'].includes(image.value)?null:imageModel.value.trim()||null,...(key.value.trim()?{apiKey:key.value.trim()}:{})};await request('/api/connections/save',body);key.value='';reset();await refresh();announce();message('连接已保存，Key 已从表单清空。请明确选择整套连接后使用。');});};
 reset();void refresh();const timer=setInterval(()=>{if(!pending)void refresh();},5000);window.addEventListener('pagehide',()=>{stopped=true;clearInterval(timer);},{once:true});
 return {reload:refresh,stop(){stopped=true;clearInterval(timer);}};
}
