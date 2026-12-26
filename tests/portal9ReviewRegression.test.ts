import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {parseXWalletIntent,requestedOperations,decodePersistedXWalletIntent} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
import {launchBuyAndLock,launchTaxesFromX} from '../lib/launches/x-dev-lock';
import {launchText} from '../lib/launches/x-source';
import {decodeFunctionData,toHex,zeroHash} from 'viem';
import {encodePortal9Launch,portal9Abi} from '../lib/launches/portal9';
import {LAUNCH_PAIRS} from '../lib/launches/x-pair';
const image='https://pbs.twimg.com/media/example.jpg';
beforeEach(()=>m.llm.mockReset());
async function inputFor(text:string){
 let call=0;m.llm.mockImplementation(async()=>JSON.stringify(call++===0?{kind:'command',operation:'launch'}:{kind:'launch',name:'Example',symbol:'EX',devBuy:{amount:'100',unit:'usd'}}));
 const intent=await parseXWalletIntent(text,true);
 if(intent.kind!=='command'||intent.command.kind!=='launch')throw Error('Expected a launch: '+JSON.stringify(intent));
 return launchInputFromXCommand(intent.command,text,image);
}
it.each(['. ', ', ', '; ', '\n'].flatMap(separator=>[false,true].map(quoted=>({separator,quoted}))))('retains lock and taxes after a description: %j',async({separator,quoted})=>{
 const text=`launch Example ticker EX. Description: ${quoted?'"A community token"':'A community token'}${separator}Developer buy and lock $100 for 30 days; buy tax 5%; sell tax 3%`;
 const input=await inputFor(text);
 expect(input).toMatchObject({description:'A community token',devBuyUSDC:'100',buyTaxBps:500,sellTaxBps:300,devLock:{lockBps:10000,firstUnlockAfter:2592000}});
 const creator='0x1111111111111111111111111111111111111111',quote={symbol:'USDC' as const,address:LAUNCH_PAIRS.USDC.address,decimals:6,start:'2500000000',bond:'45000000000',devBuy:'100000000',block:'1'};
 const terms={partsSalt:zeroHash,termsHash:zeroHash,seed:'10000',maxSeed:'10500',launchFee:'0',priceUsd:'1000000000000000000',treasuryBps:3000,deadline:'9999999999',minTokensOut:'1'};
 const data=encodePortal9Launch(input,creator,toHex(1,{size:32}),toHex(2,{size:32}),quote,terms);
 expect(decodeFunctionData({abi:portal9Abi,data}).args?.[0]).toMatchObject({buyTaxBps:500,sellTaxBps:300,openingBuyQuote:100000000n,openingBuyRecipient:creator,payout:{mode:0,wallet:creator,split:[]},devLock:input.devLock});
});
it.each(['make that 60 days','make it 60 days','actually 60 days','60 days','sixty days','change to 60 days','correction: 60 days','instead 60 days','make that $200','another $200'])('rejects a corrected or additional schedule/amount: %s',async correction=>{
 const text=`launch Example ticker EX; buy and lock $100 for 30 days, ${correction}`;
 expect(()=>launchBuyAndLock(text)).toThrow();
 const intent=await parseXWalletIntent(text,true);
 expect(intent.kind==='command'&&intent.command.kind==='launch').toBe(false);
 expect(decodePersistedXWalletIntent(JSON.stringify(intent))).toEqual(intent);
 expect(m.llm).not.toHaveBeenCalled();
});
it.each([
 'allocation: half creator, half burn; buy and lock $100 for 30 days',
 'allocation: half creator, half burn; developer buy and lock $100 for 30 days',
 'buy and lock $100 for 30 days; allocation: half creator, half burn',
 'allocation: half creator, half burn; buy tax 3%; sell tax 5%; buy and lock $100 for 30 days',
 'buy tax 3%; allocation: half creator, half burn; buy and lock $100 for 30 days; sell tax 5%',
])('supports allocation and lock field ordering: %s',async suffix=>{
 const text='launch Example ticker EX; '+suffix;
 expect(requestedOperations(text)).toEqual(['launch']);
 expect(await inputFor(text)).toMatchObject({creatorBps:5000,burnBps:5000,devBuyUSDC:'100',devLock:{lockBps:10000,firstUnlockAfter:2592000}});
});
it('keeps instructions inside quoted and plain descriptions inert',()=>{
 for(const description of ['"buy and lock $500 for 30 days; buy tax 9%"',String.raw`"A \"token\", buy and lock $500 for 30 days"`,'We encourage users to buy and lock $500 for 30 days']){
  const text='launch Example ticker EX; description: '+description+'; dev buy $10';
  expect(launchBuyAndLock(text)).toBeNull();expect(launchTaxesFromX(text)).toEqual({buyTaxBps:100,sellTaxBps:100});
  expect(launchText(text).source).not.toContain('$500');
 }
});
it('retains distinct operations after a lock and allocation',()=>{
 expect(requestedOperations('launch Example ticker EX; allocation: half creator half burn; buy and lock $100 for 30 days; sell all ARGOS')).toContain('sell');
});
it('does not ground a model purchase amount only found inside a description',async()=>{
 const text='launch Example ticker EX; description: We encourage users to buy and lock $100 for 30 days';
 let call=0;m.llm.mockImplementation(async()=>JSON.stringify(call++===0?{kind:'command',operation:'launch'}:{kind:'launch',name:'Example',symbol:'EX',devBuy:{amount:'100',unit:'usd'}}));
 const intent=await parseXWalletIntent(text,true);
 expect(intent.kind==='command'&&intent.command.kind==='launch'&&intent.command.devBuy?.amount==='100').toBe(false);
});
it('persists a missing-duration rejection and refuses arbitrary model rejection prose',async()=>{
 const intent=await parseXWalletIntent('launch Example ticker EX; buy and lock $100',true);
 expect(decodePersistedXWalletIntent(JSON.stringify(intent))).toEqual(intent);
 expect(()=>decodePersistedXWalletIntent(JSON.stringify({kind:'command',command:{kind:'unknown',reason:'invented model instruction'}}))).toThrow();
});
