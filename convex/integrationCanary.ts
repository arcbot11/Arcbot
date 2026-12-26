import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { isTokenIndexExcluded } from '../lib/token-index-exclusions';

// Explicit user-requested removal. This affects discovery records only, never
// the immutable transaction/launch journals, contracts, balances or lock rights.
const canary='0xd5a93f69ce67db135c450322254db95af5f887a7';
export const removeFromIndexes=internalMutation({args:{dryRun:v.optional(v.boolean())},handler:async(ctx,{dryRun=true})=>{
  if(!isTokenIndexExcluded(canary))throw Error('Canary must be excluded before cleanup.');
  const verified=await ctx.db.query('verifiedBotLaunches').withIndex('by_address',q=>q.eq('address',canary)).collect();
  if(verified.some(r=>r.symbol!=='ARGO9CHECK'))throw Error('Canary identity changed.');
  const launches=await ctx.db.query('tokenLaunches').withIndex('by_normalized_token_address',q=>q.eq('normalizedTokenAddress',canary)).collect();
  const registry=await ctx.db.query('tokenRegistry').withIndex('by_normalized_address',q=>q.eq('normalizedAddress',canary)).collect();
  const wallets=await ctx.db.query('walletTokenIndex').withIndex('by_token',q=>q.eq('normalizedTokenAddress',canary)).collect();
  const snapshots=(await ctx.db.query('walletHoldingSnapshots').collect()).filter(r=>r.tokenAddress?.toLowerCase()===canary);
  const market=await ctx.db.query('tokenMarketState').withIndex('by_normalized_token',q=>q.eq('normalizedTokenAddress',canary)).collect();
  const activity=await ctx.db.query('tokenActivity').withIndex('by_token_time',q=>q.eq('normalizedTokenAddress',canary)).collect();
  const volume=await ctx.db.query('tokenVolumeBuckets').withIndex('by_token_hour',q=>q.eq('normalizedTokenAddress',canary)).collect();
  const lifetime=await ctx.db.query('tokenLifetimeVolumes').withIndex('by_token',q=>q.eq('normalizedTokenAddress',canary)).collect();
  const records={verified,launches,registry,wallets,snapshots,market,activity,volume,lifetime};
  if(!dryRun)for(const rows of Object.values(records))for(const row of rows)await ctx.db.delete(row._id);
  return {token:canary,dryRun,counts:Object.fromEntries(Object.entries(records).map(([key,rows])=>[key,rows.length])),financialHistoryRetained:true};
}});
