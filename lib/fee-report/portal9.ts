import { zeroAddress, zeroHash, type Address } from 'viem';
import { PORTAL9, portal9Abi, portal9Abis, portal9Addresses, read9, verifyPortal9, type Portal9Record } from '../launches/portal9';
import type { ArcRpc } from '../arc/rpc';
import { amount, type Asset, type FeeReport } from './model';
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();

/** Portal 9 stores fee inventory as PoolManager claims, not escrow ERC20s. */
export async function readPortal9Fees(report:FeeReport,rpc:ArcRpc,block:bigint,splitter:Address,quote:Address,meta:(a:Address)=>Promise<Asset>,verify=verifyPortal9){
  await verify(rpc,block);
  const read=<T>(address:Address,abi:typeof portal9Abi,name:string,args:readonly unknown[]=[])=>read9<T>(rpc,block,address,abi,name,args);
  if(!await read<boolean>(PORTAL9,portal9Abi,'isPortal9Launch',[report.token]))throw Error('Portal 9 membership changed');
  const record=await read<Portal9Record>(PORTAL9,portal9Abi,'launches',[report.token]);
  if(!same(record.escrow,splitter)||!same(record.quote,quote)||!same(record.hook,report.contracts!.hook!))throw Error('Portal 9 launch identity changed');
  const registry=portal9Addresses.CreatorRegistry as Address;
  const [tokenBound,quoteBound,portalBound,registryBound,escrowBound,config,epoch]=await Promise.all([
    read<Address>(splitter,portal9Abis.Escrow,'token'),read<Address>(splitter,portal9Abis.Escrow,'quote'),
    read<Address>(splitter,portal9Abis.Escrow,'portal'),read<Address>(splitter,portal9Abis.Escrow,'creatorRegistry'),
    read<Address>(registry,portal9Abis.CreatorRegistry,'escrowOf',[report.token]),
    read<{mode:number;wallet:Address;split:unknown[];provider:string;subject:bigint}>(registry,portal9Abis.CreatorRegistry,'configOf',[report.token]),
    read<bigint>(splitter,portal9Abis.Escrow,'currentEpoch'),
  ]);
  if(!same(tokenBound,report.token)||!same(quoteBound,quote)||!same(portalBound,PORTAL9)||!same(registryBound,registry)||!same(escrowBound,splitter))throw Error('Portal 9 escrow identity mismatch');
  if(config.mode!==0||config.split.length||config.provider!==zeroHash||config.subject!==0n||same(config.wallet,zeroAddress)){
    report.status='unsupported';report.warnings.push('This Portal 9 payout mode is not supported by the single-wallet fee workflow.');return;
  }
  const [payee,share,owed]=await read<readonly [Address,number,bigint]>(splitter,portal9Abis.Escrow,'legOwed',[epoch,0n]);
  if(!same(payee,config.wallet)||share!==10000)throw Error('Portal 9 payout changed');
  const [tokenAsset,quoteAsset,allocation,treasury,claims,burn,liquidity,liability,paid,treasuryOwed]=await Promise.all([
    meta(report.token),meta(quote),read<readonly number[]>(splitter,portal9Abis.Escrow,'alloc'),
    read<number>(splitter,portal9Abis.Escrow,'treasuryBps'),read<bigint>(splitter,portal9Abis.Escrow,'claims6909'),
    read<bigint>(splitter,portal9Abis.Escrow,'laneBudget',[1]),read<bigint>(splitter,portal9Abis.Escrow,'laneBudget',[3]),
    read<bigint>(report.token,portal9Abis.Token,'rawLiability'),read<bigint>(splitter,portal9Abis.Escrow,'dividendsPaid'),
    read<bigint>(splitter,portal9Abis.Escrow,'owedTreasury'),
  ]);
  if(allocation.length!==4||allocation.some(n=>!Number.isInteger(n)||n<0||n>10000)||allocation.reduce((a,b)=>a+b,0)!==10000||treasury<0||treasury>7000)throw Error('Invalid Portal 9 allocation');
  report.family='portal9-escrow';report.status='partial';
  report.assets={token:tokenAsset,quote:quoteAsset,payout:quoteAsset};
  report.beneficiaries=[{address:config.wallet,shareBps:10000}];
  report.allocationBps={creator:allocation[0],burn:allocation[1],holders:allocation[2],liquidity:allocation[3],treasury};
  report.creatorOwed=[{...amount(quoteAsset,owed),bucket:'quote'}];
  report.balances=[amount(quoteAsset,claims)];report.unallocated=[];
  report.liquidityReserved=[amount(quoteAsset,liquidity)];
  report.escrowBudgets={burn:amount(quoteAsset,burn),liquidity:amount(quoteAsset,liquidity),lock:amount(quoteAsset,0n),treasury:amount(quoteAsset,treasuryOwed),holderLiability:amount(quoteAsset,liability),holderPaidQuote:amount(quoteAsset,paid)};
  report.signals={unprocessedFees:false,creatorFeesOwed:owed>0n};
  report.warnings.push('Portal 9 inventory is held as PoolManager ERC-6909 claims in paired-asset units. Creator debt, lane budgets and holder liabilities overlap this inventory; do not add them together.','Fees are allocated on trades. Burn and liquidity lane execution is separate from creator and holder claims. Sponsored claims do not refresh the creator activity heartbeat.');
}
