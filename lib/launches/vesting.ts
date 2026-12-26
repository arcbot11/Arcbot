import { encodeFunctionData, getAddress, keccak256, parseEventLogs, erc20Abi, type Address, type Hex } from 'viem';
import { PORTAL9, portal9Abi, portal9Abis, portal9Addresses, read9 } from './portal9';
import deployment from './portal9-deployment.json';
import type { ArcRpc } from '../arc/rpc';
import type { Transaction } from '../otc/model';
export const VESTING_VAULT=getAddress(portal9Addresses.VestingVault);
export type VestingRecord={token:Address;beneficiary:Address;amount:bigint;released:bigint;firstUnlock:bigint;interval:number;count:number;lockedAt:bigint};
export type VestingRelease={lockId:string;beneficiary:string;releasedBefore:string};
export class VestingError extends Error {}
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export async function verifyVestingVault(rpc:ArcRpc,block:bigint){
  const code=await rpc.code(VESTING_VAULT,block);
  if(!code||code==='0x'||keccak256(code)!==deployment.codeHashes.VestingVault)throw new VestingError('The vesting vault could not be verified. Try again later.');
}
export function assertVestingBeneficiary(wallet:string,record:VestingRecord){
  if(!same(wallet,record.beneficiary)||record.amount<=0n||record.released<0n||record.released>record.amount)throw new VestingError('This lock does not belong to your wallet.');
}
export async function readVestingRelease(wallet:string,lockId:string,rpc:ArcRpc,block:bigint,verify=verifyVestingVault){
  if(!/^(0|[1-9][0-9]{0,77})$/.test(lockId)||BigInt(lockId)>=(1n<<256n))throw new VestingError('Invalid lock ID.');
  await verify(rpc,block);
  const record=await read9<VestingRecord>(rpc,block,VESTING_VAULT,portal9Abis.VestingVault,'getLock',[BigInt(lockId)]);
  assertVestingBeneficiary(wallet,record);
  if(!await read9<boolean>(rpc,block,PORTAL9,portal9Abi,'isPortal9Launch',[record.token]))throw new VestingError('This is not a supported developer launch lock.');
  const releasable=await read9<bigint>(rpc,block,VESTING_VAULT,portal9Abis.VestingVault,'releasable',[BigInt(lockId)]);
  if(releasable<=0n)throw new VestingError('No tokens from this lock are available to release yet.');
  return {record,releasable,terms:{lockId,beneficiary:wallet.toLowerCase(),releasedBefore:String(record.released)} satisfies VestingRelease};
}
export function vestingReleaseCall(terms:VestingRelease){
  return {to:VESTING_VAULT,value:0n,data:encodeFunctionData({abi:portal9Abis.VestingVault,functionName:'release',args:[BigInt(terms.lockId)]})};
}
export function assertVestingCall(wallet:string,splitter:string,terms:VestingRelease,call:{to?:string|null;data?:Hex;value?:bigint}){
  const expected=vestingReleaseCall(terms);
  if(!same(terms.beneficiary,wallet)||!same(splitter,VESTING_VAULT)||!call.to||!same(call.to,VESTING_VAULT)||(call.value??0n)!==0n||call.data!==expected.data)throw new VestingError('Vesting release request changed.');
}
export async function verifyVestingTransaction(tx:Transaction,rpc:ArcRpc,block:bigint,call:{to?:string|null;data?:Hex;value?:bigint}){
  const c=tx.creatorClaim,t=c?.vesting;
  if(!c||!t||c.sponsored||c.portal8||c.portal9||c.reward||tx.chainId!==5042||tx.leg!=='claim')throw new VestingError('Invalid vesting release.');
  assertVestingCall(tx.wallet,c.splitter,t,call);
  const fresh=await readVestingRelease(tx.wallet,t.lockId,rpc,block);
  if(!same(c.token,fresh.record.token)||fresh.terms.releasedBefore!==t.releasedBefore)throw new VestingError('This lock changed before signing. Refresh its status.');
}
function releaseEvidence(wallet:string,token:string,terms:VestingRelease,logs:Parameters<typeof parseEventLogs>[0]['logs']){
  if(!same(wallet,terms.beneficiary))throw new VestingError('Vesting release beneficiary changed.');
  const events=parseEventLogs({abi:portal9Abis.VestingVault,eventName:'Released',logs,strict:true}).filter(e=>same(e.address,VESTING_VAULT));
  const matching=events.filter(e=>{const a=e.args as unknown as {id:bigint;token:string;beneficiary:string};return a.id===BigInt(terms.lockId)&&same(a.token,token)&&same(a.beneficiary,wallet);});
  if(matching.length!==1)throw new VestingError('Confirmed vesting release evidence is missing.');
  const args=matching[0].args as unknown as {amount:bigint;releasedTotal:bigint};
  // Other callers may release an earlier installment while this signature is
  // delayed. The immutable receipt records only this transaction's payment.
  if(args.amount<=0n||args.releasedTotal<BigInt(terms.releasedBefore)+args.amount)throw new VestingError('Vesting release amount could not be verified.');
  return args;
}
export function vestingReleaseAmounts(wallet:string,token:string,terms:VestingRelease,logs:Parameters<typeof parseEventLogs>[0]['logs']){
  const args=releaseEvidence(wallet,token,terms,logs);
  return [{token:token.toLowerCase(),raw:String(args.amount)}];
}
/** Verify the actual payment and vault state at the canonical receipt block. */
export async function verifyMinedVestingRelease(wallet:string,token:string,terms:VestingRelease,rpc:ArcRpc,block:bigint,logs:Parameters<typeof parseEventLogs>[0]['logs'],verify=verifyVestingVault){
  const args=releaseEvidence(wallet,token,terms,logs);
  await verify(rpc,block);
  const record=await read9<VestingRecord>(rpc,block,VESTING_VAULT,portal9Abis.VestingVault,'getLock',[BigInt(terms.lockId)]);
  assertVestingBeneficiary(wallet,record);
  if(!same(record.token,token)||args.releasedTotal>record.amount||record.released<args.releasedTotal)throw new VestingError('Confirmed vesting state does not match the release.');
  const transfers=parseEventLogs({abi:erc20Abi,eventName:'Transfer',logs,strict:true}).filter(e=>same(e.address,token)&&same(e.args.from,VESTING_VAULT)&&same(e.args.to,wallet));
  if(transfers.reduce((sum,e)=>sum+e.args.value,0n)!==args.amount)throw new VestingError('Confirmed vesting token payment is missing.');
  return [{token:token.toLowerCase(),raw:String(args.amount)}];
}
