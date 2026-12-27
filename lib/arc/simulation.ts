import {toHex,type Address,type Hex} from 'viem';
import type {ArcCall} from './rpc';

/** Discarded RPC state only. Deliberately exposes no code or signature override. */
export type ArcStateOverride={address:Address;balance?:bigint;stateDiff?:readonly {slot:Hex;value:Hex}[]};
export type ArcSimulationBlock={calls:readonly (ArcCall&{gas:bigint})[];stateOverrides?:readonly ArcStateOverride[]};
export type ArcSimulationResult={number:bigint;parentHash:Hex;calls:{success:boolean;gasUsed:bigint;data:Hex}[]};
const quantity=(v:unknown):v is Hex=>typeof v==='string'&&/^0x(?:0|[1-9a-f][a-f0-9]*)$/i.test(v);
const bytes=(v:unknown):v is Hex=>typeof v==='string'&&/^0x(?:[a-f0-9]{2})*$/i.test(v);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);

export function arcSimulationParams(blocks:readonly ArcSimulationBlock[],parent:bigint){
 if(parent<0n||blocks.length<1||blocks.length>128)throw Error('Invalid Arc simulation blocks.');
 return [{validation:false,blockStateCalls:blocks.map(block=>{
  if(block.calls.length<1||block.calls.length>8)throw Error('Invalid Arc simulation calls.');
  const stateOverrides:Record<string,unknown>={};
  for(const override of block.stateOverrides??[]){
   if(!/^0x[0-9a-f]{40}$/i.test(override.address)||override.balance!==undefined&&(override.balance<0n||override.balance>=2n**256n))throw Error('Invalid virtual balance.');
   const stateDiff:Record<string,Hex>={};
   for(const entry of override.stateDiff??[]){
    if(!/^0x[0-9a-f]{64}$/i.test(entry.slot)||!/^0x[0-9a-f]{64}$/i.test(entry.value))throw Error('Invalid virtual balance slot.');
    stateDiff[entry.slot]=entry.value;
   }
   stateOverrides[override.address]={...(override.balance!==undefined?{balance:toHex(override.balance)}:{}),...(Object.keys(stateDiff).length?{stateDiff}:{})};
  }
  return {calls:block.calls.map(call=>{
   if(call.gas<=0n||call.gas>15_000_000n||call.value<0n)throw Error('Invalid Arc simulation gas or value.');
   return {from:call.from,to:call.to,data:call.data,value:toHex(call.value),gas:toHex(call.gas)};
  }),...(Object.keys(stateOverrides).length?{stateOverrides}:{})};
 })},toHex(parent)] as const;
}

export function parseArcSimulation(value:unknown,blocks:readonly ArcSimulationBlock[],parent:bigint):ArcSimulationResult[]{
 if(!Array.isArray(value)||value.length!==blocks.length)throw Error('Incomplete Arc simulation.');
 return value.map((block,index)=>{
  if(!record(block)||!quantity(block.number)||BigInt(block.number)!==parent+BigInt(index)+1n||typeof block.parentHash!=='string'||!/^0x[0-9a-f]{64}$/i.test(block.parentHash)||!Array.isArray(block.calls)||block.calls.length!==blocks[index].calls.length)throw Error('Invalid Arc simulation block.');
  return {number:BigInt(block.number),parentHash:block.parentHash as Hex,calls:block.calls.map(call=>{
   if(!record(call)||!['0x0','0x1'].includes(String(call.status))||!quantity(call.gasUsed)||!bytes(call.returnData))throw Error('Invalid Arc simulation result.');
   return {success:call.status==='0x1',gasUsed:BigInt(call.gasUsed),data:call.returnData};
  })};
 });
}
