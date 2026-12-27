import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {expandXUrls} from '../convex/xReplies';
import {directPostCommandText} from '../lib/x-direct-post-policy';
import {parseXWalletIntent} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
import {LAUNCH_PAIRS,type LaunchPair} from '../lib/launches/x-pair';
import {decodeFunctionData,toHex,zeroHash} from 'viem';
import {encodePortal9Launch,portal9Abi,portal9Params} from '../lib/launches/portal9';
beforeEach(()=>{m.llm.mockReset();vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Network disabled during command verification');}));});
afterEach(()=>vi.unstubAllGlobals());
async function throughX(text:string){
 let call=0;m.llm.mockImplementation(async()=>JSON.stringify(call++===0?{kind:'command',operation:'launch'}:{kind:'launch',name:'Example',symbol:'EX'}));
 const source=directPostCommandText(expandXUrls({id:'claim-check-fixture',author_id:'1',text}));
 const intent=await parseXWalletIntent(source,true);
 expect(intent,JSON.stringify(intent)).toMatchObject({kind:'command',command:{kind:'launch'}});
 if(intent.kind!=='command'||intent.command.kind!=='launch')throw Error('Launch not recognized');
 const input=launchInputFromXCommand(intent.command,source,'https://pbs.twimg.com/media/example.jpg');
 const pair=input.pairToken??'USDC',asset=LAUNCH_PAIRS[pair];
 const quote={symbol:pair,address:asset.address,decimals:asset.decimals,start:'2500000000',bond:'45000000000',devBuy:input.devBuyUSDC==='0'?'0':String(BigInt(input.devBuyUSDC)*10n**BigInt(asset.decimals)),block:'1'};
 const terms={partsSalt:zeroHash,termsHash:zeroHash,seed:'10000',maxSeed:'10500',launchFee:'0',priceUsd:'1000000000000000000',treasuryBps:3000,deadline:'9999999999',minTokensOut:input.devBuyUSDC==='0'?'0':'1'};
 const creator='0x1111111111111111111111111111111111111111';
 const encoded=decodeFunctionData({abi:portal9Abi,data:encodePortal9Launch(input,creator,toHex(1,{size:32}),toHex(2,{size:32}),quote,terms)}).args![0] as ReturnType<typeof portal9Params>;
 expect(encoded.payout).toMatchObject({mode:0,wallet:creator,split:[]});
 return {input,encoded};
}
it.each(['USDC','ARGUS','EURC','CIRBTC','XAUM','BUSDC-EURC','BUSDC-ARGUS'] as LaunchPair[])('retains the advertised %s pair through X transport and Portal 9 encoding',async pair=>{
 const {input,encoded}=await throughX(`@TheArgosBot launch Example ticker EX; pair with ${pair}; no dev buy`);
 expect(input.pairToken).toBe(pair);expect(encoded.quote.toLowerCase()).toBe(LAUNCH_PAIRS[pair].address);
});
it.each([[1,10],[3.25,5],[10,1]])('retains independent buy %s and sell %s taxes',async(buy,sell)=>{
 const {encoded}=await throughX(`@TheArgosBot launch Example ticker EX; buy tax ${buy}%; sell tax ${sell}%; no dev buy`);
 expect(encoded).toMatchObject({buyTaxBps:buy*100,sellTaxBps:sell*100});
});
it.each([
 ['all creator',[10000,0,0,0]],
 ['half creator, half holders',[5000,0,5000,0]],
 ['25% creator, 25% burn, 25% dividends, 25% liquidity',[2500,2500,2500,2500]],
 ['50% creator, 50% buyback and burn',[5000,5000,0,0]],
] as const)('retains the reward split: %s',async(split,alloc)=>{
 const {encoded}=await throughX(`@TheArgosBot launch Example ticker EX; no dev buy; allocation: ${split}`);
 expect(encoded.alloc).toEqual(alloc);
});
it.each([
 ['buy and lock $25 for 30 days',{lockBps:10000,firstUnlockAfter:2592000,interval:0,count:1}],
 ['buy $25 and lock 50% for 30 days',{lockBps:5000,firstUnlockAfter:2592000,interval:0,count:1}],
 ['buy $25 and vest 50% in 6 releases every 30 days starting after 30 days',{lockBps:5000,firstUnlockAfter:2592000,interval:2592000,count:6}],
] as const)('preserves the opening buy and lock/vesting schedule: %s',async(clause,devLock)=>{
 const {encoded}=await throughX(`@TheArgosBot launch Example ticker EX; ${clause}`);
 expect(encoded).toMatchObject({openingBuyQuote:25000000n,devLock});
});
