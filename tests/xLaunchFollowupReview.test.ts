import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import {encodeEventTopics,encodeAbiParameters,parseAbiParameters,type Hex} from 'viem';
const m=vi.hoisted(()=>({llm:vi.fn()}));
vi.mock('../convex/llm',()=>({openRouter:m.llm,isStructuredOutputAvailabilityError:()=>false}));
import {parseXWalletIntent} from '../convex/xWalletIntent';
import {launchInputFromXCommand} from '../lib/launches/x-input';
import {launchFundingFromX} from '../lib/launches/x-funding';
import {VESTING_VAULT,vestingReleaseAmounts} from '../lib/launches/vesting';
import {portal9Abis} from '../lib/launches/portal9';
beforeEach(()=>{m.llm.mockReset();vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Network disabled during audit');}));});
afterEach(()=>vi.unstubAllGlobals());
const image='https://pbs.twimg.com/media/example.jpg';
it.each([
 ['@TheArgosBot launch Example ticker EX; allocation: 50% creator, 50% buyback and burn','Example','EX'],
 ['@TheArgosBot launch Example ticker BUY; no dev buy','Example','BUY'],
 ['@TheArgosBot launch "Buy The Dip" ticker BTD; no dev buy','Buy The Dip','BTD'],
 ['@TheArgosBot launch Buy The Dip ticker BTD; no dev buy','Buy The Dip','BTD'],
 ['@TheArgosBot launch Example ticker BUY; allocation: 50% creator, 50% buyback and burn; no dev buy','Example','BUY'],
])('accepts a valid zero-buy launch without treating names or reward lanes as a purchase: %s',async(text,name,symbol)=>{
 m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValue(JSON.stringify({kind:'launch',name,symbol}));
 const intent=await parseXWalletIntent(text,true);
 expect(intent,JSON.stringify(intent)).toMatchObject({kind:'command',command:{kind:'launch',name,symbol}});
 if(intent.kind==='command'&&intent.command.kind==='launch')expect(launchInputFromXCommand(intent.command,text,image).devBuyUSDC).toBe('0');
});
it('continues rejecting ordinary funding ambiguity rather than accepting a range',()=>{
 expect(()=>launchFundingFromX('@TheArgosBot launch Example ticker EX; dev buy $5-10')).toThrow();
});
it('retains the corrected source-bound purchase when the model substitutes a tax number',async()=>{
 const text='@TheArgosBot launch Example ticker EX; buy tax 10%; dev buy $5';
 m.llm.mockResolvedValueOnce(JSON.stringify({kind:'command',operation:'launch'})).mockResolvedValue(JSON.stringify({kind:'launch',name:'Example',symbol:'EX',devBuy:{amount:'10',unit:'usd'}}));
 const intent=await parseXWalletIntent(text,true);expect(intent).toMatchObject({kind:'command',command:{kind:'launch',devBuy:{amount:'5'}}});
});
it.each([
 '@TheArgosBot launch Example ticker BUY; dev buy $5; allocation: 50% creator, 50% buyback and burn',
 '@TheArgosBot launch Example dev buy 5 USDC ticker EX',
 '@TheArgosBot launch Example ticker EX; allocation: 50% creator, 50% buyback and burn; dev buy $5',
])('does not mask a real purchase while ignoring identifiers and allocation words: %s',text=>expect(launchFundingFromX(text).amount).toBe('5'));
it.each([
 '@TheArgosBot launch Example ticker BUY; dev buy $5; buy $10',
 '@TheArgosBot launch Example ticker BUY; dev buy $5 or $10',
 '@TheArgosBot launch Example ticker BUY; allocation: 50% creator, 50% buyback and burn; dev buy $5-10',
])('still rejects conflicting or ambiguous purchases: %s',text=>expect(()=>launchFundingFromX(text)).toThrow());
it('can reconcile a valid own-wallet receipt even if a permissionless release happened after signing',()=>{
 const token='0x2222222222222222222222222222222222222222',wallet='0x1111111111111111111111111111111111111111';
 const terms={lockId:'42',beneficiary:wallet,releasedBefore:'20'};
 // Fixture: another caller released the next 20 first; this transaction later
 // releases a further vested 20. The canonical event records cumulative 60.
 const log={address:VESTING_VAULT,blockHash:null,blockNumber:null,logIndex:null,transactionHash:null,transactionIndex:null,removed:false,topics:encodeEventTopics({abi:portal9Abis.VestingVault,eventName:'Released',args:{id:42n,token,beneficiary:wallet}}) as [Hex,...Hex[]],data:encodeAbiParameters(parseAbiParameters('uint256,uint256'),[20n,60n])};
 expect(vestingReleaseAmounts(wallet,token,terms,[log])).toEqual([{token,raw:'20'}]);
});
