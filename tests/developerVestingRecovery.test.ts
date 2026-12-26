import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({tx:null as any,read:vi.fn(),prepare:vi.fn(),advance:vi.fn(),release:vi.fn()}));
vi.mock('../lib/otc/repository',()=>({repository:()=>({read:async()=>m.tx,command:async(_name:string,input:Record<string,unknown>)=>(m.tx={...input,status:'prepared'})})}));
vi.mock('../lib/otc/runtime',()=>({prepareCall:m.prepare,advanceTransaction:m.advance}));
vi.mock('../lib/arc/config',async original=>({...await original<typeof import('../lib/arc/config')>(),arcConfigFromEnv:()=>({})}));
vi.mock('../lib/arc/rpc',()=>({createArcRpc:()=>({}),checkArcRpc:async()=>({number:1n})}));
vi.mock('../lib/launches/vesting',async original=>({...await original<typeof import('../lib/launches/vesting')>(),readVestingRelease:m.release}));
import {runVestingRelease} from '../lib/launches/vesting-service';
const wallet='0x1111111111111111111111111111111111111111',token='0x2222222222222222222222222222222222222222';
beforeEach(()=>{vi.clearAllMocks();m.tx=null;m.release.mockResolvedValue({record:{token},terms:{lockId:'18',beneficiary:wallet,releasedBefore:'0'}});m.prepare.mockResolvedValue({unsigned:'unsigned',reserveWei:'1',snapshot:{balanceWei:'100',block:'1'}});m.advance.mockImplementation(async()=>({...m.tx,status:'submitted'}));});
it('retries the identical saved transaction without preparing another release',async()=>{
 const first=await runVestingRelease('1',wallet,'request','18');expect(first.pending).toBe(true);
 m.release.mockRejectedValue(Error('No new preparation allowed'));await runVestingRelease('1',wallet,'request','18');
 expect(m.prepare).toHaveBeenCalledOnce();expect(m.release).toHaveBeenCalledOnce();expect(m.advance.mock.calls[0][0]).toBe(m.advance.mock.calls[1][0]);
});
it('rejects a changed lock or owner and preserves a confirmed release',async()=>{
 await runVestingRelease('1',wallet,'request','18');await expect(runVestingRelease('1',wallet,'request','19')).rejects.toThrow('changed');
 m.tx.status='completed';const count=m.advance.mock.calls.length;expect((await runVestingRelease('1',wallet,'request','18')).ok).toBe(true);expect(m.advance).toHaveBeenCalledTimes(count);
});
