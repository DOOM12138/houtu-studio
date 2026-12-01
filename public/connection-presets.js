// Public defaults contain no credentials. Model aliases are scoped to the official API.
export const DEEPSEEK_PRESET=Object.freeze({name:'DeepSeek V4 Flash',baseUrl:'https://api.deepseek.com',analysisProtocol:'chat-completions',imageProtocol:'none',defaultModel:'deepseek-v4-flash',imageModel:null});
export const QWEN_PRESET=Object.freeze({name:'Qwen 图像编辑 · 百炼北京',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',analysisProtocol:'chat-completions',imageProtocol:'qwen-images',defaultModel:'qwen3-vl-plus',imageModel:'qwen-image-3.0-pro'});
export const DEEPSEEK_FLASH_MODELS=Object.freeze(['deepseek-v4-flash','deepseek-flash','deepseek-v4-flash-vision-exp']);
export function isDeepSeekOfficialUrl(value){try{const u=new URL(value);return u.origin==='https://api.deepseek.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&['','/','/v1','/v1/'].includes(u.pathname);}catch{return false;}}
export function sameProviderModel(baseUrl,requested,actual){return requested===actual||isDeepSeekOfficialUrl(baseUrl)&&DEEPSEEK_FLASH_MODELS.includes(requested)&&DEEPSEEK_FLASH_MODELS.includes(actual);}
