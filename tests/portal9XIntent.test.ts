import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {parseXWalletIntent,requestedOperations} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
beforeEach(()=>m.llm.mockReset());
const image='https://pbs.twimg.com/media/example.jpg';
it.each(['30 days','1 month','2 weeks'])('routes a launch and atomic locked purchase through the X pipeline: %s',async duration=>{
 const text=`@TheArgosBot launch Example Token ticker EXAMPLE, buy and lock $100 for ${duration}`;
 m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValueOnce(JSON.stringify({kind:'launch',name:'Example Token',symbol:'EXAMPLE',devBuy:{amount:'999',unit:'usd'}}));
 expect(requestedOperations(text)).toEqual(['launch']);
 const intent=await parseXWalletIntent(text,true);
 expect(intent).toMatchObject({kind:'command',command:{kind:'launch',devBuy:{amount:'100',unit:'usd'}}});
 if(intent.kind!=='command'||intent.command.kind!=='launch')throw Error('Launch not recognized');
 expect(launchInputFromXCommand(intent.command,text,image)).toMatchObject({portalVersion:9,devBuyUSDC:'100',devLock:{lockBps:10000,firstUnlockAfter:(duration==='2 weeks'?14:30)*86400,interval:0,count:1}});
});
it('never silently launches an unlocked buy when a lock has no duration',async()=>{
 const text='@TheArgosBot launch Example Token ticker EXAMPLE, buy and lock $100';
 m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValue(JSON.stringify({kind:'launch',name:'Example Token',symbol:'EXAMPLE',devBuy:{amount:'100',unit:'usd'}}));
 const intent=await parseXWalletIntent(text,true);
 expect(intent.kind==='command'&&intent.command.kind==='launch').toBe(false);
});
it('does not infer a developer lock from model metadata or descriptive text',()=>{
 const input=launchInputFromXCommand({kind:'launch',name:'Example',symbol:'EX',devBuy:{amount:'10',unit:'usd'},devLock:{lockBps:10000}} as never,'launch Example ticker EX; description: buy and lock $100 for 30 days',image);
 expect(input.devLock).toBeUndefined();expect(input.devBuyUSDC).toBe('10');
});
it('does not hide a separate operation after the lock clause',()=>{
 const text='launch Example ticker EX, buy and lock $100 for 30 days; sell all ARGOS';
 expect(requestedOperations(text)).toContain('sell');expect(requestedOperations(text)).toContain('launch');
 const quoted='launch "A Much Longer Quoted Example Token" ticker EX, buy and lock $100 for 30 days; sell all ARGOS';
 expect(requestedOperations(quoted)).toContain('sell');expect(requestedOperations(quoted)).toContain('launch');
 expect(requestedOperations('launch "A Quoted Example Token" ticker EX, buy and lock $100 for 30 days')).toEqual(['launch']);
});
it('keeps explicit launch taxes out of trade detection',async()=>{
 const text='@TheArgosBot launch Example ticker EX; buy tax 3%; sell tax 5%; buy and lock $100 for 30 days';
 m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValueOnce(JSON.stringify({kind:'launch',name:'Example',symbol:'EX',devBuy:{amount:'100',unit:'usd'}}));
 expect(requestedOperations(text)).toEqual(['launch']);
 const intent=await parseXWalletIntent(text,true);
 expect(intent).toMatchObject({kind:'command',command:{kind:'launch'}});
 if(intent.kind!=='command'||intent.command.kind!=='launch')throw Error('Launch not recognized');
 expect(launchInputFromXCommand(intent.command,text,image)).toMatchObject({buyTaxBps:300,sellTaxBps:500,devBuyUSDC:'100',devLock:{lockBps:10000}});
});
