import {encodeFunctionData,parseEventLogs,zeroHash,type Address,type Hex} from 'viem';
import {PORTAL9,portal9Abi,portal9Abis,portal9Addresses,read9,verifyPortal9,type Portal9Record} from './portal9';
import type {ArcRpc} from '../arc/rpc';
import {FeeClaimError} from './fees';
export type Portal9Claim={portal:Address;quote:Address;payout:Address};
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export async function verifyPortal9Claim(wallet:Address,token:Address,rpc:ArcRpc,block:bigint){
 if(!await read9<boolean>(rpc,block,PORTAL9,portal9Abi,'isPortal9Launch',[token]))return null;
 await verifyPortal9(rpc,block);
 const r=await read9<Portal9Record>(rpc,block,PORTAL9,portal9Abi,'launches',[token]);
 const config=await read9<{mode:number;wallet:Address;split:unknown[];provider:Hex;subject:bigint}>(rpc,block,portal9Addresses.CreatorRegistry as Address,portal9Abis.CreatorRegistry,'configOf',[token]);
 if(config.mode!==0||!same(config.wallet,wallet)||config.split.length||config.provider!==zeroHash||config.subject!==0n)throw new FeeClaimError('This wallet is not the single Portal 9 creator-fee recipient.');
 const tokenBound=await read9<Address>(rpc,block,r.escrow,portal9Abis.Escrow,'token'),quote=await read9<Address>(rpc,block,r.escrow,portal9Abis.Escrow,'quote');
 if(!same(tokenBound,token)||!same(quote,r.quote))throw Error('Portal 9 fee escrow identity mismatch.');
 if(!same(await read9<Address>(rpc,block,r.escrow,portal9Abis.Escrow,'portal'),PORTAL9))throw Error('Portal 9 fee escrow portal mismatch.');
 return {token,portal:PORTAL9,splitter:r.escrow,quote:r.quote,portal9:{portal:PORTAL9,quote:r.quote,payout:wallet} satisfies Portal9Claim};
}
export function assertPortal9Claim(splitter:string,call:{to?:string|null;data?:Hex;value?:bigint}){
 if(!call.to||!same(call.to,splitter)||(call.value??0n)!==0n||call.data!==encodeFunctionData({abi:portal9Abis.Escrow,functionName:'claimCreator',args:[]}))throw Error('Invalid Portal 9 creator claim.');
}
export function portal9ClaimAmounts(wallet:string,splitter:string,terms:Portal9Claim,logs:Parameters<typeof parseEventLogs>[0]['logs']){
 const events=parseEventLogs({abi:portal9Abis.Escrow,eventName:'CreatorClaimed',logs,strict:true}).filter(e=>same(e.address,splitter));
 let amount=0n;for(const event of events){const e=event.args as unknown as {payee:string;leg:bigint;amount:bigint};if(same(e.payee,wallet)&&e.leg===0n)amount+=e.amount;}
 return amount>0n?[{token:terms.quote.toLowerCase(),raw:String(amount)}]:[];
}
