import { parseEventLogs } from "viem";
import { portal8ReadAbi } from "../launches/portal8";
import type { SponsoredFeeTerms } from "./jobs";
import { portal9Abis } from '../launches/portal9';
export function sponsoredCreatorAmounts(splitter:string,terms:SponsoredFeeTerms,logs:Parameters<typeof parseEventLogs>[0]["logs"]) {
  const totals=new Map<string,bigint>();
  if(terms.family==='portal9-escrow'){
    for(const event of parseEventLogs({abi:portal9Abis.Escrow,eventName:'CreatorClaimed',logs,strict:true})){
      const a=event.args as unknown as {payee:string;leg:bigint;amount:bigint};
      if(event.address.toLowerCase()!==splitter.toLowerCase()||a.leg!==0n||!terms.beneficiaries.some(b=>b.toLowerCase()===a.payee.toLowerCase()))continue;
      const asset=terms.quote.toLowerCase();totals.set(asset,(totals.get(asset)??0n)+a.amount);
    }
    return [...totals].map(([token,raw])=>({token,raw:String(raw)}));
  }
  for(const event of parseEventLogs({abi:portal8ReadAbi,eventName:"CreatorClaimed",logs,strict:true})) {
    if(event.address.toLowerCase()!==splitter.toLowerCase())continue;
    const asset=(event.args.paidInQuoteFallback?terms.quote:terms.payout).toLowerCase();
    totals.set(asset,(totals.get(asset)??0n)+event.args.paidPayout);
  }
  return [...totals].map(([token,raw])=>({token,raw:String(raw)}));
}
