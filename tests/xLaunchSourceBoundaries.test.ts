import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {expandXUrls} from '../convex/xReplies';
import {directPostCommandText} from '../lib/x-direct-post-policy';
import {parseXWalletIntent,decodePersistedXWalletIntent,requestedOperations} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
import {launchFundingFromX} from '../lib/launches/x-funding';
import {maskLaunchSpan} from '../lib/launches/x-source';
import {encodePortal9Launch,portal9Abi} from '../lib/launches/portal9';
import {LAUNCH_PAIRS} from '../lib/launches/x-pair';
import {decodeFunctionData,getAddress,toHex,zeroHash} from 'viem';
const image='https://pbs.twimg.com/media/example.jpg';
beforeEach(()=>{m.llm.mockReset();vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No network in launch source regressions');}));});
afterEach(()=>vi.unstubAllGlobals());
async function parse(text:string,name='Example',symbol='EX'){
 let calls=0;
 m.llm.mockImplementation(async()=>JSON.stringify(calls++===0?{kind:'command',operation:'launch'}:{kind:'launch',name,symbol,devBuy:{amount:'999',unit:'usd'}}));
 const source=directPostCommandText(expandXUrls({id:'source-boundaries',author_id:'1',text}));
 const parsed=await parseXWalletIntent(source,true);
 return {source,intent:decodePersistedXWalletIntent(JSON.stringify(parsed))};
}
async function launch(text:string,name='Example',symbol='EX'){
 const {source,intent}=await parse(text,name,symbol);
 expect(intent,JSON.stringify(intent)).toMatchObject({kind:'command',command:{kind:'launch',name,symbol}});
 if(intent.kind!=='command'||intent.command.kind!=='launch')throw Error('Expected a grounded launch');
 // The same source is persisted on the wallet request and used again at execution.
 const stored=JSON.parse(JSON.stringify({text:source,imageURI:image}));
 const input=launchInputFromXCommand(intent.command,stored.text,stored.imageURI);
 const creator='0x1111111111111111111111111111111111111111';
 const asset=LAUNCH_PAIRS[input.pairToken];
 const quote={symbol:input.pairToken,address:asset.address,decimals:asset.decimals,start:'2500000000',bond:'45000000000',devBuy:String(BigInt(input.devBuyUSDC)*10n**BigInt(asset.decimals)),block:'1'};
 const terms={partsSalt:zeroHash,termsHash:zeroHash,seed:'10000',maxSeed:'10500',launchFee:'0',priceUsd:'1000000000000000000',treasuryBps:3000,deadline:'9999999999',minTokensOut:input.devBuyUSDC==='0'?'0':'1'};
 const params=decodeFunctionData({abi:portal9Abi,data:encodePortal9Launch(input,creator,toHex(1,{size:32}),toHex(2,{size:32}),quote,terms)}).args![0];
 return {source,input,params};
}
it.each(['\n','\r\n','\r','\u0085','\u2028','\u2029'])('preserves authoritative fields through X transport and encoding with line separator %j',async separator=>{
 const text=['@TheArgosBot launch Example ticker EX','description: A community token','buy and lock $25 for 30 days','buy tax 5%','sell tax 3%','allocation: 50% creator, 50% buyback and burn'].join(separator);
 const {source,input,params}=await launch(text);
 expect(source).toContain('description: A community token\nbuy and lock');
 expect(input).toMatchObject({description:'A community token',devBuyUSDC:'25',devLock:{lockBps:10000,firstUnlockAfter:2592000}});
 expect(params).toMatchObject({openingBuyQuote:25000000n,buyTaxBps:500,sellTaxBps:300,alloc:[5000,5000,0,0],devLock:{lockBps:10000,firstUnlockAfter:2592000}});
});
it.each(['; ','\n',', ','. ',' and '])('keeps USDC purchases independent of allocation ordering using separator %j',async separator=>{
 for(const fields of [
  ['buy 25 USDC','allocation: 50% creator, 50% buyback and burn'],
  ['allocation: 50% creator, 50% buyback and burn','buy 25 USDC'],
  ['buy tax 5%','buy 25 USDC','allocation: 50% creator, 50% buyback and burn','sell tax 3%'],
 ]){
  const {params}=await launch('@TheArgosBot launch Example ticker EX; '+fields.join(separator));
  expect(params).toMatchObject({openingBuyQuote:25000000n,alloc:[5000,5000,0,0]});
 }
});
it.each(['$25, allocation: half creator half holders','25 USDC, allocation: half creator half holders','$1,000; allocation: half creator half holders','1,000 USDC; allocation: half creator half holders'])('distinguishes numeric grouping from field separators: %s',suffix=>{
 expect(launchFundingFromX('launch Example ticker EX; buy '+suffix).amount).toBe(suffix.includes('1,000')?'1000':'25');
});
it.each([
 ['buy 25 USDC and buy tax 5%',{buyTaxBps:500}],
 ['buy 25 USDC and sell tax 3%',{sellTaxBps:300}],
 ['buy tax 5% and buy 25 USDC',{buyTaxBps:500}],
 ['buy 25 USDC and pair with ARGUS',{quote:getAddress(LAUNCH_PAIRS.ARGUS.address)}],
 ['buy 25 USDC and description: "buy $999 later"',{}],
] as const)('retains ordinary purchases followed by a validated launch clause: %s',async(suffix,expected)=>{
 const {input,params}=await launch('@TheArgosBot launch Example ticker EX; '+suffix);
 expect(input.devBuyUSDC).toBe('25');expect(params).toMatchObject(expected);
});
it.each(['LOCK','VEST','BUY','SELL','SEND','BURN','UNLOCK','IF','NEVER'])('keeps ticker %s inert before advanced lock validation',async symbol=>{
 for(const clause of ['buy $25 and lock 50% for 30 days','buy $25 and vest 50% in 6 releases every 30 days starting after 30 days']){
  const {params}=await launch(`@TheArgosBot launch Example ticker ${symbol}; ${clause}`,'Example',symbol);
  expect(params).toMatchObject({symbol,openingBuyQuote:25000000n,devLock:{lockBps:5000,firstUnlockAfter:2592000}});
 }
});
it.each(['Lock Token','Vest Token','Buy The Dip'])('keeps explicit name %s inert while retaining its real purchase',async name=>{
 const {params}=await launch(`@TheArgosBot launch ${name} ticker EX; buy $25 and lock 50% for 30 days`,name);
 expect(params).toMatchObject({name,openingBuyQuote:25000000n,devLock:{lockBps:5000}});
});
it.each([
 'description: "buy $999 and lock 100% for 30 days; allocation: all burn"; no dev buy',
 'description: Buy and lock $999 for 30 days\nno dev buy',
 'description: "Example \\"buy $999\\" token"; no dev buy',
])('never treats descriptive instructions as purchase authority: %s',async suffix=>{
 const {input,params}=await launch('@TheArgosBot launch Example ticker EX; '+suffix);
 expect(input.devLock).toBeUndefined();expect(params).toMatchObject({openingBuyQuote:0n,alloc:[10000,0,0,0],buyTaxBps:100});
});
it.each([
 'buy 25 USDC; buy 10 USDC',
 'no dev buy; buy $25 and lock 50% for 30 days',
 'buy 25 USDC of ARGOS',
 'allocation: half creator, half burn; buy $25 of ARGOS',
 'buy $25 and lock 50% for 30 days; buy $10 of ARGOS',
 'buy 25 USDC; sell all ARGOS',
 'buy $25 and vest 50% in 6 releases every 30 days starting after 30 days; send all ARGOS to @other',
 'buy $25 and lock 50% for 30 days; actually 60 days',
 'buy $25 and lock 50% for 30 days; lock 25% for 90 days',
 'buy 25 USDC; if price falls',
 'buy -25 USDC',
 'buy 25 USDC to @other',
 'buy 25 USDC and',
 'dev buy $25-50',
 'dev buy $25 or $50',
 'dev buy $25,0000',
])('rejects conflicting financial instructions or a separate operation: %s',async suffix=>{
 const {intent}=await parse('@TheArgosBot launch Example ticker EX; '+suffix);
 expect(intent.kind==='command'&&intent.command.kind==='launch',JSON.stringify(intent)).toBe(false);
});
it('does not hide a financial instruction placed before the ticker',()=>{
 const text='@TheArgosBot launch Example dev buy 25 USDC ticker LOCK';
 expect(launchFundingFromX(text).amount).toBe('25');
 expect(()=>launchFundingFromX(text+'; buy $10')).toThrow();
});
it('retains independent operations after validated launch clauses',()=>{
 expect(requestedOperations('launch Example ticker EX; buy $25 and lock 50% for 30 days; sell all ARGOS')).toContain('sell');
 expect(requestedOperations('launch Example ticker EX; allocation: all creator; buy $10 of ARGOS')).toContain('buy');
});
it('removes only attachment transport metadata and preserves real URL field boundaries',()=>{
 const source=expandXUrls({id:'attachment',author_id:'1',text:'@TheArgosBot launch Example ticker EX\ndescription: A token\nwebsite: https://t.co/site\nbuy 25 USDC\nhttps://t.co/photo',attachments:{media_keys:['photo']},entities:{urls:[{url:'https://t.co/site',expanded_url:'https://example.org'},{url:'https://t.co/photo',expanded_url:'https://x.com/user/status/123/photo/1'}]}});
 expect(source).toContain('website: https://example.org\nbuy 25 USDC');
 expect(source).not.toContain('t.co');expect(source).not.toContain('/photo/1');
});
it('keeps source offsets and line separators when masking a span',()=>{
 const text='A😀\nB\r\nC\u2028D';const masked=maskLaunchSpan(text,1,text.length-1);
 expect(masked.length).toBe(text.length);expect(masked).toBe('A  \n \r\n \u2028D');
});
