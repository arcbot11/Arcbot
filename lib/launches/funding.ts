import {decodeFunctionResult,encodeAbiParameters,encodeFunctionData,formatUnits,keccak256,parseAbi,toHex,type Address,type Hex} from 'viem';
import type {ArcSimulationBlock,ArcStateOverride} from '../arc/simulation';
import {ARC_USDC} from '../arc/config';
import type {LaunchReadRpc} from './prepare';
import {LaunchError} from './policy';

export type LaunchFunding={
 gasWei:string;requiredNativeWei:string;availableNativeWei:string;reservedNativeWei:string;
 pairSymbol:string;pairDecimals:number;requiredPairRaw:string;availablePairRaw:string;
 simulation:'sequential';
};
const tokenAbi=parseAbi(['function balanceOf(address) view returns(uint256)']);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const usdc=(amount:bigint)=>formatUnits((amount+999999999999n)/1000000000000n,6);
const availableUsdc=(amount:bigint)=>formatUnits(amount/1000000000000n,6);
export function launchFundingMessage(f:LaunchFunding){
 const need=BigInt(f.requiredNativeWei),rawAvailable=BigInt(f.availableNativeWei),available=rawAvailable>0n?rawAvailable:0n,reserved=BigInt(f.reservedNativeWei),shortfall=need>rawAvailable?need-rawAvailable:0n;
 const pairNeed=BigInt(f.requiredPairRaw),pairAvailable=BigInt(f.availablePairRaw);
 if(f.pairSymbol==='USDC')return `Launch requires ${usdc(need+reserved)} USDC total in this wallet${reserved?` (${usdc(reserved)} already reserved)`:''}, including the seed, any buy, fees and gas buffer. Available: ${availableUsdc(available)} USDC. Add ${usdc(shortfall)} USDC.`;
 const pair=(n:bigint)=>`${formatUnits(n,f.pairDecimals)} ${f.pairSymbol}`;
 return `Launch requires ${usdc(need+reserved)} USDC total for fees/gas${reserved?` (${usdc(reserved)} reserved)`:''} and ${pair(pairNeed)} for the seed/buy. Available: ${availableUsdc(available)} USDC and ${pair(pairAvailable)}. Add ${usdc(shortfall)} USDC and ${pair(pairNeed>pairAvailable?pairNeed-pairAvailable:0n)}.`;
}
export function assertLaunchFunding(f:LaunchFunding){
 if(BigInt(f.availableNativeWei)<BigInt(f.requiredNativeWei)||f.pairSymbol!=='USDC'&&BigInt(f.availablePairRaw)<BigInt(f.requiredPairRaw))throw new LaunchError('LAUNCH_FUNDS',launchFundingMessage(f));
}

/** Prove the mapping with a read-only balanceOf before overriding only that balance.
 * No contract code, allowances, authorization checks or real balances are changed. */
export async function virtualPairBalance(rpc:LaunchReadRpc,parent:bigint,parentHash:Hex,token:Address,owner:Address,needed:bigint):Promise<ArcStateOverride>{
 if(same(token,ARC_USDC))throw Error('Native USDC uses the account balance.');
 if(!rpc.simulate||needed<0n||needed>=2n**256n)throw new LaunchError('SIMULATION_UNAVAILABLE','The launch funding check is unavailable. Try again shortly.');
 const ns=(BigInt(keccak256(encodeAbiParameters([{type:'uint256'}],[BigInt(keccak256(toHex('openzeppelin.storage.ERC20')))-1n])))&~255n);
 const slots=[...Array.from({length:16},(_,i)=>BigInt(i)),ns,...Array.from({length:48},(_,i)=>BigInt(i+16))];
 const keys=slots.map(slot=>keccak256(encodeAbiParameters([{type:'address'},{type:'uint256'}],[owner,slot])));
 const marker=1_000_000_000_000_000_001n,call={from:owner,to:token,value:0n,data:encodeFunctionData({abi:tokenAbi,functionName:'balanceOf',args:[owner]}),gas:100000n};
 const blocks:ArcSimulationBlock[]=keys.map((slot,i)=>({stateOverrides:[{address:token,stateDiff:[{slot,value:toHex(marker+BigInt(i),{size:32})}]}],calls:[call]}));
 const results=await rpc.simulate(blocks,parent);
 if(results.length!==blocks.length||results[0]?.parentHash.toLowerCase()!==parentHash.toLowerCase())throw new LaunchError('SIMULATION_UNAVAILABLE','The paired-token funding check was incomplete. Try again shortly.');
 for(let i=0;i<results.length;i++){
  const result=results[i].calls[0];
  if(!result.success)continue;
  let observed:bigint;try{observed=decodeFunctionResult({abi:tokenAbi,functionName:'balanceOf',data:result.data});}catch{continue;}
  if(observed===marker+BigInt(i))return {address:token,stateDiff:[{slot:keys[i],value:toHex(needed,{size:32})}]};
 }
 throw new LaunchError('SIMULATION_UNAVAILABLE','The paired-token funding check could not be simulated. Try again later.');
}
