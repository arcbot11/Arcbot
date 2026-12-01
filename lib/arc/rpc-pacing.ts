import {ConvexHttpClient} from 'convex/browser';
import {makeFunctionReference} from 'convex/server';
import { publicArcRpcProvider, quickNodeEndpoint, ARC_PUBLIC_RPC_SPACING_MS, type ArcPublicRpcProvider } from './rpc-providers';
// Local sequencing plus shared Convex admission for all deployed instances.
const queues = new Map<string, { next: number; tail: Promise<void> }>();
export const ARC_RPC_REQUEST_SPACING_MS = ARC_PUBLIC_RPC_SPACING_MS;
export async function paceArcRpc(url: string) {
  if (quickNodeEndpoint(url)) throw Error('QuickNode has been removed from the Arc RPC pool');
  const provider = publicArcRpcProvider(url);
  const drpc=/(^|\.)drpc\.(org|live)$/.test(new URL(url).hostname);
  if (!provider && !drpc) return;
  const key = provider ?? url;
  let queue = queues.get(key);
  if (!queue) { queue = { next: 0, tail: Promise.resolve() }; queues.set(key, queue); }
  const state = queue;
  const turn = state.tail.then(async () => {
    const delay = state.next - Date.now();
    if (delay > 0) await new Promise<void>(resolve => setTimeout(resolve, delay));
    // Measure actual dispatch time so an event-loop stall cannot release a burst.
    state.next = Date.now() + (provider ? ARC_RPC_REQUEST_SPACING_MS : 50);
  });
  state.tail = turn.catch(()=>undefined);
  await turn;
  if (provider) await sharedAdmission(provider);
}
type Admission = { tail: Promise<void>; permits: {at:number;expiresAt:number}[]; lastDispatchAt:number };
const admissions = new Map<ArcPublicRpcProvider, Admission>();
async function sharedAdmission(provider: ArcPublicRpcProvider) {
  let state = admissions.get(provider);
  if (!state) { state = { tail: Promise.resolve(), permits: [], lastDispatchAt: 0 }; admissions.set(provider, state); }
  const admission = state;
  const task = admission.tail.then(() => acquirePermit(provider, admission));
  admission.tail = task.catch(() => undefined);
  return task;
}
async function acquirePermit(provider: ArcPublicRpcProvider, admission: Admission){
  const url=process.env.NEXT_PUBLIC_CONVEX_URL,secret=process.env.OTC_SERVICE_SECRET;
  if(!url||!secret){
    if(process.env.VERCEL)throw Error('Arc RPC capacity configuration is missing.');
    return;
  }
  const client=new ConvexHttpClient(url);
  for(let attempt=0;attempt<=6;attempt++){
    while(admission.permits.length){
      const permit=admission.permits.shift()!;
      if(Date.now()>permit.expiresAt)continue;
      const dispatchAt=Math.max(permit.at,admission.lastDispatchAt+ARC_RPC_REQUEST_SPACING_MS);
      if(dispatchAt>Date.now())await new Promise(resolve=>setTimeout(resolve,dispatchAt-Date.now()));
      if(Date.now()<=permit.expiresAt){admission.lastDispatchAt=Date.now();return;}
    }
    // Consume the final successful batch before exhausting the acquisition limit.
    if(attempt===6)break;
    const requestedAt=Date.now();
    let timer:ReturnType<typeof setTimeout>|undefined;
    let batch:{slots:{at:number;expiresAt:number}[];retryAfterMs:number;serverNow:number};
    try{batch=await Promise.race([
      client.mutation(makeFunctionReference<'mutation'>('rpcCapacity:reservePublicBatch'),{secret,provider}),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Capacity timeout')),4000);}),
    ]);}
    catch{
      // A lost admission response consumes no permission locally. Any slots it
      // reserved expire unused, so retrying admission cannot duplicate an RPC.
      if(attempt<2){await new Promise(resolve=>setTimeout(resolve,150));continue;}
      throw Error('Arc RPC capacity service unavailable.');
    }
    finally{clearTimeout(timer);}
    if(batch.retryAfterMs){await new Promise(resolve=>setTimeout(resolve,batch.retryAfterMs));continue;}
    const receivedAt=Date.now(),roundTrip=receivedAt-requestedAt;
    // Conservative clock bounds: never dispatch early or after a lease expires.
    admission.permits=batch.slots.map(slot=>({at:receivedAt+slot.at-batch.serverNow,
      expiresAt:receivedAt+slot.expiresAt-batch.serverNow-roundTrip}));
  }
  throw Error('Arc RPC capacity is busy. Retry shortly.');
}
export function retryAfterMs(value: string | null) {
  const seconds = value === null ? NaN : Number(value);
  const duration = Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - Date.now() : 1000;
  return Math.max(1000, Math.min(5000, Number.isFinite(duration) ? duration : 1000));
}
export function clearArcRpcPacing() { queues.clear(); admissions.clear(); }
