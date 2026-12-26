// Public, read-only preparation checks. No signer, secrets, broadcast or wallet funding.
import fs from 'node:fs/promises';
import {createPublicClient,http,toHex,keccak256} from 'viem';
import {prepareLaunch} from '../lib/launches/prepare.ts';
import {parseNewLaunchInput} from '../lib/launches/input.ts';
const c=createPublicClient({transport:http('https://rpc.drpc.mainnet.arc.io',{timeout:15000,retryCount:1})});
const head=await c.getBlock(),config={rpcUrl:'https://rpc.drpc.mainnet.arc.io',rpcFallbackUrls:[],readOnlyRpcUrls:[],checkpointNumber:head.number,checkpointHash:head.hash,maxHeadAgeSeconds:120,maxGas:5000000n,maxFeePerGas:100000000000n};
const account='0x7d381D70e3Cc6532Fd5546e5439bC3D5CeCD28DC';
const rpc={chainId:()=>c.getChainId(),block:async(number)=>{const b=await c.getBlock(number===undefined?{blockTag:'latest'}:{blockNumber:number});return {number:b.number,hash:b.hash,timestamp:b.timestamp};},code:(address,blockNumber)=>c.getCode({address,blockNumber}),balance:(address,blockNumber)=>c.getBalance({address,blockNumber}),nonce:(address,pending)=>c.getTransactionCount({address,blockTag:pending?'pending':'latest'}),fees:()=>c.estimateFeesPerGas(),decimals:async(address,blockNumber)=>c.readContract({address,abi:[{type:'function',name:'decimals',stateMutability:'view',inputs:[],outputs:[{type:'uint8'}]}],functionName:'decimals',blockNumber}),tokenBalance:async()=>{throw Error('Unexpected non-USDC balance read');},call:async(tx,blockNumber)=>(await c.call({account:tx.from,to:tx.to,data:tx.data,value:tx.value,blockNumber})).data??'0x',estimateGas:(tx,blockNumber)=>c.estimateGas({account:tx.from,to:tx.to,data:tx.data,value:tx.value,blockNumber})};
const results=[];
for(const lock of [false,true]){
 const input=parseNewLaunchInput({name:'Argos Readonly Check',symbol:'READCHECK',imageURI:'https://pbs.twimg.com/media/example.jpg',devBuyUSDC:lock?'0.01':'0',...(lock?{devLock:{lockBps:10000,firstUnlockAfter:604800,interval:0,count:1}}:{})});
 try{const p=await prepareLaunch({identity:{owner:'1',address:account},input,tokenSalt:keccak256(toHex('readonly:'+Date.now()+':'+lock)),rpc,config,reservedWei:0n,activeTransaction:false});results.push({lock,status:p.status,portal:p.portal,predictedToken:p.predictedToken,predictedHook:p.predictedHook,terms:p.portal9,steps:p.steps.map(s=>({kind:s.kind,to:s.call.to,gas:s.gas})),requiredWei:p.requiredWei,setupFundingWei:p.setupFundingWei});}
 catch(e){results.push({lock,error:e.code??e.name,message:e.shortMessage??e.message});}
}
const result={checkedAt:new Date().toISOString(),mode:'read-only: no signatures, submissions, state overrides or funds moved',rpc:config.rpcUrl,block:String(head.number),results};
await fs.mkdir('docs/research/portal9-2026-12-15',{recursive:true});await fs.writeFile('docs/research/portal9-2026-12-15/implementation-preflight.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
if(results.some(r=>r.error))process.exitCode=1;
