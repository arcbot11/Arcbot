'use client';
import { useEffect, useRef, useState } from 'react';
import { formatUnits } from 'viem';
import { useOtcSession, webPost } from './OtcClient';
import { readTransactionStatus, waitForTransaction } from '@/lib/arc/transaction-progress';
type Lock={id:string;token:string;amount:string;released:string;releasable:string;firstUnlock:number;interval:number;count:number};
export function DeveloperLocks({wallet,onComplete}:{wallet:string;onComplete:()=>void}){
  const session=useOtcSession(),[locks,setLocks]=useState<Lock[]>([]),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[next,setNext]=useState<number|null>(null);
  const attempt=useRef<{requestId:string;lockId:string}|null>(null),active=useRef(true),key=`vesting-release:${wallet.toLowerCase()}`;
  async function load(offset=0){
    try{const response=await fetch(`/api/wallet/locks?offset=${offset}`,{cache:'no-store',signal:AbortSignal.timeout(30000)});const data=await response.json();if(!response.ok)throw Error(data.message??data.error??'Locks could not be loaded.');
      if(active.current&&data.wallet?.toLowerCase()===wallet.toLowerCase()){setLocks(old=>offset?[...new Map([...old,...data.locks].map(l=>[l.id,l])).values()]:data.locks);setNext(data.nextOffset);setLoaded(true);}
    }catch{if(active.current)setMessage('Locks could not be loaded. Try refreshing their status.');}
  }
  useEffect(()=>{active.current=true;try{const saved=JSON.parse(sessionStorage.getItem(key)??'null');if(saved&&/^[\da-f-]{36}$/i.test(saved.requestId)&&/^\d+$/.test(saved.lockId)){attempt.current=saved;setMessage('A release request is saved. Retry it to check its status.');}}catch{/* Invalid local state grants no authority. */}return()=>{active.current=false;};},[key]);
  async function release(lockId:string){
    if(busy)return;attempt.current??={requestId:crypto.randomUUID(),lockId};
    try{sessionStorage.setItem(key,JSON.stringify(attempt.current));}catch{/* Retain the same ID in memory. */}
    setBusy(true);setMessage('Preparing release…');
    try{const result=await webPost('/api/wallet/locks',attempt.current,session,AbortSignal.timeout(125000));
      if(['reverted','cancelled'].includes(result.status)){attempt.current=null;sessionStorage.removeItem(key);setMessage(result.message);await load();return;}
      await waitForTransaction({...result,leg:'claim'},'vesting release',{read:readTransactionStatus,wait:()=>new Promise(resolve=>setTimeout(resolve,3000)),active:()=>active.current,progress:setMessage});
      if(active.current){attempt.current=null;sessionStorage.removeItem(key);setMessage('Unlocked tokens released to your wallet.');onComplete();await load();}
    }catch(error){if(active.current)setMessage(error instanceof Error?error.message:'Release could not be confirmed. Retry the saved request.');}
    finally{if(active.current)setBusy(false);}
  }
  return <section className="otc-history" id="developer-locks"><h2>Developer locks</h2><p>View your vesting schedule and release tokens as they unlock. Tokens always return to your wallet; releasing uses Arc USDC for gas.</p>
    <button type="button" disabled={busy} onClick={()=>void load()}>{loaded?'Refresh locks':'View my locks'}</button>
    {attempt.current&&<button type="button" disabled={busy} onClick={()=>void release(attempt.current!.lockId)}>Retry saved release</button>}
    {loaded&&!locks.length&&<p>No developer locks found for this wallet.</p>}
    {locks.map(lock=><article key={lock.id} className="otc-listing-row"><div><strong>Lock #{lock.id}</strong><p><a href={`https://argus.world/token/${lock.token}`} target="_blank" rel="noreferrer">View token</a></p><p>Available: {formatUnits(BigInt(lock.releasable),18)} tokens · Released: {formatUnits(BigInt(lock.released),18)} tokens</p><p>First release {new Date(lock.firstUnlock*1000).toISOString().slice(0,10)} UTC{lock.count>1?` · ${lock.count} releases every ${lock.interval/86400} days`:''}</p></div><button type="button" disabled={busy||Boolean(attempt.current)||BigInt(lock.releasable)===0n} onClick={()=>void release(lock.id)}>Release unlocked tokens</button></article>)}
    {next!==null&&<button type="button" disabled={busy} onClick={()=>void load(next)}>Load more locks</button>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
