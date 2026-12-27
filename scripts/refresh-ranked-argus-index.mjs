// Public market discovery and pinned, read-only chain verification. No signer.
// Run with the repository TypeScript loader; --write appends verified additions.
import fs from 'node:fs/promises';
import { getAddress, parseAbi } from 'viem';
import { chainClient } from '../lib/otc/runtime.ts';
import { arcConfigFromEnv } from '../lib/arc/config.ts';
import { createArcRpc, checkArcRpc } from '../lib/arc/rpc.ts';
import { discoverArgusPool } from '../lib/arc/argus-discovery.ts';
import { isTokenIndexExcluded } from '../lib/token-index-exclusions.ts';
import { canIndexArcToken, isArcUsdcSymbol } from '../lib/arc/token-catalog.ts';
import { screenArgusPool } from './lib/argus-index-screen.mjs';

const source='https://argus.world/api/board?filter=trending&sort=marketCap&direction=desc&page=1&pageSize=100';
const at=new Date().toISOString(), path='lib/arc/token-catalog.json';
const original=await fs.readFile(path,'utf8'), old=JSON.parse(original);
const excluded=new Set(JSON.parse(await fs.readFile('lib/arc/excluded-catalog-addresses.json','utf8')));
const normalize=s=>s.trim().normalize('NFKC').toUpperCase();
const known=new Set(old.map(t=>t.address)), symbols=new Set(old.map(t=>normalize(t.symbol)));
async function json(url){
 for(let attempt=0;;attempt++){
  try{const r=await fetch(url,{signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw Error(`Public market API HTTP ${r.status}`);return await r.json();
  }catch(error){if(attempt===2)throw error;}
 }
}
let board=await json(source);
if(board.stale)board=await json(source);
if(board.strategy!=='ranked'||board.page!==1||board.pageSize!==100||board.rankOffset!==0
 ||!Array.isArray(board.tokens)||board.tokens.length!==Math.min(100,board.total)
 ||!Number.isFinite(board.updatedAt)||Math.abs(Date.now()-board.updatedAt)>15*60*1000
 ||board.tokens.some((t,i)=>!Number.isFinite(t.marketCap)||t.marketCap<0||(i>0&&t.marketCap>board.tokens[i-1].marketCap)))throw Error('Invalid or outdated market-cap ranking');
const config=arcConfigFromEnv(), baseRpc=createArcRpc(config), head=await checkArcRpc(baseRpc,config), c=chainClient(5042);
// Cache immutable reads only for this pinned block, reducing repeated portal checks.
const cache=new Map();
const memo=(key,fn)=>{if(!cache.has(key))cache.set(key,fn());return cache.get(key);};
const rpc={...baseRpc,
 code:(a,b)=>memo(`code:${a.toLowerCase()}:${b}`,()=>baseRpc.code(a,b)),
 call:(t,b)=>memo(`call:${JSON.stringify(t,(_,v)=>typeof v==='bigint'?v.toString():v)}:${b}`,()=>baseRpc.call(t,b)),
};
const report={at,source,sourceUpdatedAt:new Date(board.updatedAt).toISOString(),sourceStale:board.stale,
 coverage:'First 100 tokens from the current Argus market-cap board; existing ticker mappings retained. Not an exhaustive chain scan.',
 block:String(head.number),blockHash:head.hash,previousCatalogCount:old.length,
 screen:{minVolume24hUsd:1000,minLiquidityUsd:500,minTrades:10,minVolumeToMarketCap:0.01},
 added:[],verifiedMarkets:[],skipped:[],failed:[]};
const abi=parseAbi(['function name() view returns(string)','function symbol() view returns(string)','function decimals() view returns(uint8)']);
for(const [i,t] of board.tokens.entries()){
 const address=t.address?.toLowerCase(),rank=i+1;
 const skip=reason=>report.skipped.push({address,symbol:t.symbol,rank,reason});
 if(!/^0x[0-9a-f]{40}$/.test(address??''))throw Error('Malformed ranked token address');
 if(known.has(address)){skip('already indexed');continue;}
 if(excluded.has(address)||isTokenIndexExcluded(address)){skip('excluded address');continue;}
 if(isArcUsdcSymbol(t.symbol)){skip('reserved canonical USDC ticker');continue;}
 if(symbols.has(normalize(t.symbol))){skip('existing ticker mapping preserved');continue;}
 if(![t.marketCap,t.volume24h,t.liquidityUsd].every(Number.isFinite)||t.marketCap<=0||t.volume24h<1000||t.liquidityUsd<500||t.volume24h/t.marketCap<.01){skip('below market screen or missing USD metrics');continue;}
 try{
  const token=getAddress(address);
  const metadata=await Promise.all(['name','symbol','decimals'].map(functionName=>c.readContract({address:token,abi,functionName,blockNumber:head.number})));
  const [name,rawSymbol,decimals]=metadata,symbol=normalize(rawSymbol);
  if(typeof name!=='string'||!name.trim()||name.length>200||/[\u0000-\u001f\u007f<>]/.test(name)
   ||!symbol||symbol.length>32||/[\u0000-\u001f\u007f<>]/.test(symbol)||symbol!==normalize(t.symbol)
   ||!Number.isInteger(decimals)||decimals<0||decimals>36||!canIndexArcToken(address,symbol)
   ||isArcUsdcSymbol(symbol)||symbols.has(symbol)||!(await rpc.code(token,head.number))?.replace(/^0x$/,''))throw Error('On-chain token metadata rejected');
  const found=await discoverArgusPool(token,rpc,head.number);
  if(!found)throw Error('Argus launch identity unavailable');
  const trades=await json(`https://argus.world/api/tokens/${address}/trades?page=1&pageSize=10&includeSync=1`);
  const items=trades.data?.items,cutoff=Date.now()-24*60*60*1000;
  if(!trades.sync?.warm||trades.sync.error||!Array.isArray(items))throw Error('Recent trade index unavailable');
  // The board trades field is lifetime activity. Count timestamped recent rows instead.
  const recent=new Set(items.filter(x=>typeof x.id==='string'&&Number.isFinite(Date.parse(x.timestamp))
   &&Date.parse(x.timestamp)>=cutoff&&Date.parse(x.timestamp)<=Date.now()+5000&&Number.isFinite(x.amountUsd)&&x.amountUsd>0).map(x=>x.id));
  const metrics=screenArgusPool({usdAnchored:Number.isFinite(t.quoteUsd)&&t.quoteUsd>0,
   marketCapUsd:t.marketCap,volume24hUsd:t.volume24h,liquidityUsd:t.liquidityUsd,swaps24h:recent.size,address:found.poolId});
  if(!metrics){skip('fewer than ten recent priced trades or unknown USD quote');continue;}
  const row={chainId:5042,address,symbol,name,decimals,marketCapUsd:metrics.marketCapUsd,snapshotAt:at,argus:true,portal:found.portal,poolId:found.poolId};
  report.added.push(row);symbols.add(symbol);known.add(address);
  report.verifiedMarkets.push({address,rank,...metrics,portal:found.portal,hook:found.hook,poolId:found.poolId,
   quote:found.pool.currency0.toLowerCase()===address?found.pool.currency1:found.pool.currency0,
   recentTradeEvidence:items.map(x=>({id:x.id,timestamp:x.timestamp})),tradeSync:trades.sync});
  console.log(JSON.stringify({verified:symbol,rank}));
 }catch(error){report.failed.push({address,symbol:t.symbol,rank,reason:String(error.message).slice(0,300)});}
}
if((await rpc.block(head.number)).hash!==head.hash)throw Error('Pinned index block changed');
if(await fs.readFile(path,'utf8')!==original)throw Error('Catalog changed during refresh');
const next=[...old,...report.added];report.catalogCount=next.length;report.argusCount=next.filter(t=>t.argus).length;
await fs.writeFile('.deployment-private/ranked-argus-board.json',JSON.stringify(board,null,2)+'\n');
await fs.writeFile('.deployment-private/ranked-argus-index-preview.json',JSON.stringify(next,null,2)+'\n');
const written=process.argv.includes('--write');
if(written){
 if(report.failed.length)throw Error('Resolve verification failures before writing; rerun without --write for evidence');
 await fs.writeFile(path+'.next',JSON.stringify(next,null,2)+'\n');await fs.rename(path+'.next',path);
 await fs.writeFile(`docs/research/argus-index-additions-${at.slice(0,10)}.json`,JSON.stringify(report,null,2)+'\n');
}
await fs.writeFile('.deployment-private/ranked-argus-index-report.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({added:report.added.map(t=>t.symbol),catalogCount:next.length,failed:report.failed,written}));
