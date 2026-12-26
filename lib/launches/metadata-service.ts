import {createHash} from 'node:crypto';
import {CdpClient} from '@coinbase/cdp-sdk';
import {getAddress,type Hex} from 'viem';
import {fetchPublicImage} from '../fetch-public-image';
import {signWithAuthRecovery} from '../otc/signing';
import {argusMetadataSession,ArgusMetadataError} from './argus-metadata-client';
import {launchImageSource} from './image';
import {PORTAL9} from './portal9';
import {LaunchError} from './policy';
import type {LaunchRun} from './execution-types';
type Backend={read:()=>Promise<LaunchRun|null>;mutate:<T>(name:string,args?:Record<string,unknown>)=>Promise<T>};
export async function advanceLaunchMetadata(run:LaunchRun,backend:Backend,phase:'pin'|'publish'):Promise<LaunchRun>{
 if(run.preview.portal.toLowerCase()!==PORTAL9.toLowerCase())return run;
 if(phase==='pin'&&run.metadata?.imageUri||phase==='publish'&&run.metadata?.status==='published')return run;
 const claim=await backend.mutate<{lease:string;run:LaunchRun}|null>('claimMetadata',{phase});
 if(!claim){const current=await backend.read();if(phase==='pin'&&!current?.metadata?.imageUri)throw new LaunchError('METADATA_UNAVAILABLE','Token artwork preparation is processing.');return current??run;}
 const {lease}=claim;run=claim.run;
 let session:Awaited<ReturnType<typeof argusMetadataSession>>|undefined;
 try{
  if(phase==='publish'&&(!run.result||run.status!=='completed'||getAddress(run.result.creator)!==getAddress(run.address)||run.result.token.toLowerCase()!==run.preview.predictedToken.toLowerCase()||run.result.portal.toLowerCase()!==PORTAL9.toLowerCase()))throw new ArgusMetadataError('unverified-launch');
  const cdp=new CdpClient({apiKeyId:process.env.CDP_API_KEY_ID,apiKeySecret:process.env.CDP_API_KEY_SECRET,walletSecret:process.env.CDP_WALLET_SECRET});
  session=await argusMetadataSession(getAddress(run.address),async message=>{
   const key=createHash('sha256').update(run.owner+':'+run.requestId+':'+message).digest('hex');
   const signed=await signWithAuthRecovery('argus-metadata:'+key,idempotencyKey=>cdp.evm.signMessage({address:getAddress(run.address),message,idempotencyKey}));return signed.signature as Hex;
  });
  if(!run.metadata?.imageUri){
   const image=await fetchPublicImage(launchImageSource(run.input.imageURI));
   const evidence=run.preview.image;
   if(!evidence||createHash('sha256').update(image.bytes).digest('hex')!==evidence.sha256)throw new ArgusMetadataError('image-changed');
   const pin=run.input.imageURI.startsWith('ipfs://')?{imageUri:run.input.imageURI}:await session.pin(image.bytes,image.contentType,run.input.description);
   if(pin.imageUri!==run.input.imageURI){
    // Verify the pinned bytes before authorizing any launch, using the current
    // official gateway first and a public IPFS gateway as a read-only fallback.
    const pinned=await fetchPublicImage('https://magenta-worthwhile-weasel-473.mypinata.cloud/ipfs/'+pin.imageUri.slice(7)).catch(()=>fetchPublicImage(launchImageSource(pin.imageUri)));
    if(createHash('sha256').update(pinned.bytes).digest('hex')!==evidence.sha256)throw new ArgusMetadataError('pin-content');
   }
   run=await backend.mutate<LaunchRun>('saveMetadataPin',{lease,imageUri:pin.imageUri,sha256:evidence.sha256});
  }
  if(phase==='publish'){
   await session.publish(getAddress(run.result!.token),run.result!.blockNumber,{imageUri:run.metadata!.imageUri!,description:run.input.description,website:run.input.website,twitter:run.input.twitter,telegram:run.input.telegram});
   return backend.mutate<LaunchRun>('finishMetadata',{lease,published:true});
  }
  return backend.mutate<LaunchRun>('finishMetadata',{lease,published:false});
 }catch(error){
  const category=error instanceof ArgusMetadataError?error.category:'unavailable';
  run=await backend.mutate<LaunchRun>('finishMetadata',{lease,published:false,error:category});
  if(phase==='pin')throw new LaunchError('METADATA_UNAVAILABLE','Argus artwork preparation is unavailable. No launch transaction was started; it will retry.');
  return run;
 }finally{session?.close();}
}
