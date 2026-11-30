import {EventEmitter} from 'node:events';
import {RelayBridge} from '../lib/relay-bridge.mjs';
import {accountSnapshot} from './accounts.mjs';
import {publicConnection} from './connections.mjs';

const mismatch=()=>Error('此任务绑定的连接或 Key 版本与当前连接不同，请切回原连接，或建立新任务。');
// Official record UUIDs are local-ledger IDs: a verified same email remains resumable after project import.
const identity=a=>a?.kind==='relay'?'relay:'+a.connectionId+':'+a.bindingId:a?'official:'+a.email.toLowerCase():null;
const relayAccount=p=>accountSnapshot({id:p.bindingId,kind:'relay',connectionId:p.id,bindingId:p.bindingId,label:p.name,baseUrl:p.baseUrl,analysisProtocol:p.analysisProtocol,imageProtocol:p.imageProtocol});
export class ConnectionRouter extends EventEmitter{
 constructor({official,store,relayFactory=profile=>new RelayBridge(profile)}){super();this.official=official;this.store=store;this.relayFactory=relayFactory;this.relays=new Map();this.captured=new WeakMap();this.threads=new Map();this.forwarders=new Map();this.attach(official);}
 attach(adapter){if(this.forwarders.has(adapter))return;const notification=(method,params)=>this.emit('notification',method,params),disconnected=()=>{if(this.selected().adapter===adapter)this.emit('disconnected');};adapter.on?.('notification',notification);adapter.on?.('disconnected',disconnected);this.forwarders.set(adapter,{notification,disconnected});}
 selected(){const profile=this.store.current();if(!profile){if(this.store.view().selectedId!=='official')throw Error('所选连接不可用，未切换到官方登录。');return {adapter:this.official,profile:null};}let adapter=this.relays.get(profile.bindingId);if(!adapter){adapter=this.relayFactory(profile);this.relays.set(profile.bindingId,adapter);this.attach(adapter);}return {adapter,profile};}
 get home(){const {adapter}=this.selected();return adapter.home||this.official.home;}
 view(){return this.store.view();}
 connection(){const profile=this.store.current();return profile?{...publicConnection(profile),kind:'relay'}:{id:'official',kind:'official',name:'官方 ChatGPT 登录'};}
 async account(){const {profile}=this.selected();return profile?relayAccount(profile):this.official.account();}
 async models(options={}){const {adapter,profile}=this.selected();if(typeof adapter.models!=='function'){if(!profile)return [];throw Error('所选中转站连接未提供模型列表，未切换到其他连接。');}return adapter.models(options);}
 capture(control){
  if(!control||typeof control!=='object'||Array.isArray(control))throw Error('任务连接信息无效。');
  const expected=control.account==null?null:accountSnapshot(control.account);if(control.account!=null&&!expected)throw mismatch();
  const selected=this.selected();let actual;
  if(selected.profile)actual=relayAccount(selected.profile);
  else{if(expected?.kind==='relay')throw mismatch();const owner={account:expected};const captured=this.official.capture(owner);actual=accountSnapshot(owner.account||captured);if(!actual||actual.kind==='relay')throw Error('无法确认官方登录账号。');}
  const frozen=this.captured.get(control);if(!actual||expected&&identity(expected)!==identity(actual)||frozen&&(frozen.identity!==identity(actual)||frozen.adapter!==selected.adapter))throw mismatch();
  if(!frozen)this.captured.set(control,{adapter:selected.adapter,identity:identity(actual),account:actual});
  control.account=actual;return actual;
 }
 async invoke(method,control,args){this.capture(control);const bound=this.captured.get(control);const result=await bound.adapter[method](...args);if(control.threadId)this.threads.set(control.threadId,bound.adapter);return result;}
 begin(job,...args){return this.invoke('begin',job,[job,...args]);}
 critique(image,reference=null,instructions=null,extra=[],control=null){control||={};return this.invoke('critique',control,[image,reference,instructions,extra,control]);}
 analyzeImages(images,instructions,control=null){control||={};return this.invoke('analyzeImages',control,[images,instructions,control]);}
 login(...args){return this.official.login(...args);}
 logout(...args){return this.official.logout(...args);}
 cancel(control){let adapter=this.captured.get(control)?.adapter||(control?.threadId?this.threads.get(control.threadId):null);if(!adapter){const account=accountSnapshot(control?.account);if(!account)throw Error('无法确认要停止的任务连接。');adapter=account.kind==='relay'?this.relays.get(account.bindingId):this.official;}if(!adapter)throw Error('原任务连接不可用，未停止其他连接的任务。');return adapter.cancel(control);}
 imageRuntimeStatus(){const {adapter,profile}=this.selected();return adapter.imageRuntimeStatus?.()||(profile?{ready:null,checked:false,component:'relay-api',message:'中转站 API 已配置；实际绘图能力以服务回执为准。'}:null);}
 async stop(){const adapters=new Set([this.official,...this.relays.values()]);const results=await Promise.allSettled([...adapters].map(adapter=>adapter.stop?.()));for(const [adapter,handlers]of this.forwarders){adapter.off?.('notification',handlers.notification);adapter.off?.('disconnected',handlers.disconnected);}this.forwarders.clear();const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;}
}
