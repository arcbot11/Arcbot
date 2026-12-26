import { portal8ReadAbi, read8 } from './portal8';
import {read9,portal9Abis} from './portal9';
import {launchRegistryRows} from "./registry-pages";
import { createHash } from "node:crypto";
import { decodeFunctionResult, encodeFunctionData, getAddress, type Address } from "viem";
import { arcConfigFromEnv } from "../arc/config";
import { checkArcRpc, createArcRpc } from "../arc/rpc";
import { prepareCall, advanceTransaction } from "../otc/runtime";
import { repository } from "../otc/repository";
import type { Transaction } from "../otc/model";
import { FeeClaimError, feeAbi, verifyCreatorToken } from "./fees";
import { PORTAL7 } from "./contracts";
import { launchReadCache } from './read-cache';

export async function creatorTokens(wallet:Address,diagnostics?:{incomplete?:boolean}) {
  const discoveries=await Promise.allSettled([
    fetch("https://argus.world/api/tokens",{cache:"no-store",signal:AbortSignal.timeout(15000)}).then(async r=>{if(!r.ok)throw Error("Creator discovery unavailable.");const rows:unknown=await r.json();if(!Array.isArray(rows))throw Error("Creator discovery unavailable.");return rows;}),
    launchRegistryRows("directory"),
  ]);
  const rows:unknown[]=discoveries.flatMap(r=>r.status==="fulfilled"&&Array.isArray(r.value)?r.value:[]);
  if(diagnostics)diagnostics.incomplete=discoveries.some(r=>r.status==="rejected");
  if(discoveries[0].status==="rejected"&&!(rows as unknown[]).length)throw Error("Creator discovery unavailable. Retry shortly.");
  const candidates=rows.filter((r):r is {address:string;symbol:string;creator:string}=>!!r&&typeof r==="object"&&"creator" in r&&"address" in r&&"symbol" in r&&typeof r.creator==="string"&&typeof r.address==="string"&&/^0x[\da-f]{40}$/i.test(r.address));
  if(!candidates.length)return [];
  const config=arcConfigFromEnv(),rpc=launchReadCache(createArcRpc(config)),head=await checkArcRpc(rpc,config);
  let failures=0;
  const result:Array<{token:string;symbol:string}>=[];
  const queue=[...new Map(candidates.map(c=>[c.address.toLowerCase(),c])).values()].sort((a,b)=>Number(b.creator.toLowerCase()===wallet.toLowerCase())-Number(a.creator.toLowerCase()===wallet.toLowerCase()));
  let cursor=0;const deadline=Date.now()+12000;
  await Promise.all(Array.from({length:4},async()=>{while(cursor<queue.length&&Date.now()<deadline){
    const candidate=queue[cursor++];
    try{const verified=await verifyCreatorToken(wallet,getAddress(candidate.address),rpc,head.number);result.push({token:verified.token,symbol:typeof candidate.symbol==="string"?candidate.symbol.slice(0,32):"Token"});}
    catch(error){if(!(error instanceof FeeClaimError))failures++;}
  }}));
  if(diagnostics)diagnostics.incomplete=cursor<queue.length||failures>0||discoveries.some(r=>r.status==="rejected");
  if(failures&&!result.length)throw Error("Creator tokens could not be verified. Retry shortly.");
  return result;
}
export async function prepareCreatorClaim(wallet:Address,token:Address) {
  const config=arcConfigFromEnv(),rpc=createArcRpc(config),head=await checkArcRpc(rpc,config);
  const launch=await verifyCreatorToken(wallet,token,rpc,head.number);
  if(launch.portal9){
    const epoch=await read9<bigint>(rpc,head.number,launch.splitter,portal9Abis.Escrow,'currentEpoch');
    const [payee,,owed]=await read9<readonly[Address,number,bigint]>(rpc,head.number,launch.splitter,portal9Abis.Escrow,'legOwed',[epoch,0n]);
    if(payee.toLowerCase()!==wallet.toLowerCase()||owed===0n)throw new FeeClaimError('No credited fees to claim for this token.');
    const p=await prepareCall(5042,{from:wallet,to:launch.splitter,value:0n,data:encodeFunctionData({abi:portal9Abis.Escrow,functionName:'claimCreator',args:[]})});
    return {...p,leg:'claim' as const,creatorClaim:{token,splitter:launch.splitter,portal9:launch.portal9}};
  }
  if(launch.portal8){
    if(await read8<bigint>(rpc,head.number,launch.splitter,portal8ReadAbi,'owedCreator')===0n)throw new FeeClaimError('No credited fees to claim for this token.');
    const p=await prepareCall(5042,{from:wallet,to:launch.splitter,value:0n,data:encodeFunctionData({abi:portal8ReadAbi,functionName:'claimCreator'})});
    return {...p,leg:'claim' as const,creatorClaim:{token,splitter:launch.splitter,portal8:launch.portal8}};
  }
  const names=launch.portal.toLowerCase()===PORTAL7.toLowerCase()?["claimableQuote6","claimableToken18","claimableUsdc6"] as const:["claimableQuote6","claimableToken18"] as const;
  const credits=await Promise.all(names.map(async functionName=>decodeFunctionResult({abi:feeAbi,functionName,data:await rpc.call({from:wallet,to:launch.splitter,value:0n,data:encodeFunctionData({abi:feeAbi,functionName,args:[wallet]})},head.number)})));
  if(credits.every(value=>value===0n))throw new FeeClaimError("No credited fees to claim for this token.");
  const prepared=await prepareCall(5042,{from:wallet,to:launch.splitter,value:0n,data:encodeFunctionData({abi:feeAbi,functionName:"claim",args:[wallet]})});
  return {...prepared,leg:"claim" as const,creatorClaim:{token,splitter:launch.splitter}};
}
/** Persist before signing; retries and the normal worker recover the same transaction. */
export const creatorClaimId=(owner:string,wallet:string,requestId:string)=>'claim:'+createHash('sha256').update(JSON.stringify([owner,wallet.toLowerCase(),requestId])).digest('hex');
export async function runCreatorClaim(owner:string,wallet:Address,requestId:string,token?:Address,sourceRequestId?:string,allowStart=true) {
  const repo=repository(),id=creatorClaimId(owner,wallet,requestId);
  let tx=await repo.read<Transaction|null>({id});
  if(tx&&(tx.id!==id||tx.leg!=="claim"||tx.owner!==owner||tx.wallet.toLowerCase()!==wallet.toLowerCase()||token&&tx.creatorClaim?.token.toLowerCase()!==token.toLowerCase()))throw new FeeClaimError("Claim request changed. Start a new request.");
  if(!tx){
    if(!allowStart)throw new FeeClaimError("Claim authorization expired. Submit a new request.");
    if(!token){const diagnostics:{incomplete?:boolean}={};const tokens=await creatorTokens(wallet,diagnostics);if(diagnostics.incomplete)throw new FeeClaimError("Discovery is incomplete. Specify a token ticker or contract to claim its fees.");if(tokens.length!==1)throw new FeeClaimError(tokens.length?"Specify a token ticker or contract to claim its fees.":"No supported creator tokens found for this wallet.");token=getAddress(tokens[0].token);}
    const p=await prepareCreatorClaim(wallet,token);
    tx=await repo.command<Transaction>("prepare",{id,owner,wallet,chainId:5042,leg:"claim",creatorClaim:p.creatorClaim,unsigned:p.unsigned,reserveWei:p.reserveWei,balanceWei:p.snapshot.balanceWei,block:p.snapshot.block,...(sourceRequestId?{sourceRequestId}:{})});
  }
  if(!["completed","reverted","cancelled"].includes(tx.status)){try{tx=await advanceTransaction(id);}catch{tx=await repo.read<Transaction>({id});}}
  return {id:tx.id,status:tx.status,hash:tx.hash,pending:!["completed","reverted","cancelled"].includes(tx.status),ok:tx.status==="completed",message:tx.status==="completed"?(tx.creatorClaim?.portal8?"Creator fees paid to the registered beneficiaries.":"Fees claimed."):tx.status==="reverted"?"Fee claim reverted. No fees received.":tx.status==="cancelled"?(tx.failureReason==="claim_entitlement_changed"?"Fee claim entitlement changed. Cancelled before signing; submit a new claim.":"Fee claim cancelled before submission."):"Claim processing."};
}
