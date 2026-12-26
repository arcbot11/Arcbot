import {expect,it,vi} from 'vitest';
import {encodeFunctionResult,decodeFunctionData,encodeEventTopics,encodeAbiParameters,parseAbiParameters,erc20Abi,type Address,type Hex} from 'viem';
import {VESTING_VAULT,assertVestingBeneficiary,assertVestingCall,vestingReleaseCall,readVestingRelease,verifyVestingVault,vestingReleaseAmounts,verifyMinedVestingRelease,type VestingRecord} from '../lib/launches/vesting';
import {portal9Abis,portal9Abi} from '../lib/launches/portal9';
import type {ArcRpc} from '../lib/arc/rpc';
const wallet='0x1111111111111111111111111111111111111111',token='0x2222222222222222222222222222222222222222';
const record:VestingRecord={token,beneficiary:wallet,firstUnlock:1n,interval:86400,count:6,lockedAt:0n,amount:100n,released:20n};
const terms={lockId:'18',beneficiary:wallet,releasedBefore:'20'};
it('allows only the beneficiary and a valid unreleased balance',()=>{
 expect(()=>assertVestingBeneficiary(wallet,record)).not.toThrow();
 const bad:VestingRecord[]=[{...record,beneficiary:token},{...record,released:101n},{...record,amount:0n}];
 for(const r of bad)expect(()=>assertVestingBeneficiary(wallet,r)).toThrow();
});
it('allows only the pinned vault, zero value and exact lock ID',()=>{
 const call=vestingReleaseCall(terms);expect(()=>assertVestingCall(wallet,VESTING_VAULT,terms,call)).not.toThrow();
 for(const c of [{...call,to:token},{...call,value:1n},{...call,data:(call.data+'00') as Hex},vestingReleaseCall({...terms,lockId:'19'})])expect(()=>assertVestingCall(wallet,VESTING_VAULT,terms,c)).toThrow();
 expect(()=>assertVestingCall(token,VESTING_VAULT,terms,call)).toThrow();
});
it('rejects an unknown vault code hash before reading or preparing a release',async()=>{
 const rpc={code:vi.fn(async()=>'0x01')} as unknown as ArcRpc;
 await expect(verifyVestingVault(rpc,1n)).rejects.toThrow('could not be verified');
});
it('requires verified Portal 9 membership and an amount vested now',async()=>{
 const state={record,available:5n,member:true},abi=[...portal9Abis.VestingVault,...portal9Abi];
 const rpc={call:vi.fn(async(c:{data:Hex})=>{const {functionName}=decodeFunctionData({abi,data:c.data});return encodeFunctionResult({abi,functionName:functionName!,result:functionName==='getLock'?state.record:functionName==='isPortal9Launch'?state.member:state.available} as never);})} as unknown as ArcRpc;
 const verify=vi.fn(async()=>{});
 expect((await readVestingRelease(wallet,'18',rpc,1n,verify)).terms).toEqual(terms);expect(verify).toHaveBeenCalledOnce();
 state.available=0n;await expect(readVestingRelease(wallet,'18',rpc,1n,verify)).rejects.toThrow('available');
 state.available=5n;state.member=false;await expect(readVestingRelease(wallet,'18',rpc,1n,verify)).rejects.toThrow('supported');
 state.member=true;state.record={...record,beneficiary:token};await expect(readVestingRelease(wallet,'18',rpc,1n,verify)).rejects.toThrow('belong');
});
function event(beneficiary:Address=wallet,id=18n,releasedTotal=25n,address:Address=VESTING_VAULT){return {address,blockHash:null,blockNumber:null,logIndex:null,transactionHash:null,transactionIndex:null,removed:false,topics:encodeEventTopics({abi:portal9Abis.VestingVault,eventName:'Released',args:{id,token,beneficiary}}) as [Hex,...Hex[]],data:encodeAbiParameters(parseAbiParameters('uint256,uint256'),[5n,releasedTotal])};}
it('verifies exact receipt-backed release amounts and cumulative accounting',()=>{
 expect(vestingReleaseAmounts(wallet,token,terms,[event()])).toEqual([{token,raw:'5'}]);
 for(const logs of [[],[event(token)],[event(wallet,19n)],[event(wallet,18n,24n)],[event(wallet,18n,25n,token)],[event(),event()]])expect(()=>vestingReleaseAmounts(wallet,token,terms,logs)).toThrow();
});
function transfer(value=5n,to:Address=wallet,address:Address=token){return {...event(),address,topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:VESTING_VAULT,to}}) as [Hex,...Hex[]],data:encodeAbiParameters(parseAbiParameters('uint256'),[value])};}
it('settles a delayed release after another caller released an earlier installment, using actual receipt-time payment',async()=>{
  const state={...record,released:30n};
  const rpc={call:vi.fn(async()=>encodeFunctionResult({abi:portal9Abis.VestingVault,functionName:'getLock',result:state}))} as unknown as ArcRpc;
  const verify=vi.fn(async()=>{}),logs=[event(wallet,18n,30n),transfer()];
  expect(await verifyMinedVestingRelease(wallet,token,terms,rpc,50n,logs,verify)).toEqual([{token,raw:'5'}]);
  expect(verify).toHaveBeenCalledWith(rpc,50n);expect(rpc.call).toHaveBeenCalledWith(expect.anything(),50n);
  // A subsequent release in the same block may make the block-end total larger.
  state.released=35n;expect(await verifyMinedVestingRelease(wallet,token,terms,rpc,50n,logs,verify)).toEqual([{token,raw:'5'}]);
});
it('does not relax vault state, beneficiary, total supply or actual payment checks during recovery',async()=>{
  const state={...record,released:30n};
  const rpc={call:vi.fn(async()=>encodeFunctionResult({abi:portal9Abis.VestingVault,functionName:'getLock',result:state}))} as unknown as ArcRpc;
  const verify=async()=>{};
  for(const logs of [[event(wallet,18n,30n)],[event(wallet,18n,30n),transfer(4n)],[event(wallet,18n,30n),transfer(5n,token)],[event(wallet,18n,30n),transfer(5n,wallet,VESTING_VAULT)]])await expect(verifyMinedVestingRelease(wallet,token,terms,rpc,50n,logs,verify)).rejects.toThrow('payment');
  const logs=[event(wallet,18n,30n),transfer()];state.released=29n;await expect(verifyMinedVestingRelease(wallet,token,terms,rpc,50n,logs,verify)).rejects.toThrow('state');
  state.released=101n;await expect(verifyMinedVestingRelease(wallet,token,terms,rpc,50n,logs,verify)).rejects.toThrow('belong');
  state.released=30n;state.beneficiary=token;await expect(verifyMinedVestingRelease(wallet,token,terms,rpc,50n,logs,verify)).rejects.toThrow('belong');
  state.beneficiary=wallet;state.token=wallet;await expect(verifyMinedVestingRelease(wallet,token,terms,rpc,50n,logs,verify)).rejects.toThrow('state');
});
