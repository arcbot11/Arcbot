// Read-only virtual RPC execution. An ephemeral disposable TEST key signs only the
// test wallet's EIP-3009 data. No operator signature, broadcast, real approval or
// state override. Funding and all execution exist only in discarded virtual state.
import fs from 'node:fs/promises';
import {createPublicClient,http,toHex,keccak256,encodeFunctionData,decodeFunctionResult,parseAbi} from 'viem';
import {privateKeyToAccount,generatePrivateKey} from 'viem/accounts';
import {prepareLaunch} from '../lib/launches/prepare.ts';
import {parseNewLaunchInput} from '../lib/launches/input.ts';
import {PORTAL9,PORTAL9_MAX_GAS,portal9Abis,portal9Addresses,portal9Params,encodePortal9Launch} from '../lib/launches/portal9.ts';
import {checkedPortal9Authorization} from '../lib/launches/portal9-authorization.ts';
import {verifyPortal9Mined} from '../lib/launches/portal9-mined.ts';
import {LAUNCH_TOTAL_GAS_WEI} from '../lib/launches/policy.ts';

const url='https://rpc.drpc.mainnet.arc.io';
const c=createPublicClient({transport:http(url,{timeout:30000,retryCount:1})});
const donor='0x7d381D70e3Cc6532Fd5546e5439bC3D5CeCD28DC';
const test=privateKeyToAccount(generatePrivateKey()); // Memory only; never stored, printed or funded on chain.
if(await c.getCode({address:test.address}))throw Error('Disposable test address unexpectedly has code.');
const head=await c.getBlock(),config={rpcUrl:url,rpcFallbackUrls:[],readOnlyRpcUrls:[],checkpointNumber:head.number,checkpointHash:head.hash,maxHeadAgeSeconds:120,maxGas:5000000n,maxFeePerGas:100000000000n};
const rpc={chainId:()=>c.getChainId(),block:async(number)=>{const b=await c.getBlock(number===undefined?{blockTag:'latest'}:{blockNumber:number});return {number:b.number,hash:b.hash,timestamp:b.timestamp};},code:(address,blockNumber)=>c.getCode({address,blockNumber}),balance:(address,blockNumber)=>c.getBalance({address,blockNumber}),nonce:(address,pending)=>c.getTransactionCount({address,blockTag:pending?'pending':'latest'}),fees:()=>c.estimateFeesPerGas(),decimals:(address,blockNumber)=>c.readContract({address,abi:portal9Abis.Token,functionName:'decimals',blockNumber}),tokenBalance:async()=>{throw Error('Unexpected non-USDC funding');},call:async(tx,blockNumber)=>(await c.call({account:tx.from,to:tx.to,data:tx.data,value:tx.value,blockNumber})).data??'0x',estimateGas:(tx,blockNumber)=>c.estimateGas({account:tx.from,to:tx.to,data:tx.data,value:tx.value,blockNumber})};
const key=(address,name,args=[])=>JSON.stringify([address.toLowerCase(),name,args],(_,v)=>typeof v==='bigint'?String(v):v);
const cases=[];
for(const spec of [
 {name:'zero-buy direct'},
 {name:'partial installment direct',lock:true,snipes:true},
 {name:'zero-buy signed USDC',signed:true},
 {name:'partial installment signed USDC',signed:true,lock:true,snipes:true},
 {name:'2-percent capped signed USDC',signed:true,percentage:200},
]){
 const account=spec.signed?test.address:donor,locked=!!spec.lock;
 let measuredGas;
 try{
  const input=parseNewLaunchInput({name:'Argos Simulation',symbol:'SIMCHECK',imageURI:'https://pbs.twimg.com/media/example.jpg',devBuyUSDC:spec.percentage?'100':locked?'0.01':'0',...(spec.percentage?{supplyBuyBps:spec.percentage}:{}),...(spec.snipes?{snipeList:[donor]}:{}),...(locked?{devLock:{lockBps:5000,firstUnlockAfter:2592000,interval:2592000,count:6}}:{})});
  // The unsigned preflight reflects the 106-USDC funding call placed first in
  // this simulation. Production uses the real wallet balance, without overrides.
  const virtualRpc=spec.signed?{...rpc,balance:async()=>106n*10n**18n}:rpc;
  const p=await prepareLaunch({identity:{owner:'1',address:account},input,tokenSalt:keccak256(toHex('virtual-only:'+Date.now()+':'+spec.name)),rpc:virtualRpc,config,reservedWei:0n,activeTransaction:false,preferUsdcAuthorization:!!spec.signed});
  let signature;
  if(spec.signed){
   const typed=await checkedPortal9Authorization(rpc,BigInt(p.block),input,account,p.tokenSalt,p.hookSalt,p.quote,p.portal9);
   signature=await test.signTypedData(typed);
   await checkedPortal9Authorization(rpc,BigInt(p.block),input,account,p.tokenSalt,p.hookSalt,p.quote,p.portal9,signature);
   p.steps[0].call.data=encodePortal9Launch(input,account,p.tokenSalt,p.hookSalt,p.quote,p.portal9,signature);
  }
  const blockNumber=BigInt(p.block),reads=[];
  const add=(address,abi,functionName,args=[])=>reads.push({address,abi,functionName,args});
  add(PORTAL9,portal9Abis.Portal,'poolManager');
  add(PORTAL9,portal9Abis.Portal,'launches',[p.predictedToken]);
  add(PORTAL9,portal9Abis.Portal,'isPortal9Launch',[p.predictedToken]);
  add(portal9Addresses.CreatorRegistry,portal9Abis.CreatorRegistry,'configOf',[p.predictedToken]);
  for(const name of ['token','portal','quote'])add(p.predictedSplitter,portal9Abis.Escrow,name);
  for(const name of ['token','quote','escrow'])add(p.predictedHook,portal9Abis.TaxHook,name);
  if(spec.snipes){add(p.predictedHook,portal9Abis.TaxHook,'snipeListBound');add(p.predictedHook,portal9Abis.TaxHook,'snipeListed',[donor]);}
  add(p.predictedToken,portal9Abis.Token,'totalSupply');
  if(locked){
   const count=await c.readContract({address:portal9Addresses.VestingVault,abi:portal9Abis.VestingVault,functionName:'lockCount',blockNumber});
   add(portal9Addresses.VestingVault,portal9Abis.VestingVault,'getLock',[count+1n]);
  }
  const funding=spec.signed?[{from:'0x8366a39CC670B4001A1121B8F6A443A643e40951',to:'0x3600000000000000000000000000000000000000',data:encodeFunctionData({abi:parseAbi(['function transfer(address,uint256) returns(bool)']),functionName:'transfer',args:[account,106000000n]}),value:'0x0',gas:toHex(500000n)}]:[];
  const transactions=[...funding,...p.steps.map(s=>({from:account,to:s.call.to,data:s.call.data,value:'0x0',gas:toHex(s.kind==='launch'?PORTAL9_MAX_GAS:5000000n)}))];
  const readCalls=reads.map(r=>({from:account,to:r.address,data:encodeFunctionData({abi:r.abi,functionName:r.functionName,args:r.args}),value:'0x0',gas:'0x1e8480'}));
  const blocks=await c.request({method:'eth_simulateV1',params:[{blockStateCalls:[{calls:[...transactions,...readCalls]}],validation:false,traceTransfers:false},toHex(blockNumber)]});
  const virtual=blocks[0],calls=virtual.calls;
  for(let i=0;i<calls.length;i++)if(calls[i].status!=='0x1')throw Error('Virtual call '+i+' failed: '+JSON.stringify(calls[i].error??calls[i]));
  const values=new Map(reads.map((r,i)=>[key(r.address,r.functionName,r.args),decodeFunctionResult({abi:r.abi,functionName:r.functionName,data:calls[transactions.length+i].returnData})]));
  const simulatedClient={readContract:async r=>{const k=key(r.address,r.functionName,r.args);if(!values.has(k))throw Error('Missing simulated read '+k);return values.get(k);},getBlock:async()=>({timestamp:BigInt(virtual.timestamp)})};
  const launchIndex=funding.length+p.steps.findIndex(s=>s.kind==='launch'),launch=calls[launchIndex];
  const returned=decodeFunctionResult({abi:portal9Abis.Portal,functionName:'launch',data:launch.returnData});
  if(returned.toLowerCase()!==p.predictedToken.toLowerCase())throw Error('Simulated token prediction mismatch.');
  const receipt={transactionHash:virtual.transactions[launchIndex],blockNumber:BigInt(virtual.number),logs:launch.logs};
  const result=await verifyPortal9Mined(simulatedClient,account,receipt,{input,preview:p,kind:'launch'});
  const gas=BigInt(launch.gasUsed),buffered=(gas*120n+99n)/100n;
  measuredGas={launchGasUsed:String(gas),bufferedLaunchGas:String(buffered),rpcMaximumUsedGas:String(BigInt(launch.maxUsedGas??launch.gasUsed))};
  if(buffered>PORTAL9_MAX_GAS)throw Error('Simulated launch exceeds buffered gas cap.');
  const maximumGasWei=p.steps.reduce((n,_,i)=>n+(BigInt(calls[funding.length+i].maxUsedGas??calls[funding.length+i].gasUsed)*120n+99n)/100n*BigInt(p.maxFeePerGas),0n);
  if(maximumGasWei>LAUNCH_TOTAL_GAS_WEI)throw Error('Simulated setup and launch exceed the 0.5-USDC gas allowance.');
  cases.push({name:spec.name,locked,passed:true,parentBlock:String(blockNumber),simulatedBlock:String(virtual.number),steps:p.steps.map((s,i)=>({kind:s.kind,status:calls[funding.length+i].status,gasUsed:String(BigInt(calls[funding.length+i].gasUsed))})),launchGasUsed:String(gas),bufferedLaunchGas:String(buffered),maximumGasWei:String(maximumGasWei),verified:{token:result.token,creator:result.creator,quoteSpent:result.quoteSpent,seedQuoteSpent:result.seedQuoteSpent,devBuyReceived:result.devBuyReceived,developerLock:result.developerLock??null},note:'Virtual state and transaction identifiers are not on-chain transactions.'});
 }catch(error){cases.push({name:spec.name,locked,passed:false,...measuredGas,error:error.shortMessage??error.message});}
}
const result={checkedAt:new Date().toISOString(),rpc:url,mode:'eth_simulateV1 only; virtual funding/approvals/launches/reads discarded; ephemeral disposable test key only; no operator signatures, broadcasts, real approvals or state overrides',cases};
await fs.writeFile('docs/research/argus-launch-refresh-2026-12-26/sequential-simulation.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
if(cases.some(c=>!c.passed))process.exitCode=1;
