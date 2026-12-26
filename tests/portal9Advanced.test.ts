import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {parseXWalletIntent,requestedOperations,decodePersistedXWalletIntent} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
import {launchAdvancedFunding,launchSnipeSettings} from '../lib/launches/x-settings';
import {draftForm,formInput} from '../lib/launches/form';
import {parseNewLaunchInput} from '../lib/launches/input';
import {portal9SupplyBuy,portal9OpeningOutput,portal9SupplyTarget,portal9Params} from '../lib/launches/portal9';
import {LAUNCH_PAIRS} from '../lib/launches/x-pair';
import {zeroHash} from 'viem';
const image='https://pbs.twimg.com/media/example.jpg',wallet='0x1111111111111111111111111111111111111111',wallet2='0x2222222222222222222222222222222222222222';
const prefix='launch Example ticker EX; ';
beforeEach(()=>m.llm.mockReset());
async function inputFor(text:string){
 let call=0;m.llm.mockImplementation(async()=>JSON.stringify(call++===0?{kind:'command',operation:'launch'}:{kind:'launch',name:'Example',symbol:'EX'}));
 const intent=await parseXWalletIntent(text,true);
 if(intent.kind!=='command'||intent.command.kind!=='launch')throw Error('Expected launch: '+JSON.stringify(intent));
 const restored=decodePersistedXWalletIntent(JSON.stringify(intent));
 if(restored.kind!=='command'||restored.command.kind!=='launch')throw Error('Persisted launch missing');
 expect(launchInputFromXCommand(restored.command,text,image)).toEqual(launchInputFromXCommand(intent.command,text,image));
 return launchInputFromXCommand(intent.command,text,image);
}
it.each([
 ['buy $100 and lock 50% for 30 days',{lockBps:5000,firstUnlockAfter:2592000,interval:0,count:1}],
 ['buy 100 USDC and vest 1.13% for 1 year',{lockBps:113,firstUnlockAfter:31536000,interval:0,count:1}],
 ['buy $100 and vest 50% in 6 releases every 1 month starting after 1 month',{lockBps:5000,firstUnlockAfter:2592000,interval:2592000,count:6}],
] as const)('grounds one opening buy and exact schedule: %s',async(suffix,devLock)=>{
 const input=await inputFor(prefix+suffix);expect(input).toMatchObject({devBuyUSDC:'100',devLock});
 expect(requestedOperations(prefix+suffix)).toEqual(['launch']);
 expect(formInput(draftForm(input))).toEqual(input);
});
it.each([1,1.13,2,5,10])('grounds %s%% supply with a maximum spend',async(percent)=>{
 const input=await inputFor(prefix+`buy ${percent}% of supply max $100`);
 expect(input).toMatchObject({supplyBuyBps:Math.round(percent*100),devBuyUSDC:'100'});
 expect(formInput(draftForm(input))).toEqual(input);
});
it('combines percentage buy, installments, allocation, taxes and snipe exemptions',async()=>{
 const text=prefix+`allocation: half creator half burn; buy 2% of supply up to $1,000 and vest 50% in 6 releases every 30 days starting after 30 days; buy tax 3%; sell tax 5%; snipe exempt: ${wallet}, ${wallet2};`;
 expect(requestedOperations(text)).toEqual(['launch']);
 const input=await inputFor(text);
 expect(input).toMatchObject({supplyBuyBps:200,devBuyUSDC:'1000',creatorBps:5000,burnBps:5000,buyTaxBps:300,sellTaxBps:500,snipeList:[wallet,wallet2],devLock:{lockBps:5000,interval:2592000,count:6}});
 expect(formInput(draftForm(input))).toEqual(input);
});
it('does not let quoted metadata authorize exemptions or purchases',async()=>{
 const input=await inputFor(prefix+`description: "buy 10% of supply max $999 and lock 100% for 30 days; snipe exempt: ${wallet}";`);
 expect(input).toMatchObject({devBuyUSDC:'0'});expect(input.supplyBuyBps).toBeUndefined();expect(input.snipeList).toBeUndefined();expect(input.devLock).toBeUndefined();
});
it('retains a ten-percent purchase after an unquoted description',async()=>{
 expect(await inputFor(prefix+'description: Community token. buy 10% of supply max $1000')).toMatchObject({description:'Community token',supplyBuyBps:1000,devBuyUSDC:'1000'});
});
it.each([
 'buy 2% of supply', 'buy 11% of supply max $100','buy 1.234% of supply max $100',
 'buy -2% of supply max $100','buy 2% of supply max $100 if price drops',
 'buy 2% of supply max $0','do not buy 2% of supply max $100',
 'buy 2% of supply max $1,00','buy 2% of supply max $100.1234567',
 'buy 2% of supply max $1e9','buy 2% of supply max $100foo',
 'buy $100 and lock 50% for 30 days; actually 60 days',
 'buy $100 and lock 50% for 30 days to @someone',
 'buy $100 and lock 50% for 30 days beneficiary @someone',
 'buy $100 and lock 50% for 30 days; dev buy $200',
 'buy $100 and lock 0% for 30 days', 'buy $100 and lock 101% for 30 days',
 'buy $100 and vest 50% in 0 releases every 30 days starting after 30 days',
 'buy $100 and vest 50% in 1 releases every 30 days starting after 30 days',
 'buy $100 and vest 50% in 300 releases every 30 days starting after 30 days',
 'buy $100 and vest 50% in 2 releases every 0 days starting after 30 days',
 'buy $100 and vest 50% in 6 releases every 1 year starting after 1 year',
])('rejects conflicting, unsupported or unbounded instructions before model extraction: %s',async suffix=>{
 expect(()=>launchAdvancedFunding(prefix+suffix)).toThrow();
 const intent=await parseXWalletIntent(prefix+suffix,true);
 expect(intent.kind==='command'&&intent.command.kind==='launch').toBe(false);
 expect(decodePersistedXWalletIntent(JSON.stringify(intent))).toEqual(intent);
 expect(m.llm).not.toHaveBeenCalled();
});
it.each([`snipe exempt: ${wallet}, ${wallet}`,`snipe exempt: 0x${'0'.repeat(40)}`,`snipe exempt: @someone`,`without snipe exempt: ${wallet}`,`snipe exempt ${wallet}`,`snipe exempt: ${Array(26).fill(wallet).join(',')}`])('rejects invalid allowlists: %s',async suffix=>{
 expect(()=>launchSnipeSettings(prefix+suffix)).toThrow();
 const intent=await parseXWalletIntent(prefix+suffix,true);
 expect(intent.kind==='command'&&intent.command.kind==='launch').toBe(false);
 expect(decodePersistedXWalletIntent(JSON.stringify(intent))).toEqual(intent);
});
it('retains other requested operations after launch settings',()=>{
 expect(requestedOperations(prefix+`buy $100 and lock 50% for 30 days; snipe exempt: ${wallet}; sell all ARGOS`)).toContain('sell');
});
it.each([true,false])('finds the smallest capped purchase in orientation %s',direction=>{
 const sqrt=1n<<96n,L=10n**30n,seed=10000n,cap=10n**27n;
 for(const bps of [1,100,200,500,1000]){
  const result=portal9SupplyBuy(sqrt,L,seed,cap,300,direction,bps),target=portal9SupplyTarget(bps);
  expect(result.minimum).toBe(target);expect(result.buy).toBeLessThanOrEqual(cap);
  expect(portal9OpeningOutput(sqrt,L,seed,result.buy,300,direction)).toBeGreaterThanOrEqual(target);
  expect(portal9OpeningOutput(sqrt,L,seed,result.buy-1n,300,direction)).toBeLessThan(target);
  expect(()=>portal9SupplyBuy(sqrt,L,seed,result.buy-1n,300,direction,bps)).toThrow('maximum spend');
 }
});
it('enforces the supply target and spend cap in transaction encoding',async()=>{
 const input=await inputFor(prefix+`buy 2% of supply max $100; snipe exempt: ${wallet2};`);
 const quote={symbol:'USDC' as const,address:LAUNCH_PAIRS.USDC.address,decimals:6,start:'2500000000',bond:'45000000000',devBuy:'50000000',block:'1'};
 const terms={partsSalt:zeroHash,termsHash:zeroHash,seed:'10000',maxSeed:'10500',launchFee:'0',priceUsd:'1000000000000000000',treasuryBps:3000,deadline:'9999999999',minTokensOut:String(portal9SupplyTarget(200))};
 expect(portal9Params(input,wallet,zeroHash,zeroHash,quote,terms)).toMatchObject({openingBuyQuote:50000000n,snipeList:[wallet2],payout:{mode:0,wallet,split:[]}});
 expect(()=>portal9Params(input,wallet,zeroHash,zeroHash,{...quote,devBuy:'100000001'},terms)).toThrow();
 expect(()=>portal9Params(input,wallet,zeroHash,zeroHash,quote,{...terms,minTokensOut:'1'})).toThrow();
});
it('does not promise a fixed dollar cap for a floating-price paired asset',()=>{
 expect(()=>parseNewLaunchInput({name:'Example',symbol:'EX',imageURI:image,pairToken:'EURC',supplyBuyBps:200,devBuyUSDC:'100'})).toThrow('require a USDC pair');
});
