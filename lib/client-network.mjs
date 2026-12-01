import path from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const exec=promisify(execFile);
export function systemProxyUrl(value){
 const text=String(value||'').trim(),pairs=Object.fromEntries(text.split(';').filter(s=>s.includes('=')).map(s=>s.trim().split('=')));
 const selected=text.includes('=')?pairs.https||pairs.http:text;if(!selected)return '';
 try{const u=new URL(/^[a-z][\w+.-]*:\/\//i.test(selected)?selected:'http://'+selected);return ['http:','https:'].includes(u.protocol)&&!u.search&&!u.hash?u.href:'';}catch{return '';}
}
async function readProxy(){
 const registry='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',reg=path.join(process.env.SystemRoot||'C:\\Windows','System32','reg.exe');
 const get=async key=>{try{const {stdout}=await exec(reg,['query',registry,'/v',key],{windowsHide:true,timeout:2000,maxBuffer:16384});return stdout.match(new RegExp(key+'\\s+REG_\\w+\\s+([^\\r\\n]+)','i'))?.[1]?.trim()||'';}catch{return '';}};
 if(Number(await get('ProxyEnable'))!==1)return null;return {server:await get('ProxyServer'),bypass:await get('ProxyOverride')};
}
export async function clientNetworkEnvironment(base,{platform=process.platform,systemProxy=readProxy}={}){
 const env={...base};
 // Explicit process routing has priority. Never rewrite the user's system proxy.
 const explicit=Object.keys(env).some(k=>/^(https?_proxy|all_proxy)$/i.test(k)&&env[k]);
 if(platform==='win32'&&!explicit){const settings=await systemProxy(),proxy=systemProxyUrl(settings?.server);if(proxy){env.HTTP_PROXY=proxy;env.HTTPS_PROXY=proxy;const bypass=String(settings.bypass||'').split(';').filter(s=>s&&s!=='<local>').map(s=>s.trim().replace(/^\*\./,'.'));env.NO_PROXY=[env.NO_PROXY||env.no_proxy||'',...bypass].filter(Boolean).join(',');}}
 const key=Object.keys(env).find(k=>/^no_proxy$/i.test(k));const bypass=env[key]||'';env.NO_PROXY=[bypass,'127.0.0.1','localhost','::1'].filter(Boolean).join(',');if(key&&key!=='NO_PROXY')delete env[key];
 return env;
}
export const OFFICIAL_HTTPS_PROVIDER='houtu_official_https';
export function officialClientConfiguration(){return [
 'cli_auth_credentials_store = "file"',
 'model_provider = "'+OFFICIAL_HTTPS_PROVIDER+'"',
 'web_search = "disabled"',
 '[model_providers.'+OFFICIAL_HTTPS_PROVIDER+']',
 'name = "OpenAI"',
 'requires_openai_auth = true',
 'wire_api = "responses"',
 'supports_websockets = false',
 '[features]',
 'image_generation = true','shell_tool = false','multi_agent = false','plugins = false','apps = false','computer_use = false','browser_use = false',''
].join('\n');}
export function verifyOfficialHttpsConfiguration(config){
 const p=config?.model_providers?.[OFFICIAL_HTTPS_PROVIDER];
 if(config?.model_provider!==OFFICIAL_HTTPS_PROVIDER||p?.name!=='OpenAI'||p?.requires_openai_auth!==true||p?.supports_websockets!==false||p?.wire_api!=='responses'||p?.base_url||p?.env_key||p?.experimental_bearer_token||p?.auth||p?.gateway_oauth)throw Error('官方 HTTPS 传输配置未生效，已停止请求；请修复客户端配置。');
 return true;
}
