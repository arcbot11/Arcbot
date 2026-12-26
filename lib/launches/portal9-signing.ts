import {CdpClient} from '@coinbase/cdp-sdk';
import {keccak256,toHex,type Hex} from 'viem';
import {signWithAuthRecovery} from '../otc/signing';
import {checkedPortal9Authorization} from './portal9-authorization';
import type {LaunchPreview,LaunchReadRpc} from './prepare';
import type {LaunchInput} from './input';
import {assertLaunchEnabled} from './execution-checks';
import {launchPreparationEnabled,LaunchError} from './policy';
/** No route fallback: an interrupted request retries the same immutable authorization. */
export async function signPortal9Funding(owner:string,requestId:string,input:LaunchInput,p:LaunchPreview,rpc:LaunchReadRpc){
 if(!p.portal9||!p.quote||p.portal9.fundingMode!=='usdc-authorization')throw Error('Signed launch terms missing.');
 if(!process.env.CDP_API_KEY_ID||!process.env.CDP_API_KEY_SECRET||!process.env.CDP_WALLET_SECRET)throw Error('Launch signing unavailable.');
 const typed=await checkedPortal9Authorization(rpc,BigInt(p.block),input,p.creator,p.tokenSalt,p.hookSalt,p.quote,p.portal9);
 assertLaunchEnabled();if(!launchPreparationEnabled()||BigInt(Math.floor(Date.now()/1000))>=typed.message.validBefore)throw new LaunchError('AUTH_EXPIRED','Launch funding authorization expired or preparation is paused.');
 const key=keccak256(toHex(JSON.stringify([owner,requestId,p.fingerprint,typed.message.nonce])));
 const cdp=new CdpClient({apiKeyId:process.env.CDP_API_KEY_ID,apiKeySecret:process.env.CDP_API_KEY_SECRET,walletSecret:process.env.CDP_WALLET_SECRET});
 const result=await signWithAuthRecovery(`portal9:${key}`,idempotencyKey=>cdp.evm.signTypedData({address:p.creator,...typed,domain:{...typed.domain,chainId:Number(typed.domain.chainId)},message:JSON.parse(JSON.stringify(typed.message,(_,v)=>typeof v==='bigint'?String(v):v)),idempotencyKey}));
 const signature=result.signature as Hex;
 await checkedPortal9Authorization(rpc,BigInt(p.block),input,p.creator,p.tokenSalt,p.hookSalt,p.quote,p.portal9,signature);
 return signature;
}
