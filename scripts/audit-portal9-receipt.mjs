// Public historical receipts only; no signer, overrides, approvals or submissions.
import fs from 'node:fs/promises';
import {createPublicClient,http,decodeFunctionData,parseEventLogs,formatUnits,getAbiItem,parseAbi} from 'viem';
import {PORTAL9,portal9Abi,portal9Abis,portal9Addresses,portal9OpeningMinimum} from '../lib/launches/portal9.ts';
import {verifyPortal9Mined} from '../lib/launches/portal9-mined.ts';
import {parseNewLaunchInput} from '../lib/launches/input.ts';
import {LAUNCH_PAIRS} from '../lib/launches/x-pair.ts';
const client=createPublicClient({transport:http('https://rpc.drpc.mainnet.arc.io',{timeout:20000,retryCount:1})});
const head=await client.getBlockNumber(),read=(address,abi,functionName,args=[],blockNumber)=>client.readContract({address,abi,functionName,args,...(blockNumber?{blockNumber}:{})});
const count=await read(portal9Addresses.VestingVault,portal9Abis.VestingVault,'lockCount');
let lock=null;
if(count){lock=await read(portal9Addresses.VestingVault,portal9Abis.VestingVault,'getLock',[count]);if(BigInt(lock.token)===0n)lock=await read(portal9Addresses.VestingVault,portal9Abis.VestingVault,'getLock',[count-1n]);}
const token=process.argv[2]??lock?.token??'0x552D76CD5afbc9aD5F417dC7b31436018729e3E3';
if(!/^0x[a-f0-9]{40}$/i.test(token))throw Error('Supply a public token address.');
let low=30793888n,high=head;
while(high-low>1n){const mid=(low+high)/2n,code=await client.getCode({address:token,blockNumber:mid});if(code&&code!=='0x')high=mid;else low=mid;}
const logs=await client.getLogs({address:PORTAL9,event:getAbiItem({abi:portal9Abi,name:'Launched'}),args:{token},fromBlock:high,toBlock:high});
if(logs.length!==1)throw Error('Expected one canonical launch event.');
const receipt=await client.getTransactionReceipt({hash:logs[0].transactionHash}),tx=await client.getTransaction({hash:receipt.transactionHash});
const decoded=decodeFunctionData({abi:portal9Abi,data:tx.input});
if(decoded.functionName!=='launch')throw Error('Historical sample uses a relayed launch; not a direct launch fixture.');
const p=decoded.args[0],e=logs[0].args,seed=parseEventLogs({abi:portal9Abi,eventName:'SeedBurned',logs:receipt.logs})[0].args;
const pair=Object.entries(LAUNCH_PAIRS).find(([,asset])=>asset.address.toLowerCase()===p.quote.toLowerCase());
if(p.payout.mode!==0||!pair)throw Error('Historical sample is not a supported single-wallet launch.');
const [pairToken,asset]=pair,usd=p.openingBuyQuote*e.quotePriceUsd*1000000n/(10n**BigInt(asset.decimals)*10n**18n);
const input=parseNewLaunchInput({pairToken,name:p.name,symbol:p.symbol,imageURI:'https://pbs.twimg.com/media/example.jpg',buyTaxBps:p.buyTaxBps,sellTaxBps:p.sellTaxBps,creatorBps:p.alloc[0],burnBps:p.alloc[1],dividendBps:p.alloc[2],liquidityBps:p.alloc[3],devBuyUSDC:formatUnits(usd,6),...(p.devLock.lockBps?{devLock:p.devLock}:{})});
const terms={input,preview:{portal:PORTAL9,creator:p.payout.wallet,predictedToken:token,predictedHook:e.hook,predictedSplitter:e.escrow,quote:{address:p.quote,symbol:pairToken,decimals:asset.decimals,devBuy:String(p.openingBuyQuote)},portal9:{partsSalt:p.partsSalt,termsHash:p.expectedTermsHash,seed:String(seed.quoteIn),maxSeed:String(p.maxSeedQuote),launchFee:String(p.maxLaunchFee),priceUsd:String(e.quotePriceUsd),treasuryBps:e.treasuryBps,deadline:String(p.deadline),minTokensOut:String(p.minTokensOut)}}};
let outcome;try{
 outcome={verified:await verifyPortal9Mined(client,p.payout.wallet,receipt,terms)};
 if(p.openingBuyQuote){
  const q0=BigInt(p.quote)<BigInt(token),[tick]=await read(portal9Addresses.LaunchMath,portal9Abis.LaunchMath,'anchorTicks',[2500n*10n**18n,45000n*10n**18n,e.quotePriceUsd,asset.decimals,q0],high);
  const [sqrt,,,liquidity]=await read(portal9Addresses.LaunchMath,portal9Abis.LaunchMath,'seedRange',[q0,tick],high);
  const minimum=portal9OpeningMinimum(sqrt,liquidity,seed.quoteIn,p.openingBuyQuote,p.buyTaxBps,q0),actual=BigInt(outcome.verified.devBuyReceived);
  outcome.minimumOutputCheck={calculatedMinimum:String(minimum),actual:String(actual),passed:actual>=minimum};
  if(actual<minimum)throw Error('Calculated minimum exceeds historical purchase output.');
 }
}catch(error){outcome={error:error.message,creator:p.payout.wallet,openingBuyQuote:String(p.openingBuyQuote),seed,transfers:parseEventLogs({abi:parseAbi(['event Transfer(address indexed from,address indexed to,uint256 value)']),logs:receipt.logs}).filter(l=>l.address.toLowerCase()===p.quote.toLowerCase()).map(l=>l.args)};process.exitCode=1;}
const result={checkedAt:new Date().toISOString(),mode:'read-only historical public receipt, no wallet activity',vaultLockCount:String(count),token,hash:receipt.transactionHash,block:String(high),lockRequested:input.devLock??null,...outcome};
await fs.writeFile(`docs/research/portal9-2026-12-15/historical-receipt${process.argv[2]?'-usdc':''}-check.json`,JSON.stringify(result,(_,v)=>typeof v==='bigint'?String(v):v,2));
console.log(JSON.stringify(result,(_,v)=>typeof v==='bigint'?String(v):v,2));
