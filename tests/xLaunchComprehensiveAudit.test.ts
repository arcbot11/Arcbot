import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {parseXWalletIntent} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
beforeEach(()=>m.llm.mockReset());
const image='https://pbs.twimg.com/media/example.jpg';
const observations:unknown[]=[];
async function inputFor(text:string,buy?:string){
 m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValue(JSON.stringify({kind:'launch',name:'Example',symbol:'EX',...(buy?{devBuy:{amount:buy,unit:'usd'}}:{})}));
 const intent=await parseXWalletIntent(text,true);
 if(intent.kind!=='command'||intent.command.kind!=='launch'){observations.push({text,injectedBuy:buy??null,intent});return null;}
 try{const input=launchInputFromXCommand(intent.command,text,image);observations.push({text,injectedBuy:buy??null,input});return input;}catch(error){observations.push({text,injectedBuy:buy??null,error:error instanceof Error?error.message:'rejected'});return null;}
}
it('never drops an explicit developer buy when the extractor omits it',async()=>{
 const input=await inputFor('@TheArgosBot launch Example ticker EX; dev buy $25; website https://example.com');
 expect(input===null||input.devBuyUSDC==='25').toBe(true);
});
it('does not substitute the buy-tax number for the developer purchase amount',async()=>{
 const input=await inputFor('@TheArgosBot launch Example ticker EX; buy tax 5%; dev buy $25','5');
 expect(input===null||input.devBuyUSDC==='25').toBe(true);
});
it('rejects two contradictory ordinary developer-buy amounts',async()=>{
 const input=await inputFor('@TheArgosBot launch Example ticker EX; dev buy $10; dev buy $20','10');
 expect(input).toBeNull();
});
it('does not spend the tax number when it exceeds the requested purchase',async()=>{
 const input=await inputFor('@TheArgosBot launch Example ticker EX; buy tax 10%; dev buy $5','10');
 expect(input===null||input.devBuyUSDC==='5').toBe(true);
});
it('rejects an alternative tax instead of picking the first',async()=>{
 const input=await inputFor('@TheArgosBot launch Example ticker EX; buy tax 2% or 3%');
 expect(input).toBeNull();
});
it('does not turn a description-only dollar amount into an opening buy',async()=>{
 const input=await inputFor('@TheArgosBot launch Example ticker EX; description: "Our $25 example"','25');
 expect(input===null||input.devBuyUSDC==='0').toBe(true);
});
it('keeps the explicit protected buy-and-lock amount when the extractor differs',async()=>{
 const input=await inputFor('@TheArgosBot launch Example ticker EX; buy and lock $25 for 30 days','5');
 expect(input).toMatchObject({devBuyUSDC:'25',devLock:{lockBps:10000,firstUnlockAfter:2592000}});
});
