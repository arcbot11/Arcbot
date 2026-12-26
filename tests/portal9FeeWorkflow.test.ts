import { expect, it, vi } from 'vitest';
import { decodeFunctionData, encodeFunctionResult, encodeEventTopics, encodeAbiParameters, parseAbiParameters, zeroHash, type Address, type Hex } from 'viem';
import { readFeeReport, feeReadAbi, type FeeReportDependencies } from '../lib/fee-report/read';
import { PORTAL9, portal9Abi, portal9Abis, portal9Addresses } from '../lib/launches/portal9';
import { sponsoredCall } from '../lib/fee-report/calls';
import { sponsoredCreatorAmounts } from '../lib/fee-report/receipts';
import { bindingFor, sumFeeLogs, feeTopics, type FeeLog } from '../lib/fee-report/history';
import type { SponsoredFeeTerms } from '../lib/fee-report/jobs';
import type { ArcRpc } from '../lib/arc/rpc';
const address=(n:number)=>`0x${n.toString(16).padStart(40,'0')}` as Address;
const token=address(1),quote=address(2),splitter=address(3),creator=address(4),hook=address(5),locker=address(6);
const head={number:123n,hash:zeroHash,timestamp:1n};
const abi=[...portal9Abi,...portal9Abis.Escrow,...portal9Abis.CreatorRegistry,...portal9Abis.Token,...feeReadAbi];
function fixture(){
  const values:Record<string,unknown>={isPortal9Launch:true,launches:{hook,escrow:splitter,locker,quote,poolId:zeroHash,positionId:1n,tickStart:1,tickBond:2,tokenIsToken0:true},token,quote,portal:PORTAL9,creatorRegistry:portal9Addresses.CreatorRegistry,escrowOf:splitter,
    configOf:{mode:0,wallet:creator,split:[],provider:zeroHash,subject:0n},currentEpoch:0n,legOwed:[creator,10000,17n],alloc:[4000,2000,3000,1000],treasuryBps:3000,claims6909:100n,laneBudget:5n,rawLiability:4n,dividendsPaid:6n,owedTreasury:7n,symbol:'EX'};
  const rpc={chainId:vi.fn(async()=>5042),block:vi.fn(async()=>head),code:vi.fn(async()=>'0x01'),decimals:vi.fn(async()=>6),call:vi.fn(async(c:{data:Hex})=>{
    const {functionName}=decodeFunctionData({abi,data:c.data});
    if(functionName==='quoteAsset')throw Error('Legacy accessor must never be called');
    if(!(functionName! in values))throw Error('Missing fixture '+functionName);
    return encodeFunctionResult({abi,functionName:functionName!,result:values[functionName!]} as never);
  })} as unknown as ArcRpc;
  const verify=vi.fn(async()=>{});
  const deps:FeeReportDependencies={rpc,head:async()=>head,verifyPortal9:verify,discover:vi.fn(async()=>({portal:PORTAL9,splitter,hook,locker,poolId:zeroHash,block:head.number,pool:{protocol:'v4',currency0:token,currency1:quote,fee:10000,tickSpacing:200,hooks:hook}})) as FeeReportDependencies['discover']};
  return {values,rpc,deps,verify};
}
it('reads the active report adapter using Portal 9 identity and claim inventory',async()=>{
  const f=fixture(),r=await readFeeReport({token},f.deps);
  expect(r.status).toBe('partial');expect(r.family).toBe('portal9-escrow');expect(f.verify).toHaveBeenCalledWith(f.rpc,head.number);
  expect(r.creatorOwed?.[0].raw).toBe('17');expect(r.signals).toEqual({unprocessedFees:false,creatorFeesOwed:true});
  expect(r.balances?.[0].raw).toBe('100');expect(r.allocationBps?.creator).toBe(4000);expect(r.warnings.join(' ')).toContain('ERC-6909');
});
it.each(['token','quote','portal','creatorRegistry','escrowOf','legOwed'])('rejects changed %s without reporting a partial authoritative snapshot',async key=>{
  const f=fixture();f.values[key]=key==='legOwed'?[address(99),10000,17n]:address(99);
  const r=await readFeeReport({token},f.deps);expect(r.status).toBe('unavailable');expect(r.creatorOwed).toBeNull();
});
it('distinguishes zero owed from an unsupported creator payout mode',async()=>{
  const f=fixture();f.values.legOwed=[creator,10000,0n];expect((await readFeeReport({token},f.deps)).signals.creatorFeesOwed).toBe(false);
  f.values.configOf={mode:1,wallet:creator,split:[],provider:zeroHash,subject:0n};expect((await readFeeReport({token},f.deps)).status).toBe('unsupported');
});
const terms:SponsoredFeeTerms={jobId:'test',phase:'creator',family:'portal9-escrow',recipients:[],beneficiaries:[creator],beneficiaryShares:[10000],tracker:null,quote,payout:quote};
it('prepares only the exact creator or one-holder claim and never a legacy crank',()=>{
  expect(decodeFunctionData({abi:portal9Abis.Escrow,data:sponsoredCall(splitter,terms).data}).functionName).toBe('claimCreator');
  expect(decodeFunctionData({abi:portal9Abis.Escrow,data:sponsoredCall(splitter,{...terms,phase:'holders',recipients:[creator]}).data}).functionName).toBe('claimDividendsFor');
  expect(()=>sponsoredCall(splitter,{...terms,phase:'crank'})).toThrow();
  expect(()=>sponsoredCall(splitter,{...terms,phase:'holders',recipients:[creator,address(7)]})).toThrow();
});
it('counts actual creator payments to the bound recipient, never inventory or unrelated legs',()=>{
  const event=(payee:Address,amount:bigint)=>({address:splitter,blockHash:null,blockNumber:null,logIndex:null,transactionHash:null,transactionIndex:null,removed:false,topics:encodeEventTopics({abi:portal9Abis.Escrow,eventName:'CreatorClaimed',args:{token,leg:0n,payee}}) as [Hex,...Hex[]],data:encodeAbiParameters(parseAbiParameters('address,uint256,bool,bool'),[address(8),amount,false,false])});
  expect(sponsoredCreatorAmounts(splitter,terms,[event(creator,10n),event(address(7),99n)])).toEqual([{token:quote,raw:'10'}]);
});
it('indexes the trade fee once and excludes the separate opening surcharge',async()=>{
  const f=fixture(),r=await readFeeReport({token},f.deps),binding=bindingFor(r)!;
  const log={address:hook,blockNumber:123n,blockHash:zeroHash,transactionHash:zeroHash,logIndex:0,topics:[feeTopics.portal9,zeroHash],data:encodeAbiParameters(parseAbiParameters('bool,bool,uint256,uint256,uint256,uint256,uint256'),[true,true,10n,7n,5n,0n,2n])} as FeeLog;
  expect(sumFeeLogs(binding,[log],123n,123n)).toEqual({token:0n,quote:10n});
});
