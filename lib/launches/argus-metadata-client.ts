import {getAddress,type Address,type Hex} from 'viem';
import {launchImageURI} from './image';

const ORIGIN='https://argus.world';
const STATEMENT='Confirm this wallet is yours to use your Argus profile and token-gated chat on this device. Free: no transaction and no approval.';
export type ArgusMetadata={imageUri:string;description:string;website:string;twitter:string;telegram:string};
export class ArgusMetadataError extends Error {readonly category:string;readonly httpStatus?:number;constructor(category:string,httpStatus?:number){super('Argus metadata '+category);this.category=category;this.httpStatus=httpStatus;}}
/** Only the observed, short-lived Argus login challenge may reach the signer. */
export function validateArgusLogin(message:unknown,address:Address,expiresAt:unknown,now=Date.now()){
 if(typeof message!=='string'||message.length>1500||typeof expiresAt!=='string')throw new ArgusMetadataError('challenge');
 const m=/^argus\.world wants you to sign in with your Ethereum account:\n(0x[0-9a-fA-F]{40})\n\n([^\n]+)\n\nURI: https:\/\/argus\.world\nVersion: 1\nChain ID: 5042\nNonce: ([0-9a-f]{32})\nIssued At: ([^\n]+)\nExpiration Time: ([^\n]+)$/.exec(message);
 if(!m||getAddress(m[1])!==getAddress(address)||m[2]!==STATEMENT)throw new ArgusMetadataError('challenge');
 const issued=Date.parse(m[4]),expiry=Date.parse(m[5]);
 if(!Number.isFinite(issued)||!Number.isFinite(expiry)||m[5]!==expiresAt||issued>now+30000||issued<now-300000||expiry<=now+15000||expiry<=issued||expiry-issued>305000)throw new ArgusMetadataError('challenge-expiry');
 return message;
}
async function jsonBody(response:Response){
 if(Number(response.headers.get('content-length')??0)>262144)throw new ArgusMetadataError('response-size');
 const reader=response.body?.getReader();if(!reader)throw new ArgusMetadataError('response');
 const parts:Uint8Array[]=[];let total=0;
 for(;;){const next=await reader.read();if(next.done)break;total+=next.value.length;if(total>262144){await reader.cancel();throw new ArgusMetadataError('response-size');}parts.push(next.value);}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string,unknown>;}catch{throw new ArgusMetadataError('response');}
}
/** Ephemeral cookie jar is scoped to fixed HTTPS Argus endpoints, never persisted. */
export async function argusMetadataSession(address:Address,sign:(message:string)=>Promise<Hex>,options:{fetch?:typeof fetch;now?:()=>number}={}){
 const request=options.fetch??fetch,cookies=new Map<string,string>();
 async function call(path:string,method='GET',body?:Record<string,unknown>|FormData){
  if(!/^\/api\/(?:session(?:\/challenge)?|upload|v6\/launch\/metadata|v6\/tokens\/0x[0-9a-fA-F]{40})$/.test(path))throw new ArgusMetadataError('path');
  const headers=new Headers({origin:ORIGIN,accept:'application/json','user-agent':'ArgosBot-Portal9/1.0','X-Argus-Wallet':address});
  if(cookies.size)headers.set('cookie',[...cookies].map(([k,v])=>k+'='+v).join('; '));
  if(body&&!(body instanceof FormData))headers.set('content-type','application/json');
  let response:Response;try{response=await request(ORIGIN+path,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(20000),cache:'no-store'});}catch{throw new ArgusMetadataError('network');}
  for(const cookie of response.headers.getSetCookie()){
   if(cookie.length>8192)throw new ArgusMetadataError('cookie');
   const [pair,...attributes]=cookie.split(';'),i=pair.indexOf('='),name=pair.slice(0,i),value=pair.slice(i+1);
   const domain=attributes.find(a=>/^\s*domain=/i.test(a))?.split('=')[1]?.trim().toLowerCase().replace(/^\./,'');
   if(!/^argus_[a-z0-9_]+$/.test(name)||domain&&domain!=='argus.world'||/[\r\n;]/.test(value))throw new ArgusMetadataError('cookie');
   if(value)cookies.set(name,value);else cookies.delete(name);
   if(cookies.size>8)throw new ArgusMetadataError('cookie');
  }
  if(!response.ok)throw new ArgusMetadataError('http',response.status);
  const data=await jsonBody(response);if(data.ok===false||data.error)throw new ArgusMetadataError('rejected');return data;
 }
 try{
  const challenge=await call('/api/session/challenge','POST',{address});
  const message=validateArgusLogin(challenge.message,address,challenge.expiresAt,(options.now??Date.now)());
  const signature=await sign(message);
  validateArgusLogin(message,address,challenge.expiresAt,(options.now??Date.now)());
  const session=await call('/api/session','POST',{signature});
  if(typeof session.address!=='string'||getAddress(session.address)!==getAddress(address))throw new ArgusMetadataError('session-wallet');
 }catch(error){cookies.clear();throw error;}
 return {
  async pin(bytes:Uint8Array,contentType:string,description:string){
   if(bytes.length>5*1024*1024||!/^image\/(png|jpeg|gif|webp|avif)$/.test(contentType)||description.length>280)throw new ArgusMetadataError('image');
   const body=new FormData();body.set('file',new Blob([Uint8Array.from(bytes)],{type:contentType}),'token.'+contentType.split('/')[1]);if(description)body.set('description',description);
   const data=await call('/api/upload','POST',body);
   if(typeof data.uri!=='string'||!data.uri.startsWith('ipfs://'))throw new ArgusMetadataError('pin');
   let imageUri:string;try{imageUri=launchImageURI(data.uri);}catch{throw new ArgusMetadataError('pin');}
   return {imageUri};
  },
  async publish(token:Address,block:string,metadata:ArgusMetadata){
   if(!/^[1-9][0-9]{0,20}$/.test(block))throw new ArgusMetadataError('block');
   await call('/api/v6/launch/metadata','POST',{token,block,metadata});
   const result=await call('/api/v6/tokens/'+token.toLowerCase()),data=result.data as {portal?:number;chainId?:number;details?:Record<string,unknown>;description?:string;market?:{token?:{address?:string}}}|undefined;
   if(data?.portal!==9||data.chainId!==5042||data.market?.token?.address?.toLowerCase()!==token.toLowerCase()||!data.details||data.details.imageUri!==metadata.imageUri||(data.description??'')!==metadata.description||(['website','twitter','telegram'] as const).some(k=>(data.details![k]??'')!==metadata[k]))throw new ArgusMetadataError('readback');
  },
  close(){cookies.clear();},
 };
}
