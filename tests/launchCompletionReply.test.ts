import {expect,it} from 'vitest';
import {launchCompletionReply} from '../lib/launches/reply';
import {xCommandReply} from '../lib/x-command-workflows';
import {suppressCreationReply} from '../lib/disabled-creation';
import type {LaunchRun} from '../lib/launches/execution-types';
const token='0x2222222222222222222222222222222222222222';
const run={status:'completed',input:{name:'Example @someone',symbol:'EX',pairToken:'USDC',portalVersion:9,devLock:{lockBps:5000}},metadata:{status:'published'},result:{token,developerLock:{id:'123',firstUnlock:'1800000000',interval:2592000,count:6}}} as unknown as LaunchRun;
it('preserves verified token links and exact vesting details through X response normalization',()=>{
 const reply=xCommandReply(launchCompletionReply(run));expect(reply).toContain('50% of opening-buy tokens locked');expect(reply).toContain('6 releases every 30 days');expect(reply).toContain('https://argus.world/token/'+token);expect(reply).not.toContain('@someone');expect(suppressCreationReply(reply)).toBe(false);
});
it('distinguishes confirmed launches from metadata retry or failure',()=>{
 expect(launchCompletionReply({...run,metadata:{status:'pinned',attempts:1}})).toContain('updating on Argus');
 expect(launchCompletionReply({...run,metadata:{status:'pinned',attempts:1}})).toContain('/wallet/launch?draft=');
 expect(launchCompletionReply({...run,metadata:{status:'failed',attempts:12}})).toContain('token is confirmed');
 expect(launchCompletionReply(run)).not.toContain('syncing');
});
it('cannot announce an unverified launch as successful',()=>{
 expect(()=>launchCompletionReply({...run,status:'running'})).toThrow('not verified');expect(()=>launchCompletionReply({...run,result:undefined})).toThrow('not verified');
});
