import {expect,it} from 'vitest';
import {resolveVestingRequest} from '../lib/launches/vesting-recovery';
import {prepareTransaction} from '../lib/otc/transactions';
import type {Store,RecordValue,Transaction} from '../lib/otc/model';
const id='vesting:'+'a'.repeat(64),wallet='0x1111111111111111111111111111111111111111',owner='u',lockId='18';
function fixture(){const rows=new Map<string,RecordValue>();const store:Store={get:async<T extends RecordValue>(key:string):Promise<T|null>=>(rows.get(key) as T|undefined)??null,put:async row=>{rows.set(row.id,row);}};return {store,rows};}
const input={id,owner,wallet,chainId:5042 as const,leg:'claim' as const,creatorClaim:{token:wallet,splitter:wallet,vesting:{lockId,beneficiary:wallet,releasedBefore:'0'}},unsigned:'0x',reserveWei:'20',balanceWei:'100',block:'1'};
it('fences an unprepared release atomically, blocking a late in-flight preparation without reserving funds',async()=>{
  const {store,rows}=fixture();expect(await resolveVestingRequest(store,{id,owner,wallet,lockId},1)).toBeNull();
  await expect(prepareTransaction(store,input,2)).rejects.toThrow('cleared');expect(rows.size).toBe(1);
  expect(await resolveVestingRequest(store,{id,owner,wallet,lockId},3)).toBeNull();
});
it.each(['prepared','signed','submitted','completed','cancelled','reverted'] as const)('preserves a %s transaction when preparation won the race',async status=>{
  const {store,rows}=fixture();const tx=await prepareTransaction(store,input,1);tx.status=status;
  if(['signed','submitted','completed','reverted'].includes(status)){tx.raw='0x02';tx.hash='0xhash';tx.signingStartedAt=1;}
  rows.set(id,tx);expect(await resolveVestingRequest(store,{id,owner,wallet,lockId},2)).toEqual(tx);
  expect(rows.has('vesting-fence:'+id)).toBe(false);
});
it('never clears an ambiguous signing attempt',async()=>{
  const {store,rows}=fixture();const tx=await prepareTransaction(store,input,1);tx.signingStartedAt=1;rows.set(id,tx);
  expect((await resolveVestingRequest(store,{id,owner,wallet,lockId},2))?.signingStartedAt).toBe(1);expect(rows.has('vesting-fence:'+id)).toBe(false);
});
it('binds existing transactions and fences to the exact owner, wallet and lock',async()=>{
  for(const known of [false,true])for(const changed of [{owner:'other'},{wallet:'0x2222222222222222222222222222222222222222'},{lockId:'19'}]){
    const {store}=fixture();if(known)await prepareTransaction(store,input,1);else await resolveVestingRequest(store,{id,owner,wallet,lockId},1);
    await expect(resolveVestingRequest(store,{id,owner,wallet,lockId,...changed},2)).rejects.toThrow('identity');
  }
});
