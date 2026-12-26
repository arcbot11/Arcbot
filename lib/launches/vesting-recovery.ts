import type {Store,Transaction,VestingRequestFence} from '../otc/model';
/** Atomically preserve a known transaction or prohibit this request's late preparation. */
export async function resolveVestingRequest(store:Store,input:{id:string;owner:string;wallet:string;lockId:string},now:number){
  if(!/^vesting:[a-f0-9]{64}$/.test(input.id)||!/^0x[a-f0-9]{40}$/i.test(input.wallet)||!/^(0|[1-9][0-9]{0,77})$/.test(input.lockId)||BigInt(input.lockId)>=(1n<<256n))throw Error('Invalid vesting request.');
  const matches=(record:{owner:string;wallet:string;lockId?:string;creatorClaim?:Transaction['creatorClaim']})=>record.owner===input.owner&&record.wallet.toLowerCase()===input.wallet.toLowerCase()&&(record.lockId??record.creatorClaim?.vesting?.lockId)===input.lockId;
  const tx=await store.get<Transaction>(input.id);
  if(tx){if(tx.kind!=='transaction'||tx.chainId!==5042||tx.leg!=='claim'||!matches(tx))throw Error('Request identity mismatch.');return tx;}
  const id='vesting-fence:'+input.id,previous=await store.get<VestingRequestFence>(id);
  if(previous&&!matches(previous))throw Error('Request identity mismatch.');
  if(!previous)await store.put({kind:'vesting_request_fence',id,owner:input.owner,wallet:input.wallet,lockId:input.lockId,updatedAt:now});
  return null;
}
