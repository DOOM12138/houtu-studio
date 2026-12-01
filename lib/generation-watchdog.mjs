export const GENERATION_IDLE_MS=12*60*1000;
export const GENERATION_MAX_MS=30*60*1000;
// Progress extends this one request's wait, never creates or retries a request.
export function generationWatchdog(job,onExpire,{now=Date.now,schedule=setTimeout,cancel=clearTimeout}={}){
 const started=now();let stopped=false;
 function arm(){cancel(job.deadline);if(stopped)return;const remaining=Math.max(0,GENERATION_MAX_MS-(now()-started));job.deadline=schedule(()=>{stopped=true;onExpire(remaining<=GENERATION_IDLE_MS?'maximum':'idle');},Math.min(GENERATION_IDLE_MS,remaining));job.deadline.unref?.();}
 arm();return {touch(){if(!stopped)arm();},stop(){stopped=true;cancel(job.deadline);}};
}
export function generationProgress(method,params){return ['item/started','item/completed'].includes(method)&&!!params.item;}
export function generationNetworkWarning(method,params){return method==='error'&&/10054|stream disconnected|connection reset|connection closed|network|timed?\s*out/i.test(params.error?.message||'');}
