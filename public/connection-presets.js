// Public defaults contain no credentials. Model aliases are scoped to the official API.
export const DEEPSEEK_PRESET=Object.freeze({name:'DeepSeek V4 Flash',baseUrl:'https://api.deepseek.com',analysisProtocol:'chat-completions',imageProtocol:'none',defaultModel:'deepseek-v4-flash',imageModel:null});
export const QWEN_PRESET=Object.freeze({name:'Qwen 图像编辑 · 百炼业务空间',baseUrl:'',analysisProtocol:'chat-completions',imageProtocol:'qwen-images',defaultModel:'qwen3-vl-plus',imageModel:'qwen-image-3.0-pro'});
export const QWEN_REGIONS=Object.freeze({'cn-beijing':'华北2（北京）','ap-southeast-1':'新加坡','us-east-1':'美国（弗吉尼亚）','eu-central-1':'德国（法兰克福）','ap-northeast-1':'日本（东京）'});
export function qwenWorkspaceUrl(workspace,region='cn-beijing'){
 if(typeof workspace!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workspace)||['workspaceid','workspace-id','trial','token-plan'].includes(workspace)||!Object.hasOwn(QWEN_REGIONS,region))throw Error('请填写百炼控制台中的真实业务空间 ID，并选择同一地域；不要填写 API Key。');
 return 'https://'+workspace+'.'+region+'.maas.aliyuncs.com/compatible-mode/v1';
}
export function qwenWorkspace(value){try{const u=new URL(value),parts=u.hostname.split('.');if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.port||!['/compatible-mode/v1','/compatible-mode/v1/'].includes(u.pathname)||parts.length!==5||parts.slice(2).join('.')!=='maas.aliyuncs.com')return null;return qwenWorkspaceUrl(parts[0],parts[1])===u.href.replace(/\/$/,'')?{id:parts[0],region:parts[1]}:null;}catch{return null;}}
export function isQwenLegacyUrl(value){try{const u=new URL(value);return ['dashscope.aliyuncs.com','dashscope-intl.aliyuncs.com','dashscope-us.aliyuncs.com'].includes(u.hostname);}catch{return false;}}
export const DEEPSEEK_FLASH_MODELS=Object.freeze(['deepseek-v4-flash','deepseek-flash','deepseek-v4-flash-vision-exp']);
export function isDeepSeekOfficialUrl(value){try{const u=new URL(value);return u.origin==='https://api.deepseek.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&['','/','/v1','/v1/'].includes(u.pathname);}catch{return false;}}
export function sameProviderModel(baseUrl,requested,actual){return requested===actual||isDeepSeekOfficialUrl(baseUrl)&&DEEPSEEK_FLASH_MODELS.includes(requested)&&DEEPSEEK_FLASH_MODELS.includes(actual);}
