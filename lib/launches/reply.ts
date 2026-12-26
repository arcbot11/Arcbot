import type {LaunchRun} from './execution-types';
/** Receipt-backed presentation only; never grants transaction or publication authority. */
export function launchCompletionReply(run:LaunchRun){
 if(run.status!=='completed'||!run.result)throw Error('Launch is not verified.');
 const lock=run.result.developerLock,name=run.input.name.replaceAll('@','＠');
 const vesting=lock?` ${run.input.devLock!.lockBps/100}% of opening-buy tokens locked. ${lock.count===1?'Unlocks':'First release'} ${new Date(Number(lock.firstUnlock)*1000).toISOString().slice(0,10)} UTC${lock.count>1?`; ${lock.count} releases every ${lock.interval/86400} days`:''}. Lock #${lock.id}; beneficiary: your Argos Bot wallet.`:'';
 const metadata=run.input.portalVersion===9&&run.metadata?.status!=='published'?(run.metadata?.status==='failed'?' Artwork and links could not sync to Argus; the token is confirmed.':' Artwork and links are still syncing on Argus.'):'';
 return `Launched ${name} (${run.input.symbol}).${run.input.pairToken!=='USDC'?` Paired with ${run.input.pairToken}.`:''}${vesting}${metadata}\n\nToken: https://argus.world/token/${run.result.token}`;
}
