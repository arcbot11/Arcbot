import {decodeFunctionResult,encodeFunctionData,getCreate2Address,getAddress,keccak256,parseUnits,toHex,zeroAddress,zeroHash,type Abi,type Address,type Hex} from 'viem';
import abis from './portal9-abi.json';
import deployment from './portal9-deployment.json';
import {approvalAbi} from './contracts';
import {parseStoredLaunchInput,launchFingerprint,type LaunchInput} from './input';
import {LaunchError,LAUNCH_PREVIEW_MS,LAUNCH_TOTAL_GAS_WEI,LAUNCH_AUTHORIZATION_MS} from './policy';
import {checkArcRpc} from '../arc/rpc';
import {LAUNCH_PAIRS} from './x-pair';
import {tradeSimulationFailure} from '../arc/trade-errors';
import type {LaunchPreview,LaunchReadRpc,prepareLaunch} from './prepare';
import type {LaunchQuote} from './quote';
import {checkedPortal9Authorization} from './portal9-authorization';
import {assertLaunchFunding,virtualPairBalance,type LaunchFunding} from './funding';
import type {ArcStateOverride} from '../arc/simulation';

export const PORTAL9=deployment.addresses.Portal as Address;
// Sequential public-RPC simulations measured 11.1m deployment / 11.4m locked
// deployment gas. Retain the 20% buffer and independent 0.5-USDC spend cap.
export const PORTAL9_MAX_GAS=15_000_000n;
export const portal9Abi=abis.Portal as Abi;
export const portal9Abis=abis as Record<keyof typeof abis,Abi>;
export const portal9Addresses=deployment.addresses;
export type Portal9Terms={partsSalt:Hex;termsHash:Hex;seed:string;maxSeed:string;launchFee:string;priceUsd:string;treasuryBps:number;deadline:string;minTokensOut:string;fundingMode?:'usdc-authorization'};
export type Portal9Record={hook:Address;escrow:Address;locker:Address;quote:Address;poolId:Hex;positionId:bigint;tickStart:number;tickBond:number;tokenIsToken0:boolean};
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export async function read9<T>(rpc:Pick<LaunchReadRpc,'call'>,block:bigint,address:Address,abi:Abi,functionName:string,args:readonly unknown[]=[]):Promise<T>{
 return decodeFunctionResult({abi,functionName,data:await rpc.call({from:zeroAddress,to:address,value:0n,data:encodeFunctionData({abi,functionName,args})},block)}) as T;
}
export async function verifyPortal9(rpc:Pick<LaunchReadRpc,'call'|'code'>,block:bigint){
 for(const key of Object.keys(deployment.addresses) as Array<keyof typeof deployment.addresses>){
  const code=await rpc.code(deployment.addresses[key] as Address,block);
  if(!code||code==='0x'||keccak256(code)!==deployment.codeHashes[key])throw new LaunchError('PORTAL_CHANGED','Portal 9 deployment code differs from the reviewed release.');
 }
 for(const [method,key] of [['lineControl','LineControl'],['quoteRegistry','QuoteRegistry'],['feeRouter','FeeRouter']] as const){
  if(!same(await read9<string>(rpc,block,PORTAL9,portal9Abi,method),deployment.addresses[key]))throw new LaunchError('PORTAL_CHANGED','Portal 9 wiring changed.');
 }
 if(!await read9<boolean>(rpc,block,PORTAL9,portal9Abi,'wired'))throw new LaunchError('PORTAL_CHANGED','Portal 9 is not wired.');
}
export function portal9Params(input:LaunchInput,creator:Address,tokenSalt:Hex,hookSalt:Hex,quote:LaunchQuote,t:Portal9Terms){
 const p=parseStoredLaunchInput(input);
 if(t.fundingMode!==undefined&&t.fundingMode!=='usdc-authorization')throw new LaunchError('QUOTE_CHANGED','Unknown Portal 9 funding route.');
 if(p.portalVersion!==9||p.feeDestination)throw new LaunchError('FEE_RECIPIENT','Portal 9 fees must pay the creator’s Argos Bot wallet.');
 const asset=LAUNCH_PAIRS[p.pairToken];
 const buy=BigInt(quote.devBuy),cap=BigInt(t.priceUsd)>0n?parseUnits(p.devBuyUSDC,6)*10n**BigInt(quote.decimals)*10n**18n/(BigInt(t.priceUsd)*1000000n):0n;
 if(!same(quote.address,asset.address)||quote.symbol!==p.pairToken||quote.decimals!==asset.decimals||BigInt(t.priceUsd)<=0n||buy<0n||(p.supplyBuyBps?buy>cap||buy===0n||BigInt(t.minTokensOut)<portal9SupplyTarget(p.supplyBuyBps):buy!==cap)||BigInt(t.maxSeed)<BigInt(t.seed)||BigInt(t.seed)<=0n||BigInt(t.launchFee)<0n||BigInt(t.launchFee)>50000000n||buy>0n&&BigInt(t.minTokensOut)<=0n||buy===0n&&BigInt(t.minTokensOut)!==0n)throw new LaunchError('QUOTE_CHANGED','Portal 9 funding differs from the accepted purchase.');
 return {name:p.name,symbol:p.symbol,tokenSalt,hookSalt,partsSalt:t.partsSalt,buyTaxBps:p.buyTaxBps,sellTaxBps:p.sellTaxBps,alloc:[p.creatorBps,p.burnBps,p.dividendBps,p.liquidityBps],quote:quote.address,
  payout:{mode:0,wallet:creator,split:[],provider:zeroHash,subject:0n},snipeList:p.snipeList??[],openingBuyQuote:BigInt(quote.devBuy),openingBuyRecipient:BigInt(quote.devBuy)>0n?creator:zeroAddress,minTokensOut:BigInt(t.minTokensOut),
  devLock:p.devLock??{lockBps:0,firstUnlockAfter:0,interval:0,count:0},maxSeedQuote:BigInt(t.maxSeed),expectedTermsHash:t.termsHash,deadline:BigInt(t.deadline),maxLaunchFee:BigInt(t.launchFee)};
}
export function encodePortal9Launch(input:LaunchInput,creator:Address,tokenSalt:Hex,hookSalt:Hex,quote:LaunchQuote,t:Portal9Terms,signature?:Hex){
 const params=portal9Params(input,creator,tokenSalt,hookSalt,quote,t);
 // PermitData.nonce is Permit2-only. The USDC nonce is the launch digest
 // inside the EIP-3009 signature, matching the official Portal 9 frontend.
 if(t.fundingMode==='usdc-authorization')return encodeFunctionData({abi:portal9Abi,functionName:'launchWithPermit',args:[params,{signer:creator,nonce:0n,signature:signature??'0x'}]});
 return encodeFunctionData({abi:portal9Abi,functionName:'launch',args:[params]});
}
export function portal9Approvals(quote:LaunchQuote,t:Portal9Terms){
 const amount=BigInt(quote.devBuy)+BigInt(t.maxSeed),fee=BigInt(t.launchFee);
 return same(quote.address,LAUNCH_PAIRS.USDC.address)?[{address:quote.address,amount:amount+fee}]:[{address:quote.address,amount},...(fee?[{address:LAUNCH_PAIRS.USDC.address as Address,amount:fee}]:[])];
}
export function portal9NativeSpend(quote:LaunchQuote,t:Portal9Terms){return (BigInt(t.launchFee)+(same(quote.address,LAUNCH_PAIRS.USDC.address)?BigInt(quote.devBuy)+BigInt(t.maxSeed):0n))*10n**12n;}
/** Deterministic single-range opening-buy lower bound. Seed runs first, without tax. */
export function portal9OpeningOutput(sqrt:bigint,liquidity:bigint,seed:bigint,buy:bigint,tax:number,quoteIs0:boolean){
 if(!buy)return 0n;if(sqrt<=0n||liquidity<=0n)throw new LaunchError('QUOTE_PRICE','Invalid launch liquidity.');
 const q96=1n<<96n,ceil=(a:bigint,b:bigint)=>(a+b-1n)/b;
 const next=(p:bigint,a:bigint)=>quoteIs0?ceil(liquidity*q96*p,liquidity*q96+a*p):p+a*q96/liquidity;
 const p=next(sqrt,seed),net=buy-ceil(buy*BigInt(tax),10000n),n=next(p,net);
 const out=quoteIs0?liquidity*(p-n)/q96:liquidity*q96*(n-p)/(n*p);
 return out;
}
export function portal9OpeningMinimum(sqrt:bigint,liquidity:bigint,seed:bigint,buy:bigint,tax:number,quoteIs0:boolean){
 if(!buy)return 0n;
 const minimum=portal9OpeningOutput(sqrt,liquidity,seed,buy,tax,quoteIs0)*9900n/10000n;
 if(minimum<=0n)throw new LaunchError('DEV_BUY','Opening buy is too small to receive tokens.');return minimum;
}
export const portal9SupplyTarget=(bps:number)=>10n**27n*BigInt(bps)/10000n;
/** Smallest exact-in purchase meeting a net token target, bounded by the user's cap. */
export function portal9SupplyBuy(sqrt:bigint,liquidity:bigint,seed:bigint,cap:bigint,tax:number,quoteIs0:boolean,bps:number){
 if(!Number.isInteger(bps)||bps<1||bps>1000||cap<=0n||cap>=1n<<128n)throw new LaunchError('DEV_BUY','Invalid percentage purchase limit.');
 const target=portal9SupplyTarget(bps),output=(buy:bigint)=>portal9OpeningOutput(sqrt,liquidity,seed,buy,tax,quoteIs0);
 if(output(cap)<target)throw new LaunchError('DEV_BUY','The maximum spend cannot purchase the requested supply percentage. Increase the cap or lower the percentage.');
 let lo=1n,hi=cap;
 while(lo<hi){const mid=(lo+hi)/2n;if(output(mid)>=target)hi=mid;else lo=mid+1n;}
 return {buy:lo,minimum:target};
}
export async function preparePortal9(options:Parameters<typeof prepareLaunch>[0]):Promise<LaunchPreview>{
 const {identity,rpc,config}=options,input=parseStoredLaunchInput(options.input);
 if(input.portalVersion!==9||options.reservedWei<0n||!/^0x[0-9a-f]{64}$/i.test(options.tokenSalt))throw new LaunchError('INVALID_INPUT','Invalid Portal 9 request.');
 if(options.activeTransaction)throw new LaunchError('WALLET_BUSY','A wallet transaction is pending.');
 const head=await checkArcRpc(rpc,config,options.now);await verifyPortal9(rpc,head.number);
 const read=<T>(key:keyof typeof abis,method:string,args:readonly unknown[]=[])=>read9<T>(rpc,head.number,deployment.addresses[key as keyof typeof deployment.addresses] as Address,portal9Abis[key],method,args);
 if(await read<boolean>('LineControl','launchesPaused'))throw new LaunchError('EXECUTION_DISABLED','Portal 9 launches are paused.');
 // QuoteRegistry hashes uppercase UTF-8 symbols. This read must precede all
 // approvals, including when full launch simulation still needs setup.
 if(await read<boolean>('QuoteRegistry','isQuoteSymbol',[keccak256(toHex(input.symbol))]))throw new LaunchError('SYMBOL_RESERVED','That ticker is reserved for a paired asset. Choose another ticker.');
 const asset=LAUNCH_PAIRS[input.pairToken],quoteAddress=getAddress(asset.address);
 if(!await read<boolean>('QuoteRegistry','admitted',[quoteAddress])||await read<boolean>('QuoteRegistry','revoked',[quoteAddress]))throw new LaunchError('QUOTE_ASSET','This pair is not admitted for Portal 9.');
 const decimals=await read<number>('QuoteRegistry','decimals',[quoteAddress]);
 if(decimals!==asset.decimals||await rpc.decimals(quoteAddress,head.number)!==decimals)throw new LaunchError('QUOTE_ASSET','Quote decimals changed.');
 const [price,,priceOk]=await read<readonly[bigint,bigint,boolean]>('QuoteRegistry','priceUsd',[quoteAddress]);
 if(!priceOk||price<=0n)throw new LaunchError('QUOTE_PRICE','The registry cannot price this paired asset.');
 const [termsHash,seed,treasuryBps,launchFee,priceUsed]=await read<readonly[Hex,bigint,number,bigint,bigint]>('Portal','previewTerms',[quoteAddress,input.buyTaxBps,input.sellTaxBps,[input.creatorBps,input.burnBps,input.dividendBps,input.liquidityBps]]);
 if(priceUsed<=0n||(10000-treasuryBps)*input.dividendBps%10000!==0)throw new LaunchError('ALLOCATION','Dividend allocation is incompatible with the current Argus share.');
 const frozen=options.verifiedHook?.portal9;
 if(!!options.frozenQuote!==!!frozen)throw new LaunchError('QUOTE_CHANGED','Portal 9 recovery requires the complete accepted terms.');
 let buy=options.frozenQuote?BigInt(options.frozenQuote.devBuy):(parseUnits(input.devBuyUSDC,6)*10n**BigInt(decimals)*10n**18n/(priceUsed*1000000n));
 const quote:LaunchQuote=options.frozenQuote??{symbol:input.pairToken,address:quoteAddress,decimals,start:'2500000000',bond:'45000000000',devBuy:String(buy),block:String(head.number)};
 if(quote.address.toLowerCase()!==quoteAddress.toLowerCase()||quote.symbol!==input.pairToken||quote.decimals!==decimals||buy<0n||buy>=1n<<128n||parseUnits(input.devBuyUSDC,6)>0n&&buy===0n)throw new LaunchError('QUOTE_CHANGED','Invalid Portal 9 buy quote.');
 const partsSalt=frozen?.partsSalt??keccak256(toHex('argos.portal9.parts:'+options.tokenSalt));
 // Delegated (EIP-7702) wallets may require ERC-1271 validation that differs
 // from EOA typed-data recovery. Choose the funding route before acceptance.
 const creatorCode=options.preferUsdcAuthorization||frozen?.fundingMode?await rpc.code(identity.address,head.number):undefined;
 const eoa=!creatorCode||creatorCode==='0x';
 if(frozen?.fundingMode&&!eoa)throw new LaunchError('AUTH_CHANGED','The launch wallet authorization type changed. Review a new draft.');
 if(options.authorizationDeadline!==undefined&&(!Number.isSafeInteger(options.authorizationDeadline)||options.authorizationDeadline<=0))throw new LaunchError('AUTH_EXPIRED','Invalid launch authorization deadline.');
 const maximumDeadline=head.timestamp+BigInt(LAUNCH_AUTHORIZATION_MS/1000),sourceDeadline=options.authorizationDeadline===undefined?maximumDeadline:BigInt(Math.floor(options.authorizationDeadline/1000));
 const t:Portal9Terms=frozen??{partsSalt,termsHash,seed:String(seed),maxSeed:String((seed*105n+99n)/100n),launchFee:String(launchFee),priceUsd:String(priceUsed),treasuryBps,deadline:String(sourceDeadline<maximumDeadline?sourceDeadline:maximumDeadline),minTokensOut:'0',...(options.preferUsdcAuthorization&&input.pairToken==='USDC'&&eoa?{fundingMode:'usdc-authorization' as const}:{})};
 if(t.termsHash!==termsHash||BigInt(t.launchFee)!==launchFee||seed>BigInt(t.maxSeed)||BigInt(t.deadline)<=head.timestamp)throw new LaunchError('QUOTE_CHANGED','Portal 9 launch terms changed or expired. Prepare a new draft.');
 const token=await read<Address>('Portal','predictToken',[identity.address,options.tokenSalt,input.name,input.symbol]);
 const escrow=await read<Address>('Portal','predictEscrow',[identity.address,partsSalt]);
 const initHash=await read<Hex>('Portal','hookInitCodeHash',[identity.address,partsSalt,quoteAddress,input.buyTaxBps,input.sellTaxBps]);
 let hookSalt=options.verifiedHook?.hookSalt??options.tokenSalt,hook=zeroAddress as Address,found=false;
 for(let i=0;i<262144;i++){
  const salt=toHex((BigInt(hookSalt)+BigInt(i))%(1n<<256n),{size:32}),candidate=getCreate2Address({from:deployment.addresses.HookFactory as Address,salt,bytecodeHash:initHash});
  if((BigInt(candidate)&0x3fffn)===0x28ecn){hookSalt=salt;hook=candidate;found=true;break;}
  if(i%512===0)await new Promise<void>(r=>setTimeout(r,0));
 }
 if(!found)throw new LaunchError('MINING_LIMIT','Hook preparation reached its work limit.');
 if(options.verifiedHook&&(options.verifiedHook.hookSalt!==hookSalt||options.verifiedHook.hookInitCodeHash!==initHash||!same(options.verifiedHook.predictedHook,hook)))throw new LaunchError('PREDICTION','Portal 9 contract prediction changed.');
 if(!frozen&&buy){
  const q0=BigInt(quoteAddress)<BigInt(token);
  const [tickStart]=await read<readonly[number,number]>('LaunchMath','anchorTicks',[2500n*10n**18n,45000n*10n**18n,priceUsed,decimals,q0]);
  const [sqrt,,,liquidity]=await read<readonly[bigint,number,number,bigint]>('LaunchMath','seedRange',[q0,tickStart]);
  if(input.supplyBuyBps){const resolved=portal9SupplyBuy(sqrt,liquidity,seed,buy,input.buyTaxBps,q0,input.supplyBuyBps);buy=resolved.buy;quote.devBuy=String(buy);t.minTokensOut=String(resolved.minimum);}
  else t.minTokensOut=String(portal9OpeningMinimum(sqrt,liquidity,seed,buy,input.buyTaxBps,q0));
 }
 const reserved=new Set([...Object.values(deployment.addresses),token,escrow,hook,quoteAddress].map(a=>a.toLowerCase()));
 if(input.snipeList?.some(a=>reserved.has(a.toLowerCase())))throw new LaunchError('SNIPE_LIST','Protocol contracts cannot be added as snipe exemptions.');
 if(buy===0n&&input.devLock)throw new LaunchError('DEV_LOCK','A developer lock requires an opening buy.');
 for(const address of [token,escrow,hook])if((await rpc.code(address,head.number))?.replace(/^0x$/,''))throw new LaunchError('ALREADY_DEPLOYED','Reconcile the existing launch first.');
 const balance=await rpc.balance(identity.address,head.number),available=balance-options.reservedWei,native=portal9NativeSpend(quote,t);
 const requiredPair=buy+BigInt(t.maxSeed),pairBalance=input.pairToken==='USDC'?balance/10n**12n:await rpc.tokenBalance(quoteAddress,identity.address,head.number);
 const [nonce,pending,fees]=await Promise.all([rpc.nonce(identity.address,false),rpc.nonce(identity.address,true),rpc.fees()]);
 if(nonce!==pending)throw new LaunchError('WALLET_BUSY','Wallet has a pending transaction.');
 if(fees.maxFeePerGas<=0n||fees.maxFeePerGas>config.maxFeePerGas||fees.maxPriorityFeePerGas<0n||fees.maxPriorityFeePerGas>fees.maxFeePerGas)throw new LaunchError('GAS_LIMIT','Launch gas price exceeds policy.');
 const steps:LaunchPreview['steps']=[];
 const signed=t.fundingMode==='usdc-authorization';
 if(signed){
  if(input.pairToken!=='USDC'||seed!==BigInt(t.seed))throw new LaunchError('QUOTE_CHANGED','Signed USDC launch seed changed.');
  await checkedPortal9Authorization(rpc,head.number,input,identity.address,options.tokenSalt,hookSalt,quote,t,options.usdcAuthorization);
 }
 for(const approval of signed?[]:portal9Approvals(quote,t)){
  const allowance=await read9<bigint>(rpc,head.number,approval.address,approvalAbi,'allowance',[identity.address,PORTAL9]);
  if(allowance<approval.amount)steps.push({kind:'approval',call:{from:identity.address,to:approval.address,value:0n,data:encodeFunctionData({abi:approvalAbi,functionName:'approve',args:[PORTAL9,approval.amount]})},gas:null,gasWei:null});
 }
 steps.push({kind:'launch',call:{from:identity.address,to:PORTAL9,value:0n,data:encodePortal9Launch(input,identity.address,options.tokenSalt,hookSalt,quote,t,options.usdcAuthorization)},gas:null,gasWei:null});
 // New X launches use the approval route so the exact complete sequence can be
 // simulated before acceptance, without producing any financial signature.
 // Retain already accepted permit terms: before their signature exists, measure
 // the equivalent deployment with a virtual approval, then re-simulate the real
 // signed call before preparing or signing its transaction.
 const unsignedPermit=signed&&!options.usdcAuthorization;
 const simulationSteps=unsignedPermit?[...portal9Approvals(quote,t).map(approval=>({kind:'approval' as const,call:{from:identity.address,to:approval.address,value:0n,data:encodeFunctionData({abi:approvalAbi,functionName:'approve',args:[PORTAL9,approval.amount]})}})),{kind:'launch' as const,call:{from:identity.address,to:PORTAL9,value:0n,data:encodePortal9Launch(input,identity.address,options.tokenSalt,hookSalt,quote,{...t,fundingMode:undefined})}}]:steps;
 const overrides:ArcStateOverride[]=[];
 // A virtual balance permits an honest gas quote for an underfunded wallet.
 // It is never used for affordability, authorizing or signing transactions.
 if(balance<native+LAUNCH_TOTAL_GAS_WEI+options.reservedWei)overrides.push({address:identity.address,balance:native+LAUNCH_TOTAL_GAS_WEI+options.reservedWei});
 if(!rpc.simulate)throw new LaunchError('SIMULATION_UNAVAILABLE','The full launch could not be simulated. Try again shortly.');
 let measured;
 try{
  if(input.pairToken!=='USDC'&&pairBalance<requiredPair)overrides.push(await virtualPairBalance(rpc,head.number,head.hash,quoteAddress,identity.address,requiredPair));
  measured=await rpc.simulate([{stateOverrides:overrides,calls:simulationSteps.map(step=>({...step.call,gas:step.kind==='launch'?PORTAL9_MAX_GAS:config.maxGas}))}],head.number);
 }catch(error){
  if(error instanceof LaunchError)throw error;
  throw new LaunchError('SIMULATION_UNAVAILABLE','The full launch could not be simulated. Try again shortly.');
 }
 if(measured.length!==1||measured[0].parentHash.toLowerCase()!==head.hash.toLowerCase()||measured[0].number!==head.number+1n||measured[0].calls.length!==simulationSteps.length)throw new LaunchError('SIMULATION_UNAVAILABLE','The launch simulation was incomplete. Try again shortly.');
 // Fund the measured sequence with 25% headroom. Transaction construction still
 // performs its independent live estimate with the existing 20% gas buffer.
 // The extra funding margin covers provider estimate tolerance and refunds.
 const gasFor=(kind:string,estimate:bigint,percent=125n)=>{
  const gas=(estimate*percent+99n)/100n;
  if(estimate<=0n||gas>(kind==='launch'?PORTAL9_MAX_GAS:config.maxGas))throw new LaunchError('GAS_LIMIT','Launch gas exceeds policy.');
  return gas;
 };
 let gasWei=0n;
 for(let index=0;index<simulationSteps.length;index++){
  const step=simulationSteps[index],result=measured[0].calls[index];
  if(!result.success)throw new LaunchError('SIMULATION_REVERTED',step.kind==='approval'?'Launch funding approval was rejected in simulation.':'Portal 9 launch simulation was rejected.');
  if(step.kind==='approval'&&!decodeFunctionResult({abi:approvalAbi,functionName:'approve',data:result.data}))throw new LaunchError('APPROVAL','Approval simulation failed.');
  if(step.kind==='launch'&&!same(String(decodeFunctionResult({abi:portal9Abi,functionName:'launch',data:result.data})),token))throw new LaunchError('PREDICTION','Simulated token differs from prediction.');
  const gas=gasFor(step.kind,result.gasUsed),cost=gas*fees.maxFeePerGas;gasWei+=cost;
  const actual=unsignedPermit?(step.kind==='launch'?steps[0]:undefined):steps[index];
  if(actual){actual.estimatedGas=String(result.gasUsed);actual.gas=String(gas);actual.gasWei=String(cost);}
 }
 const fundingDetails=():LaunchFunding=>({simulation:'sequential',gasWei:String(gasWei),requiredNativeWei:String(native+gasWei),availableNativeWei:String(available),reservedNativeWei:String(options.reservedWei),pairSymbol:input.pairToken,pairDecimals:decimals,requiredPairRaw:String(requiredPair),availablePairRaw:String(pairBalance)});
 const assertFreshFunding=async()=>{
  if((await rpc.block(head.number)).hash!==head.hash)throw new LaunchError('BLOCK_CHANGED','Block changed.');
  if(options.now===undefined&&Date.now()-Number(head.timestamp)*1000>config.maxHeadAgeSeconds*1000)throw new LaunchError('STALE_SIMULATION','Network checks took too long. Prepare again.');
 };
 if(gasWei>LAUNCH_TOTAL_GAS_WEI)throw new LaunchError('GAS_LIMIT','Launch gas exceeds 0.5 USDC.');
 await assertFreshFunding();
 assertLaunchFunding(fundingDetails());
 // Also check the next executable transaction on unmodified chain state. The
 // complete virtual sequence is a funding estimate, never signing evidence.
 if(!unsignedPermit){
  const next=steps[0];let result:Hex,estimate:bigint;
  try{result=await rpc.call(next.call,head.number);estimate=await rpc.estimateGas(next.call,head.number);}catch(error){if(tradeSimulationFailure(error))throw new LaunchError('SIMULATION_REVERTED','The next launch transaction was rejected by the contract.');throw error;}
  if(next.kind==='approval'&&!decodeFunctionResult({abi:approvalAbi,functionName:'approve',data:result}))throw new LaunchError('APPROVAL','Approval simulation failed.');
  if(next.kind==='launch'&&!same(String(decodeFunctionResult({abi:portal9Abi,functionName:'launch',data:result})),token))throw new LaunchError('PREDICTION','Simulated token differs from prediction.');
  if(estimate>BigInt(next.estimatedGas??'0')){gasWei-=BigInt(next.gasWei??'0');const liveGas=gasFor(next.kind,estimate,120n),gas=liveGas>BigInt(next.gas??'0')?liveGas:BigInt(next.gas!);next.estimatedGas=String(estimate);next.gas=String(gas);next.gasWei=String(gas*fees.maxFeePerGas);gasWei+=BigInt(next.gasWei);}
 }
 const setup=steps.length>1||unsignedPermit;
 if(gasWei>LAUNCH_TOTAL_GAS_WEI)throw new LaunchError('GAS_LIMIT','Launch gas exceeds 0.5 USDC.');
 assertLaunchFunding(fundingDetails());
 await assertFreshFunding();
 const createdAt=options.now??Date.now();
 return {version:1,executionEnabled:false,portal:PORTAL9,creator:getAddress(identity.address),fingerprint:launchFingerprint(identity,input),tokenSalt:options.tokenSalt,hookSalt,predictedToken:token,predictedHook:hook,predictedSplitter:escrow,hookInitCodeHash:initHash,rewardConfig:zeroAddress,quote,portal9:t,funding:fundingDetails(),block:String(head.number),blockHash:head.hash,nonce,createdAt,expiresAt:createdAt+LAUNCH_PREVIEW_MS,status:setup?'needs_setup':'simulated',steps,devBuyWei:String(native),availableWei:String(available),gasWei:String(gasWei),requiredWei:String(native+gasWei),...(setup?{setupFundingWei:String(native+gasWei)}:{}),...(options.image?{image:options.image}:{}),maxFeePerGas:String(fees.maxFeePerGas),maxPriorityFeePerGas:String(fees.maxPriorityFeePerGas)};
}
