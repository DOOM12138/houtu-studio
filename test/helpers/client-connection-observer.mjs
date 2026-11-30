import assert from 'node:assert/strict';
const groups=[
 ['deskPrepare',/^\/api\/studio\/ai-runs$/],['deskAdvance',/^\/api\/studio\/ai-runs\/[^/]+\/next$/],
 ['agentPrepare',/^\/api\/studio\/projects\/[^/]+\/agents$/],['agentAction',/^\/api\/retouch-agents\/[^/]+\/(?:continue|step|branch)$/],
 ['plan',/^\/api\/studio\/projects\/[^/]+\/plans$/],['planRetry',/^\/api\/studio\/plans\/[^/]+\/retry$/],['studioRun',/^\/api\/studio\/projects\/[^/]+\/run$/],
 ['creativePrepare',/^\/api\/creative$/],['creativeRun',/^\/api\/creative\/[^/]+\/run$/],['colour',/^\/api\/color\/critique$/],
];
export function observeConnectionRequests(page){
 const seen=new WeakSet(),calls=[];
 const observe=p=>{if(seen.has(p))return;seen.add(p);p.on('request',request=>{if(request.method()!=='POST')return;const route=new URL(request.url()).pathname,group=groups.find(([,pattern])=>pattern.test(route))?.[0];if(!group)return;const body=request.postDataJSON();if(group==='deskAdvance'&&(body.step==='deliver'||body.decision==='skip'))return;calls.push({group,route,body});});};
 observe(page);return {observe,calls,assert(expected,required=[]){assert.ok(expected?.id,'fixture must supply a confirmed connection');const wanted={id:expected.id,bindingId:expected.bindingId,kind:expected.kind};for(const group of required)assert.ok(calls.some(c=>c.group===group),'No observed '+group+' request');for(const call of calls){assert.deepEqual(call.body.connection,wanted,call.group+' request source');assert.deepEqual(Object.keys(call.body.connection).sort(),['bindingId','id','kind'],call.group+' contains only safe source fields');}return calls.length;}};
}
