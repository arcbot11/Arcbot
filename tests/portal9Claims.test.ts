import {expect,it,vi} from 'vitest';
import {decodeFunctionData,encodeFunctionData,encodeFunctionResult,encodeEventTopics,encodeAbiParameters,parseAbiParameters,zeroHash,type Hex,type Address} from 'viem';
import {PORTAL9,portal9Abi,portal9Abis} from '../lib/launches/portal9';
import {verifyPortal9Claim,assertPortal9Claim,portal9ClaimAmounts} from '../lib/launches/portal9-claims';
import type {ArcRpc} from '../lib/arc/rpc';
vi.mock('../lib/launches/portal9',async original=>({...await original<typeof import('../lib/launches/portal9')>(),verifyPortal9:vi.fn(async()=>{})}));
const wallet='0x1111111111111111111111111111111111111111' as Address,token='0x2222222222222222222222222222222222222222' as Address,escrow='0x3333333333333333333333333333333333333333' as Address,quote='0x3600000000000000000000000000000000000000' as Address;
function fixture(){
 const state={member:true,mode:0,wallet,actual:token,portal:PORTAL9,split:[] as {wallet:Address;bps:number}[]};
 const abi=[...portal9Abi,...portal9Abis.Escrow,...portal9Abis.CreatorRegistry];
 const rpc={call:vi.fn(async(c:{data:Hex})=>{
  const {functionName}=decodeFunctionData({abi,data:c.data});
  const results:Record<string,unknown>={isPortal9Launch:state.member,launches:{hook:token,escrow,locker:wallet,quote,poolId:zeroHash,positionId:1n,tickStart:1,tickBond:2,tokenIsToken0:true},configOf:{mode:state.mode,wallet:state.wallet,split:state.split,provider:zeroHash,subject:0n},token:state.actual,quote,portal:state.portal};
  return encodeFunctionResult({abi,functionName:functionName!,result:results[functionName!]} as never);
 })} as unknown as ArcRpc;
 return {state,rpc};
}
it('verifies canonical Portal 9 membership, escrow and single creator wallet',async()=>{
 const f=fixture();expect(await verifyPortal9Claim(wallet,token,f.rpc,1n)).toMatchObject({token,splitter:escrow,quote,portal9:{portal:PORTAL9,quote,payout:wallet}});
 f.state.member=false;expect(await verifyPortal9Claim(wallet,token,f.rpc,1n)).toBeNull();
});
it.each(['mode','recipient','split','token','portal'])('rejects changed %s before preparing a creator claim',async change=>{
 const f=fixture();if(change==='mode')f.state.mode=1;if(change==='recipient')f.state.wallet=token;if(change==='split')f.state.split=[{wallet:token,bps:10000}];if(change==='token')f.state.actual=wallet;if(change==='portal')f.state.portal=wallet;
 await expect(verifyPortal9Claim(wallet,token,f.rpc,1n)).rejects.toThrow();
});
it('allows only the exact zero-value claimCreator call',()=>{
 const data=encodeFunctionData({abi:portal9Abis.Escrow,functionName:'claimCreator',args:[]});
 expect(()=>assertPortal9Claim(escrow,{to:escrow,data})).not.toThrow();
 for(const call of [{to:token,data},{to:escrow,data,value:1n},{to:escrow,data:(data+'00') as Hex}])expect(()=>assertPortal9Claim(escrow,call)).toThrow();
});
it('reports only the wallet’s actual leg-zero claim payments',()=>{
 const event=(payee:Address,amount:bigint)=>({address:escrow,blockHash:null,blockNumber:null,logIndex:null,transactionHash:null,transactionIndex:null,removed:false,topics:encodeEventTopics({abi:portal9Abis.Escrow,eventName:'CreatorClaimed',args:{token,leg:0n,payee}}) as [Hex,...Hex[]],data:encodeAbiParameters(parseAbiParameters('address,uint256,bool,bool'),[wallet,amount,true,true])});
 const terms={portal:PORTAL9,quote,payout:wallet};
 expect(portal9ClaimAmounts(wallet,escrow,terms,[event(wallet,30n),event(token,70n)])).toEqual([{token:quote,raw:'30'}]);
 expect(portal9ClaimAmounts(wallet,escrow,terms,[])).toEqual([]);
});
