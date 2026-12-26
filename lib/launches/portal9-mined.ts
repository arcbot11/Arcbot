import {parseAbi,parseEventLogs,zeroAddress,zeroHash,type Address,type PublicClient,type TransactionReceipt} from 'viem';
import {PORTAL9,portal9Abi,portal9Abis,portal9Addresses,type Portal9Record} from './portal9';
import {poolId} from '../arc/routing';
import {ARC_USDC} from '../arc/config';
import {ARC_NATIVE_TRANSFER} from '../arc/usdc-delivery';
import type {LaunchStepTerms,VerifiedLaunch} from './execution-types';
const transfersAbi=parseAbi(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
/** Canonical tx/calldata ownership is checked by verifyMinedLaunchStep before this adapter. */
export async function verifyPortal9Mined(client:PublicClient,wallet:string,receipt:TransactionReceipt,terms:LaunchStepTerms):Promise<VerifiedLaunch>{
 const {input,preview:p}=terms,t=p.portal9;if(!t||!p.quote||input.portalVersion!==9)throw Error('Portal 9 verification terms missing.');
 const event=(name:string)=>parseEventLogs({abi:portal9Abi,eventName:name,logs:receipt.logs,strict:true}).filter(e=>same(e.address,PORTAL9));
 const launches=event('Launched');if(launches.length!==1)throw Error('Portal 9 launch event missing or ambiguous.');
 const e=launches[0].args as unknown as {token:Address;creator:Address;launcher:Address;quote:Address;poolId:`0x${string}`;hook:Address;escrow:Address;locker:Address;positionId:bigint;tickStart:number;tickBond:number;payoutMode:number;identityKey:string;buyTax:number;sellTax:number;alloc:number[];treasuryBps:number;launchFee:bigint};
 if(!same(e.token,p.predictedToken)||!same(e.creator,wallet)||!same(e.launcher,wallet)||!same(e.quote,p.quote.address)||!same(e.hook,p.predictedHook)||!same(e.escrow,p.predictedSplitter)||same(e.locker,zeroAddress)||e.payoutMode!==0||e.identityKey!==zeroHash||e.buyTax!==input.buyTaxBps||e.sellTax!==input.sellTaxBps||e.treasuryBps!==t.treasuryBps||e.launchFee!==BigInt(t.launchFee)||e.alloc.join(',')!==[input.creatorBps,input.burnBps,input.dividendBps,input.liquidityBps].join(','))throw Error('Portal 9 launch differs from accepted terms.');
 const blockNumber=receipt.blockNumber;
 const read=<T>(address:Address,key:keyof typeof portal9Abis,functionName:string,args:readonly unknown[]=[])=>client.readContract({address,abi:portal9Abis[key],functionName,args,blockNumber}) as Promise<T>;
 const manager=await read<Address>(PORTAL9,'Portal','poolManager');
 if(!same(manager,'0x8366a39cc670b4001a1121b8f6a443a643e40951'))throw Error('Portal 9 pool manager identity mismatch.');
 const r=await read<Portal9Record>(PORTAL9,'Portal','launches',[e.token]);
 if(!await read<boolean>(PORTAL9,'Portal','isPortal9Launch',[e.token])||!same(r.hook,e.hook)||!same(r.escrow,e.escrow)||!same(r.locker,e.locker)||!same(r.quote,e.quote)||r.poolId!==e.poolId||r.positionId!==e.positionId||r.tickStart!==e.tickStart||r.tickBond!==e.tickBond)throw Error('Portal 9 canonical launch record mismatch.');
 const currencies=[e.quote,e.token].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1),id=poolId({protocol:'v4',currency0:currencies[0],currency1:currencies[1],fee:0x800000,tickSpacing:200,hooks:e.hook});
 if(e.poolId!==id||r.tokenIsToken0!==(currencies[0]===e.token))throw Error('Portal 9 pool identity mismatch.');
 const config=await read<{mode:number;wallet:Address;split:unknown[];provider:string;subject:bigint}>(portal9Addresses.CreatorRegistry as Address,'CreatorRegistry','configOf',[e.token]);
 if(config.mode!==0||!same(config.wallet,wallet)||config.split.length||config.provider!==zeroHash||config.subject!==0n)throw Error('Creator payout must be the creator’s Argos Bot wallet.');
 for(const [address,key,method,expected] of [[e.escrow,'Escrow','token',e.token],[e.escrow,'Escrow','portal',PORTAL9],[e.escrow,'Escrow','quote',e.quote],[e.hook,'TaxHook','token',e.token],[e.hook,'TaxHook','quote',e.quote],[e.hook,'TaxHook','escrow',e.escrow]] as const){
  if(!same(await read<string>(address,key,method),expected))throw Error('Portal 9 per-launch contract identity mismatch.');
 }
 if(input.snipeList?.length){
  if(!await read<boolean>(e.hook,'TaxHook','snipeListBound'))throw Error('Snipe exemptions were not bound at launch.');
  for(const address of input.snipeList)if(!await read<boolean>(e.hook,'TaxHook','snipeListed',[address]))throw Error('Requested snipe exemption missing from the canonical hook.');
 }
 const supply=await read<bigint>(e.token,'Token','totalSupply');if(supply!==10n**27n)throw Error('Portal 9 token supply mismatch.');
 const seeds=event('SeedBurned');if(seeds.length!==1)throw Error('Seed burn evidence missing.');
 const seed=seeds[0].args as unknown as {token:string;quoteIn:bigint;tokensBurned:bigint};
 if(!same(seed.token,e.token)||seed.quoteIn<=0n||seed.quoteIn>BigInt(t.maxSeed)||seed.tokensBurned<=0n)throw Error('Seed burn differs from accepted limits.');
 const buys=event('OpeningBuy'),buyAmount=BigInt(p.quote.devBuy);
 let bought=0n;
 if(buyAmount){if(buys.length!==1)throw Error('Opening buy evidence missing.');const buy=buys[0].args as unknown as {token:string;recipient:string;quoteIn:bigint;tokensOut:bigint};if(!same(buy.token,e.token)||!same(buy.recipient,wallet)||buy.quoteIn!==buyAmount||buy.tokensOut<BigInt(t.minTokensOut)||buy.tokensOut<=0n)throw Error('Opening buy differs from accepted limits.');bought=buy.tokensOut;}
 else if(buys.length)throw Error('Unexpected opening buy.');
 const transfers=parseEventLogs({abi:transfersAbi,eventName:'Transfer',logs:receipt.logs,strict:true});
 const net=(asset:string,address:string)=>transfers.filter(l=>same(l.address,asset)).reduce((n,l)=>n+(same(l.args.to,address)?l.args.value:0n)-(same(l.args.from,address)?l.args.value:0n),0n);
 const locks=parseEventLogs({abi:portal9Abis.VestingVault,eventName:'Locked',logs:receipt.logs,strict:true}).filter(l=>same(l.address,portal9Addresses.VestingVault));
 let developerLock:VerifiedLaunch['developerLock'];
 if(input.devLock){
  if(locks.length!==1)throw Error('Developer lock evidence missing or ambiguous.');
  const l=locks[0].args as unknown as {id:bigint;token:Address;beneficiary:Address;depositor:Address;amount:bigint;firstUnlock:bigint;interval:number;count:number};
  const block=await client.getBlock({blockNumber}),locked=bought*BigInt(input.devLock.lockBps)/10000n;
  if(!same(l.token,e.token)||!same(l.beneficiary,wallet)||!same(l.depositor,PORTAL9)||l.amount!==locked||l.amount<=0n||l.firstUnlock!==block.timestamp+BigInt(input.devLock.firstUnlockAfter)||l.interval!==input.devLock.interval||l.count!==input.devLock.count||net(e.token,wallet)!==bought-locked||net(e.token,portal9Addresses.VestingVault)!==locked)throw Error('Developer lock differs from accepted amount, recipient or schedule.');
  const stored=await read<{token:Address;beneficiary:Address;amount:bigint;released:bigint;firstUnlock:bigint;interval:number;count:number;lockedAt:bigint}>(portal9Addresses.VestingVault as Address,'VestingVault','getLock',[l.id]);
  if(!same(stored.token,e.token)||!same(stored.beneficiary,wallet)||stored.amount!==locked||stored.released!==0n||stored.firstUnlock!==l.firstUnlock||stored.interval!==l.interval||stored.count!==l.count||stored.lockedAt!==block.timestamp)throw Error('Stored developer lock mismatch.');
  developerLock={id:String(l.id),beneficiary:wallet,amount:String(locked),firstUnlock:String(l.firstUnlock),interval:l.interval,count:l.count};
 }else if(locks.length||net(e.token,wallet)!==bought||net(e.token,portal9Addresses.VestingVault)!==0n)throw Error('Unexpected developer lock or token delivery.');
 const leg=(asset:string,from:string,to:string)=>{const rows=transfers.filter(l=>same(l.args.from,from)&&same(l.args.to,to)),erc=rows.filter(l=>same(l.address,asset)),native=rows.filter(l=>same(l.address,ARC_NATIVE_TRANSFER));const a=erc.reduce((n,l)=>n+l.args.value,0n),b=native.reduce((n,l)=>n+l.args.value,0n)/10n**12n;if(same(asset,ARC_USDC)&&erc.length&&native.length&&a!==b)throw Error('Conflicting USDC transfer evidence.');return same(asset,ARC_USDC)&&native.length?b:a;};
 // Direct launches settle from the creator into PoolManager; permit launches
 // may settle through Portal. Reconcile actual wallet expense for each allowed
 // protocol destination, keeping native/ERC-20 USDC views from being counted twice.
 const destinations=[PORTAL9,manager,portal9Addresses.FeeRouter];
 const spent=(asset:string)=>{
  if(transfers.some(l=>(same(l.address,asset)||same(asset,ARC_USDC)&&same(l.address,ARC_NATIVE_TRANSFER))&&same(l.args.from,wallet)&&!same(l.args.to,wallet)&&!destinations.some(d=>same(d,l.args.to))))throw Error('Unexpected launch funding destination.');
  const paid=destinations.reduce((n,d)=>n+leg(asset,wallet,d),0n),refund=destinations.reduce((n,d)=>n+leg(asset,d,wallet),0n);
  return {paid,refund};
 };
 const expected=seed.quoteIn+buyAmount+(same(e.quote,ARC_USDC)?e.launchFee:0n),{paid,refund}=spent(e.quote);
 if(paid-refund!==expected||refund<0n||refund>paid)throw Error('Portal 9 quote spend mismatch.');
 if(!same(e.quote,ARC_USDC)){const fee=spent(ARC_USDC);if(fee.paid-fee.refund!==e.launchFee)throw Error('Portal 9 USDC launch fee mismatch.');}
 return {hash:receipt.transactionHash,token:e.token,creator:wallet,portal:PORTAL9,hook:e.hook,splitter:e.escrow,locker:e.locker,poolId:id,blockNumber:String(blockNumber),devBuyReceived:String(bought),quoteSpent:String(paid-refund),quoteRefunded:String(refund),seedQuoteSpent:String(seed.quoteIn),launchFeeUSDC:String(e.launchFee),...(developerLock?{developerLock}:{})};
}
