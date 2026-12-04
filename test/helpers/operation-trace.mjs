// Bounded test-only timings; no inputs, credentials or file names are recorded.
export function operationTrace(){
 const active=new Map(),recent=[];let serial=0;
 return {
  wrap(target,methods,label){for(const name of methods){const original=target[name];if(typeof original!=='function')continue;target[name]=async function(...args){const id=++serial,started=performance.now(),operation=label+'.'+name;active.set(id,{operation,started});try{return await original.apply(this,args);}finally{active.delete(id);recent.push({operation,elapsedMs:Math.round(performance.now()-started)});if(recent.length>12)recent.shift();}};}},
  snapshot(){const now=performance.now();return {active:[...active.values()].map(v=>({operation:v.operation,elapsedMs:Math.round(now-v.started)})),recent:recent.slice()};}
 };
}
