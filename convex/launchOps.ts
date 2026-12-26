import {v} from 'convex/values';
import {query} from './_generated/server';
import {getAddress} from 'viem';
import {launchPreparationEnabled} from '../lib/launches/policy';
const check=(secret:string)=>{if(!process.env.WEB_AUTH_SECRET||process.env.WEB_AUTH_SECRET.length<32||secret!==process.env.WEB_AUTH_SECRET)throw Error('Unauthorized.');};
export const readiness=query({args:{secret:v.string()},handler:async(ctx,a)=>{
 check(a.secret);
 const running=await ctx.db.query('launchRuns').withIndex('by_status_updated',q=>q.eq('status','running')).take(100);
 const metadata=await ctx.db.query('launchRuns').withIndex('by_metadata_due',q=>q.gt('metadataDueAt',0)).take(100);
 return {preparationEnabled:launchPreparationEnabled(),activeLaunches:running.length,metadataPending:metadata.length,activeLimitReached:running.length===100};
}});
/** Explicit operator canary only; never provisions a wallet or invents an X owner. */
export const operatorWallet=query({args:{secret:v.string(),address:v.string()},handler:async(ctx,a)=>{
 check(a.secret);const address=getAddress(a.address);
 if(address!=='0x7d381D70e3Cc6532Fd5546e5439bC3D5CeCD28DC')throw Error('Only the authorized Odysseus canary wallet is allowed.');
 const wallets=await ctx.db.query('cryptoWallets').withIndex('by_normalized_address',q=>q.eq('normalizedAddress',address.toLowerCase())).take(2);
 if(wallets.length!==1)throw Error('Operator wallet binding is missing or ambiguous.');const wallet=wallets[0];
 const user=await ctx.db.query('xReplyUsers').withIndex('by_x_user_id',q=>q.eq('xUserId',wallet.ownerXUserId)).unique();
 if(wallet.status!=='active'||wallet.chainId!==5042||getAddress(wallet.signerWalletRef)!==address||user?.walletId!==wallet._id)throw Error('Operator ownership is not verified.');
 return {address,owner:wallet.ownerXUserId,username:wallet.xUsername??null};
}});
