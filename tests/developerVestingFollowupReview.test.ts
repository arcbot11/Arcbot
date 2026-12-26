import {beforeEach,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({prepare:vi.fn(),read:vi.fn(async()=>null),advance:vi.fn(),release:vi.fn()}));
vi.mock('../lib/otc/repository',()=>({repository:()=>({read:m.read,command:m.prepare})}));
vi.mock('../lib/otc/runtime',()=>({prepareCall:m.prepare,advanceTransaction:m.advance}));
vi.mock('../lib/arc/config',async original=>({...await original<typeof import('../lib/arc/config')>(),arcConfigFromEnv:()=>({})}));
vi.mock('../lib/arc/rpc',()=>({createArcRpc:()=>({}),checkArcRpc:async()=>({number:1n})}));
vi.mock('../lib/otc/http',async original=>({...await original<typeof import('../lib/otc/http')>(),websiteSession:async()=>({owner:'1',walletAddress:'0x1111111111111111111111111111111111111111'})}));
vi.mock('../lib/launches/vesting',async original=>({...await original<typeof import('../lib/launches/vesting')>(),readVestingRelease:m.release}));
import {VestingError} from '../lib/launches/vesting';
import {POST} from '../app/api/wallet/locks/route';
beforeEach(()=>vi.resetAllMocks());
it('reproduces a definitive stale-lock rejection before any journal or transaction preparation',async()=>{
  m.release.mockRejectedValue(new VestingError('No tokens from this lock are available to release yet.'));
  const response=await POST(new NextRequest('https://example.com/api/wallet/locks',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:'11111111-1111-4111-8111-111111111111',lockId:'18'})}));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ok:false,error:'No tokens from this lock are available to release yet.'});
  expect(m.prepare).not.toHaveBeenCalled();expect(m.advance).not.toHaveBeenCalled();
});
it('resolves a missing saved request without signing and returns a terminal result the UI can clear',async()=>{
  m.prepare.mockResolvedValue(null);
  const response=await POST(new NextRequest('https://example.com/api/wallet/locks',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'resolve',requestId:'11111111-1111-4111-8111-111111111111',lockId:'18'})}));
  expect(response.status).toBe(200);expect(await response.json()).toMatchObject({status:'cancelled',pending:false,ok:false});
  expect(m.prepare).toHaveBeenCalledWith('vesting_resolve',expect.objectContaining({owner:'1',wallet:'0x1111111111111111111111111111111111111111',lockId:'18'}));
  expect(m.advance).not.toHaveBeenCalled();expect(m.release).not.toHaveBeenCalled();
});
it('keeps an ambiguous signing request pending and does not advance it from the status-only route',async()=>{
  m.prepare.mockResolvedValue({id:'saved',status:'prepared',signingStartedAt:1});
  const response=await POST(new NextRequest('https://example.com/api/wallet/locks',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'resolve',requestId:'11111111-1111-4111-8111-111111111111',lockId:'18'})}));
  expect(await response.json()).toMatchObject({status:'prepared',pending:true,ok:false});expect(m.advance).not.toHaveBeenCalled();expect(m.release).not.toHaveBeenCalled();
});
