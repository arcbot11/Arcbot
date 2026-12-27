import {expect,it,vi} from 'vitest';
import {assertLaunchFunding,launchFundingMessage,virtualPairBalance,type LaunchFunding} from '../lib/launches/funding';
import {launchUserMessage,retryableLaunchError,LaunchError} from '../lib/launches/policy';
import {encodeAbiParameters,encodeFunctionResult,keccak256,parseAbi,toHex,zeroHash,type Address} from 'viem';
import type {LaunchReadRpc} from '../lib/launches/prepare';
import type {ArcSimulationBlock} from '../lib/arc/simulation';
const details:LaunchFunding={simulation:'sequential',gasWei:'96720000000000000',requiredNativeWei:'107220000000000000',availableNativeWei:'100000000000000000',reservedNativeWei:'0',pairSymbol:'USDC',pairDecimals:6,requiredPairRaw:'10500',availablePairRaw:'100000'};
it('reports the entire launch, available funds and exact shortfall',()=>{
 expect(launchFundingMessage(details)).toContain('0.10722 USDC total');
 expect(launchFundingMessage(details)).toContain('Available: 0.1 USDC. Add 0.00722 USDC');
 try{assertLaunchFunding(details);throw Error('Expected rejection');}catch(error){expect(error).toMatchObject({code:'LAUNCH_FUNDS'});expect(launchUserMessage(error as LaunchError)).toBe((error as Error).message);}
});
it('does not replace a measured requirement with the old 0.5-USDC floor',()=>{
 expect(()=>assertLaunchFunding({...details,availableNativeWei:details.requiredNativeWei})).not.toThrow();
});
it('accounts for existing reservations in the total balance requested',()=>{
 expect(launchFundingMessage({...details,reservedNativeWei:'100000000000000000'})).toContain('0.20722 USDC total in this wallet (0.1 already reserved)');
});
it('includes an existing reservation deficit in the top-up instead of losing it when available funds clamp to zero',()=>{
 const message=launchFundingMessage({...details,reservedNativeWei:'200000000000000000',availableNativeWei:'-100000000000000000'});
 expect(message).toContain('0.30722 USDC total');expect(message).toContain('Available: 0 USDC. Add 0.20722 USDC');
});
it('rounds requirements and top-ups up and displayed available funds down',()=>{
 const message=launchFundingMessage({...details,requiredNativeWei:'107220000000000001',availableNativeWei:'100000999999999999'});
 expect(message).toContain('0.107221 USDC total');expect(message).toContain('Available: 0.1 USDC');expect(message).toContain('Add 0.00722 USDC');
});
it('keeps quote-asset funding separate from native USDC gas and fees',()=>{
 const f={...details,pairSymbol:'EURC',requiredNativeWei:'96720000000000000',requiredPairRaw:'25010500',availablePairRaw:'1000000'};
 expect(launchFundingMessage(f)).toContain('0.09672 USDC total for fees/gas and 25.0105 EURC');
 expect(launchFundingMessage(f)).toContain('Add 0 USDC and 24.0105 EURC');
 expect(()=>assertLaunchFunding(f)).toThrow();
});
it('keeps simulation outages retryable instead of reporting invented amounts',()=>{
 expect(retryableLaunchError(new LaunchError('SIMULATION_UNAVAILABLE','unavailable'))).toBe(true);
});
it('proves a token balance slot before generating a virtual balance override',async()=>{
 const token='0x2222222222222222222222222222222222222222' as Address,owner='0x1111111111111111111111111111111111111111' as Address,abi=parseAbi(['function balanceOf(address) view returns(uint256)']);
 const simulate=vi.fn(async(blocks:readonly ArcSimulationBlock[],parent:bigint)=>blocks.map((b,i)=>({number:parent+BigInt(i)+1n,parentHash:zeroHash,calls:[{success:true,gasUsed:29000n,data:encodeFunctionResult({abi,functionName:'balanceOf',result:i===2?1_000_000_000_000_000_003n:0n})}]})));
 const rpc={simulate} as unknown as LaunchReadRpc;
 const override=await virtualPairBalance(rpc,10n,zeroHash,token,owner,12345n);
 expect(override).toEqual({address:token,stateDiff:[{slot:keccak256(encodeAbiParameters([{type:'address'},{type:'uint256'}],[owner,2n])),value:toHex(12345n,{size:32})}]});
 expect(simulate).toHaveBeenCalledTimes(1);
 const sent=simulate.mock.calls[0][0];expect(sent).toHaveLength(65);expect(sent.every(b=>b.calls.length===1)).toBe(true);
});
it('does not invent a quote-asset balance override for an unknown storage layout',async()=>{
 const token='0x2222222222222222222222222222222222222222' as Address,owner='0x1111111111111111111111111111111111111111' as Address,abi=parseAbi(['function balanceOf(address) view returns(uint256)']);
 const rpc={simulate:async(blocks:readonly ArcSimulationBlock[],parent:bigint)=>blocks.map((b,i)=>({number:parent+BigInt(i)+1n,parentHash:zeroHash,calls:[{success:true,gasUsed:29000n,data:encodeFunctionResult({abi,functionName:'balanceOf',result:0n})}]}))} as unknown as LaunchReadRpc;
 await expect(virtualPairBalance(rpc,10n,zeroHash,token,owner,12345n)).rejects.toMatchObject({code:'SIMULATION_UNAVAILABLE'});
});
