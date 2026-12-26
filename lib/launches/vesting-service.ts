import { createHash } from 'node:crypto';
import { getAddress, type Address } from 'viem';
import { arcConfigFromEnv } from '../arc/config';
import { checkArcRpc, createArcRpc } from '../arc/rpc';
import { repository } from '../otc/repository';
import { prepareCall, advanceTransaction } from '../otc/runtime';
import type { Transaction } from '../otc/model';
import { isTokenIndexExcluded } from '../token-index-exclusions';
import { PORTAL9, portal9Abi, portal9Abis, read9 } from './portal9';
import { VESTING_VAULT, verifyVestingVault, assertVestingBeneficiary, readVestingRelease, vestingReleaseCall, VestingError, type VestingRecord } from './vesting';

export async function walletVestingLocks(wallet:Address,offset=0){
  const config=arcConfigFromEnv(),rpc=createArcRpc(config),head=await checkArcRpc(rpc,config);
  await verifyVestingVault(rpc,head.number);
  const [ids,records,total]=await read9<readonly [bigint[],VestingRecord[],bigint]>(rpc,head.number,VESTING_VAULT,portal9Abis.VestingVault,'locksOf',[wallet,BigInt(offset),25n]);
  if(ids.length!==records.length||ids.length>25)throw new VestingError('Lock data could not be verified.');
  const locks=(await Promise.all(records.map(async(record,i)=>{
    assertVestingBeneficiary(wallet,record);if(isTokenIndexExcluded(record.token)||!await read9<boolean>(rpc,head.number,PORTAL9,portal9Abi,'isPortal9Launch',[record.token]))return null;
    const releasable=await read9<bigint>(rpc,head.number,VESTING_VAULT,portal9Abis.VestingVault,'releasable',[ids[i]]);
    return {id:String(ids[i]),token:record.token,amount:String(record.amount),released:String(record.released),releasable:String(releasable),firstUnlock:Number(record.firstUnlock),interval:record.interval,count:record.count};
  }))).filter(r=>r!==null);
  if((await rpc.block(head.number)).hash!==head.hash)throw new VestingError('Lock observation changed. Refresh the page.');
  return {wallet,locks,nextOffset:BigInt(offset+ids.length)<total?offset+ids.length:null,blockNumber:String(head.number)};
}
export const vestingRequestId=(owner:string,wallet:string,requestId:string)=>'vesting:'+createHash('sha256').update(JSON.stringify([owner,wallet.toLowerCase(),requestId])).digest('hex');
function releaseResult(tx:Transaction){
  return {id:tx.id,hash:tx.hash,status:tx.status,pending:!['completed','cancelled','reverted'].includes(tx.status),ok:tx.status==='completed',message:tx.status==='completed'?'Unlocked tokens released to your wallet.':tx.status==='reverted'?'Release reverted. Check your lock before trying again.':tx.status==='cancelled'?'Release cancelled before submission.':'Release processing.'};
}
/** Status resolution cannot sign, broadcast, or discard an existing transaction. */
export async function resolveVestingRelease(owner:string,wallet:Address,requestId:string,lockId:string){
  const id=vestingRequestId(owner,wallet,requestId),tx=await repository().command<Transaction|null>('vesting_resolve',{id,owner,wallet,lockId});
  return tx?releaseResult(tx):{id,status:'cancelled' as const,pending:false,ok:false,message:'No transaction was prepared. Refresh your locks and choose a release.'};
}
export async function runVestingRelease(owner:string,wallet:Address,requestId:string,lockId:string){
  const repo=repository(),id=vestingRequestId(owner,wallet,requestId);
  let tx=await repo.read<Transaction|null>({id});
  if(tx&&(tx.owner!==owner||tx.wallet.toLowerCase()!==wallet.toLowerCase()||tx.creatorClaim?.vesting?.lockId!==lockId))throw new VestingError('Release request changed. Retry the saved request.');
  if(!tx){
    const config=arcConfigFromEnv(),rpc=createArcRpc(config),head=await checkArcRpc(rpc,config),release=await readVestingRelease(wallet,lockId,rpc,head.number);
    const p=await prepareCall(5042,{from:wallet,...vestingReleaseCall(release.terms)});
    tx=await repo.command<Transaction>('prepare',{id,owner,wallet,chainId:5042,leg:'claim',creatorClaim:{token:release.record.token,splitter:VESTING_VAULT,vesting:release.terms},unsigned:p.unsigned,reserveWei:p.reserveWei,balanceWei:p.snapshot.balanceWei,block:p.snapshot.block});
  }
  if(!['completed','cancelled','reverted'].includes(tx.status)){try{tx=await advanceTransaction(tx.id);}catch{tx=await repo.read<Transaction>({id});}}
  return releaseResult(tx);
}
