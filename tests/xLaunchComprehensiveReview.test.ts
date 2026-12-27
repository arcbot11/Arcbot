import {beforeEach,afterEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {parseXWalletIntent} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
beforeEach(()=>{m.llm.mockReset();vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Network disabled in review tests');}));});
afterEach(()=>vi.unstubAllGlobals());
const image='https://pbs.twimg.com/media/example.jpg';
it.each([
 ['allocation followed by a USDC-denominated buy','@TheArgosBot launch Example ticker EX; allocation: 50% creator, 50% buyback and burn; buy 25 USDC','EX','25'],
 ['allocation followed by a dollar buy','@TheArgosBot launch Example ticker EX; allocation: 50% creator, 50% buyback and burn; buy $25','EX','25'],
 ['USDC buy followed by allocation','@TheArgosBot launch Example ticker EX; buy 25 USDC; allocation: 50% creator, 50% buyback and burn','EX','25'],
 ['partial lock with an action-word ticker','@TheArgosBot launch Example ticker LOCK; buy $25 and lock 50% for 30 days','LOCK','25'],
 ['partial lock control','@TheArgosBot launch Example ticker EX; buy $25 and lock 50% for 30 days','EX','25'],
 ['installment vesting with an action-word ticker','@TheArgosBot launch Example ticker VEST; buy $25 and vest 50% in 6 releases every 30 days starting after 30 days','VEST','25'],
 ['zero purchase control','@TheArgosBot launch Example ticker EX; no dev buy','EX','0'],
 ['quoted descriptive purchase does not authorize funds','@TheArgosBot launch Example ticker EX; description: "buy $500 tomorrow"; no dev buy','EX','0'],
])('accepts supported settings without changing purchase authority: %s',async(_label,text,symbol,amount)=>{
  m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValue(JSON.stringify({kind:'launch',name:'Example',symbol}));
  const intent=await parseXWalletIntent(text,true);
  expect(intent,JSON.stringify(intent)).toMatchObject({kind:'command',command:{kind:'launch',name:'Example',symbol}});
  if(intent.kind==='command'&&intent.command.kind==='launch')expect(launchInputFromXCommand(intent.command,text,image).devBuyUSDC).toBe(amount);
});
it.each([
 '@TheArgosBot launch Example ticker BUY; dev buy $5; dev buy $10',
 '@TheArgosBot launch Example ticker EX; no dev buy; buy $25',
 '@TheArgosBot launch Example ticker EX; dev buy $5 to $10',
 '@TheArgosBot launch Example ticker EX; buy $25 and lock 50% for 30 days; buy $10',
])('rejects conflicting financial authority: %s',async text=>{
  m.llm.mockResolvedValue(JSON.stringify({kind:'launch',name:'Example',symbol:'EX',devBuy:{amount:'5',unit:'usd'}}));
  const result=await parseXWalletIntent(text,true);expect(result.kind==='command'&&result.command.kind==='launch').toBe(false);
});
