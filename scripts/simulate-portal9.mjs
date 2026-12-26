// Read-only sequential RPC simulation. No signer, secrets, broadcasts, state
// overrides or real approvals. All simulated state is discarded by the RPC.
import fs from 'node:fs/promises';
import {createPublicClient,http,toHex,keccak256,encodeFunctionData,decodeFunctionResult} from 'viem';
import {prepareLaunch} from '../lib/launches/prepare.ts';
import {parseNewLaunchInput} from '../lib/launches/input.ts';
import {PORTAL9,PORTAL9_MAX_GAS,portal9Abis,portal9Addresses} from '../lib/launches/portal9.ts';
import {verifyPortal9Mined} from '../lib/launches/portal9-mined.ts';
import {LAUNCH_TOTAL_GAS_WEI} from '../lib/launches/policy.ts';

const url='https://rpc.drpc.mainnet.arc.io';
const c=createPublicClient({transport:http(url,{timeout:30000,retryCount:1})});
const account='0x7d381D70e3Cc6532Fd5546e5439bC3D5CeCD28DC';
const head=await c.getBlock(),config={rpcUrl:url,rpcFallbackUrls:[],readOnlyRpcUrls:[],checkpointNumber:head.number,checkpointHash:head.hash,maxHeadAgeSeconds:120,maxGas:5000000n,maxFeePerGas:100000000000n};
const rpc={chainId:()=>c.getChainId(),block:async(number)=>{const b=await c.getBlock(number===undefined?{blockTag:'latest'}:{blockNumber:number});return {number:b.number,hash:b.hash,timestamp:b.timestamp};},code:(address,blockNumber)=>c.getCode({address,blockNumber}),balance:(address,blockNumber)=>c.getBalance({address,blockNumber}),nonce:(address,pending)=>c.getTransactionCount({address,blockTag:pending?'pending':'latest'}),fees:()=>c.estimateFeesPerGas(),decimals:(address,blockNumber)=>c.readContract({address,abi:portal9Abis.Token,functionName:'decimals',blockNumber}),tokenBalance:async()=>{throw Error('Unexpected non-USDC funding');},call:async(tx,blockNumber)=>(await c.call({account:tx.from,to:tx.to,data:tx.data,value:tx.value,blockNumber})).data??'0x',estimateGas:(tx,blockNumber)=>c.estimateGas({account:tx.from,to:tx.to,data:tx.data,value:tx.value,blockNumber})};
const key=(address,name,args=[])=>JSON.stringify([address.toLowerCase(),name,args],(_,v)=>typeof v==='bigint'?String(v):v);
const cases=[];
for(const locked of [false,true]){
 let measuredGas;
 try{
  const input=parseNewLaunchInput({name:'Argos Simulation',symbol:'SIMCHECK',imageURI:'https://pbs.twimg.com/media/example.jpg',devBuyUSDC:locked?'0.01':'0',...(locked?{devLock:{lockBps:10000,firstUnlockAfter:2592000,interval:0,count:1}}:{})});
  const p=await prepareLaunch({identity:{owner:'1',address:account},input,tokenSalt:keccak256(toHex('virtual-only:'+Date.now()+':'+locked)),rpc,config,reservedWei:0n,activeTransaction:false});
  const blockNumber=BigInt(p.block),reads=[];
  const add=(address,abi,functionName,args=[])=>reads.push({address,abi,functionName,args});
  add(PORTAL9,portal9Abis.Portal,'poolManager');
  add(PORTAL9,portal9Abis.Portal,'launches',[p.predictedToken]);
  add(PORTAL9,portal9Abis.Portal,'isPortal9Launch',[p.predictedToken]);
  add(portal9Addresses.CreatorRegistry,portal9Abis.CreatorRegistry,'configOf',[p.predictedToken]);
  for(const name of ['token','portal','quote'])add(p.predictedSplitter,portal9Abis.Escrow,name);
  for(const name of ['token','quote','escrow'])add(p.predictedHook,portal9Abis.TaxHook,name);
  add(p.predictedToken,portal9Abis.Token,'totalSupply');
  if(locked){
   const count=await c.readContract({address:portal9Addresses.VestingVault,abi:portal9Abis.VestingVault,functionName:'lockCount',blockNumber});
   add(portal9Addresses.VestingVault,portal9Abis.VestingVault,'getLock',[count+1n]);
  }
  const transactions=p.steps.map(s=>({from:account,to:s.call.to,data:s.call.data,value:'0x0',gas:toHex(s.kind==='launch'?PORTAL9_MAX_GAS:5000000n)}));
  const readCalls=reads.map(r=>({from:account,to:r.address,data:encodeFunctionData({abi:r.abi,functionName:r.functionName,args:r.args}),value:'0x0',gas:'0x1e8480'}));
  const blocks=await c.request({method:'eth_simulateV1',params:[{blockStateCalls:[{calls:[...transactions,...readCalls]}],validation:false,traceTransfers:false},toHex(blockNumber)]});
  const virtual=blocks[0],calls=virtual.calls;
  for(let i=0;i<calls.length;i++)if(calls[i].status!=='0x1')throw Error('Virtual call '+i+' failed: '+JSON.stringify(calls[i].error??calls[i]));
  const values=new Map(reads.map((r,i)=>[key(r.address,r.functionName,r.args),decodeFunctionResult({abi:r.abi,functionName:r.functionName,data:calls[transactions.length+i].returnData})]));
  const simulatedClient={readContract:async r=>{const k=key(r.address,r.functionName,r.args);if(!values.has(k))throw Error('Missing simulated read '+k);return values.get(k);},getBlock:async()=>({timestamp:BigInt(virtual.timestamp)})};
  const launchIndex=p.steps.findIndex(s=>s.kind==='launch'),launch=calls[launchIndex];
  const returned=decodeFunctionResult({abi:portal9Abis.Portal,functionName:'launch',data:launch.returnData});
  if(returned.toLowerCase()!==p.predictedToken.toLowerCase())throw Error('Simulated token prediction mismatch.');
  const receipt={transactionHash:virtual.transactions[launchIndex],blockNumber:BigInt(virtual.number),logs:launch.logs};
  const result=await verifyPortal9Mined(simulatedClient,account,receipt,{input,preview:p,kind:'launch'});
  const gas=BigInt(launch.gasUsed),buffered=(gas*120n+99n)/100n;
  measuredGas={launchGasUsed:String(gas),bufferedLaunchGas:String(buffered),rpcMaximumUsedGas:String(BigInt(launch.maxUsedGas??launch.gasUsed))};
  if(buffered>PORTAL9_MAX_GAS)throw Error('Simulated launch exceeds buffered gas cap.');
  const maximumGasWei=transactions.reduce((n,_,i)=>n+(BigInt(calls[i].maxUsedGas??calls[i].gasUsed)*120n+99n)/100n*BigInt(p.maxFeePerGas),0n);
  if(maximumGasWei>LAUNCH_TOTAL_GAS_WEI)throw Error('Simulated setup and launch exceed the 0.5-USDC gas allowance.');
  cases.push({locked,passed:true,parentBlock:String(blockNumber),simulatedBlock:String(virtual.number),steps:p.steps.map((s,i)=>({kind:s.kind,status:calls[i].status,gasUsed:String(BigInt(calls[i].gasUsed))})),launchGasUsed:String(gas),bufferedLaunchGas:String(buffered),maximumGasWei:String(maximumGasWei),verified:{token:result.token,creator:result.creator,quoteSpent:result.quoteSpent,seedQuoteSpent:result.seedQuoteSpent,devBuyReceived:result.devBuyReceived,developerLock:result.developerLock??null},note:'Virtual state and transaction identifiers are not on-chain transactions.'});
 }catch(error){cases.push({locked,passed:false,...measuredGas,error:error.shortMessage??error.message});}
}
const result={checkedAt:new Date().toISOString(),rpc:url,mode:'eth_simulateV1 only; virtual approvals/launches/reads discarded; no signing, broadcasts, real approvals or state overrides',cases};
await fs.writeFile('docs/research/portal9-2026-12-15/sequential-simulation.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
if(cases.some(c=>!c.passed))process.exitCode=1;
