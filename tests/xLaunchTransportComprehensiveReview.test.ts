import {beforeEach,afterEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {expandXUrls} from '../convex/xReplies';
import {directPostCommandText} from '../lib/x-direct-post-policy';
import {parseXWalletIntent} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
const text='@TheArgosBot launch Example ticker EX\ndescription: A community token\nbuy and lock $25 for 30 days\nbuy tax 5%\nallocation: 50% creator, 50% buyback and burn';
beforeEach(()=>{m.llm.mockReset();vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Network disabled during review');}));});
afterEach(()=>vi.unstubAllGlobals());
it.each([false,true])('preserves multiline purchase, lock and allocation authority through X transport normalization: %s',async transport=>{
  m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValue(JSON.stringify({kind:'launch',name:'Example',symbol:'EX',devBuy:{amount:'25',unit:'usd'}}));
  const source=transport?directPostCommandText(expandXUrls({id:'review-fixture',author_id:'1',text})):directPostCommandText(text);
  const intent=await parseXWalletIntent(source,true);
  expect(intent,JSON.stringify(intent)).toMatchObject({kind:'command',command:{kind:'launch'}});
  if(intent.kind==='command'&&intent.command.kind==='launch'){
    const input=launchInputFromXCommand(intent.command,source,'https://pbs.twimg.com/media/example.jpg');
    expect(input,JSON.stringify(input)).toMatchObject({devBuyUSDC:'25',buyTaxBps:500,creatorBps:5000,burnBps:5000,devLock:{lockBps:10000,firstUnlockAfter:2592000}});
  }
});
