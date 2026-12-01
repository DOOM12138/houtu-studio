import {normalizeModel} from './model-options.js';

import {isDeepSeekOfficialUrl} from './connection-presets.js';
// Separate selection keys keep planning and rendering model choices independent.
export function createModelPicker({mount,onChange=()=>{},storageKey='houtu-selected-model',labelText='AI 主模型',noteText='用于读图分析与发起修图；内置绘图引擎由 ChatGPT 服务提供。'}){
  const key=storageKey;let selected=null,models=[],loading=false,disabled=false,signedIn=false,generation=0,connection=null,scope=null;
  try{selected=normalizeModel(localStorage.getItem(key));}catch{}
  const label=document.createElement('label'),row=document.createElement('div'),select=document.createElement('select'),refresh=document.createElement('button'),status=document.createElement('p'),note=document.createElement('p'),source=document.createElement('p');
  mount.classList.add('model-picker');select.id=mount.id+'-select';label.htmlFor=select.id;label.textContent=labelText;
  row.className='model-picker-row';refresh.type='button';refresh.textContent='刷新列表';status.className='field-hint hint';status.setAttribute('role','status');note.className='field-hint hint';note.textContent=noteText;
  source.className='field-hint hint';source.hidden=true;source.style.overflowWrap='anywhere';source.setAttribute('role','status');
  mount.style.minWidth='0';row.style.flexWrap='wrap';select.style.minWidth='0';select.style.maxWidth='100%';select.style.flex='1 1 140px';status.style.overflowWrap='anywhere';note.style.overflowWrap='anywhere';
  row.append(select,refresh);mount.append(source,label,row,status,note);
  const selectionKey=()=>scope?key+':connection:'+scope:key;
  function adoptConnection(value){
    if(!value||typeof value.id!=='string'||!['official','relay'].includes(value.kind))return;
    const nextScope=value.id+'/'+(value.bindingId||'unconfirmed');
    if(nextScope!==scope){let saved=null;try{saved=localStorage.getItem(key+':connection:'+nextScope);}catch{}
      const legacy=scope===null&&value.kind==='official';selected=saved!==null?normalizeModel(saved):legacy?selected:null;scope=nextScope;
      try{localStorage.setItem(selectionKey(),selected||'');}catch{}
    }
    connection={id:value.id,bindingId:value.bindingId||null,name:String(value.name||'未命名连接'),kind:value.kind};
    source.replaceChildren(document.createTextNode('当前整套连接：'+connection.name+' · '));const link=document.createElement('a');link.href='/settings/#accounts';link.textContent='管理连接';source.append(link);source.hidden=false;
    note.textContent=connection.kind==='relay'&&(value.imageProtocol==='none'||isDeepSeekOfficialUrl(value.baseUrl))?'本连接用于读图分析与规划，不提供图片生成。默认模型按此连接的配置提交；服务实际返回的型号单独记录。':connection.kind==='relay'&&value.imageProtocol==='qwen-images'?'本轮使用同一套 Qwen 连接；所选主模型负责分析，绘图模型为 '+(value.imageModel||'尚未配置')+'。生成与回贴结果需单独核对。':connection.kind==='relay'?'本轮分析与出图使用所选中转连接；没有选择主模型时，仅使用该连接明确配置的默认模型。绘图能力需由该站实际支持。':noteText;
  }
  function render(){
    select.replaceChildren(new Option(connection?.kind==='relay'?(models.some(model=>model.isDefault)?'使用连接已配置的默认模型':'请明确选择模型（未配置默认）'):'跟随客户端默认',''));
    for(const model of models)select.append(new Option(model.name+(model.isDefault?' · 推荐默认':''),model.id));
    if(selected&&!models.some(model=>model.id===selected)){const missing=new Option(selected+'（当前不可用／待确认）',selected);missing.disabled=true;select.append(missing);}
    select.value=selected||'';select.disabled=disabled||loading||!signedIn;refresh.disabled=disabled||loading;
  }
  async function reload(force=false){
    const token=++generation;loading=true;status.textContent='正在读取账号模型…';render();onChange();
    try{const response=await fetch('/api/models'+(force?'?refresh=1':''));const data=await response.json();if(!response.ok)throw Error(data.error||'读取失败，请重试。');if(token!==generation)return;
      adoptConnection(data.connection);models=Array.isArray(data.models)?data.models.filter(model=>typeof model.id==='string'&&typeof model.name==='string'):[];signedIn=Boolean(data.signedIn);
      status.textContent=data.message||(selected&&models.some(model=>model.id===selected)?'已选：'+models.find(model=>model.id===selected).name:!models.length?'账号未返回可选模型，可使用客户端默认。':selected&&!models.some(model=>model.id===selected)?'此前所选模型不可用，请重新选择。':'模型列表已更新，未额外调用AI。');
      if(connection?.kind==='relay'&&!selected&&!models.some(model=>model.isDefault))status.textContent='此中转连接未配置可用默认模型，请明确选择模型，或到连接设置中配置。';
    }catch(error){if(token!==generation)return;models=[];signedIn=false;status.textContent=error.message||'模型列表读取失败，请刷新重试。';}
    finally{if(token===generation){loading=false;render();onChange();}}
  }
  select.addEventListener('change',()=>{selected=normalizeModel(select.value);try{scope?localStorage.setItem(selectionKey(),selected||''):selected?localStorage.setItem(key,selected):localStorage.removeItem(key);}catch{}status.textContent=selected?'已选：'+(models.find(model=>model.id===selected)?.name||selected):connection?.kind==='relay'?'新任务仅使用此连接已配置的默认模型；实际模型会写入记录。':'新任务跟随客户端默认；实际模型会写入任务记录。';render();onChange();});
  refresh.addEventListener('click',()=>reload(true));render();queueMicrotask(()=>reload());
  const connectionChanged=()=>void reload(true);window.addEventListener('houtu:connections-changed',connectionChanged);window.addEventListener('storage',event=>{if(event.key==='houtu-connections-updated')connectionChanged();});
  return {get value(){return selected;},get connection(){return connection?{...connection}:null;},valid:()=>!loading&&signedIn&&(selected?models.some(model=>model.id===selected):connection?.kind==='relay'?models.some(model=>model.isDefault):true),set(value){selected=normalizeModel(value);status.textContent=selected?(models.find(model=>model.id===selected)?'已选：'+models.find(model=>model.id===selected).name:'此前所选模型待确认，请刷新列表。'):'跟随连接默认；实际模型会写入任务记录。';render();},setDisabled(value){disabled=Boolean(value);render();},reload};
}
