import {expect,it,vi} from 'vitest';
import {argusMetadataSession,validateArgusLogin} from '../lib/launches/argus-metadata-client';
const wallet='0x1111111111111111111111111111111111111111',token='0x2222222222222222222222222222222222222222',now=1798300000000;
const expiry=new Date(now+300000).toISOString(),issued=new Date(now).toISOString();
const message=`argus.world wants you to sign in with your Ethereum account:\n${wallet}\n\nConfirm this wallet is yours to use your Argus profile and token-gated chat on this device. Free: no transaction and no approval.\n\nURI: https://argus.world\nVersion: 1\nChain ID: 5042\nNonce: ${'a'.repeat(32)}\nIssued At: ${issued}\nExpiration Time: ${expiry}`;
const imageUri='ipfs://bafkreibtx6vjs7sovvqwab57igfucuakgnahtupcfvnqgii4q673d3eovq';
const metadata={imageUri,description:'A test token',website:'https://argosbot.io',twitter:'https://x.com/TheArgosBot',telegram:''};
const json=(body:unknown,cookie?:string,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...(cookie?{'set-cookie':cookie}:{})}});
function fixture(){
 const calls:Array<{url:string;init?:RequestInit}>=[];
 const request=vi.fn(async(url:string|URL|Request,init?:RequestInit)=>{calls.push({url:String(url),init});
  if(String(url).endsWith('/challenge'))return json({message,expiresAt:expiry},'argus_signin=nonce; Secure; HttpOnly; Path=/api/session');
  if(String(url).endsWith('/session'))return json({address:wallet},'argus_session=session; Secure; HttpOnly; Path=/');
  if(String(url).endsWith('/upload'))return json({uri:imageUri,id:'pin-id',deleteToken:'never-log'});
  if(String(url).endsWith('/metadata'))return json({ok:true});
  return json({data:{portal:9,chainId:5042,market:{token:{address:token}},details:metadata,description:metadata.description}});
 });
 const sign=vi.fn(async()=>('0x'+'11'.repeat(65)) as `0x${string}`);
 return {calls,request,sign,start:()=>argusMetadataSession(wallet,sign,{fetch:request as typeof fetch,now:()=>now})};
}
it('validates the exact Argus login domain, wallet, scope and short expiry',()=>{
 expect(validateArgusLogin(message,wallet,expiry,now)).toBe(message);
});
it.each([
 message.replaceAll('argus.world','evil.invalid'),message.replace('Chain ID: 5042','Chain ID: 1'),message.replace(wallet,token),message+'\nResources:\n- unrestricted',message.replace('Free: no transaction and no approval.','Approve all assets.'),message.replace(expiry,new Date(now+3600000).toISOString()),
])('refuses an unexpected challenge before signing',async altered=>{
 const f=fixture();f.request.mockResolvedValueOnce(json({message:altered,expiresAt:expiry}));await expect(f.start()).rejects.toThrow();expect(f.sign).not.toHaveBeenCalled();
});
it('signs in, uploads and verifies exact public metadata without sharing credentials elsewhere',async()=>{
 const f=fixture(),session=await f.start();
 expect(f.sign).toHaveBeenCalledWith(message);
 expect(new Headers(f.calls[1].init?.headers).get('cookie')).toContain('argus_signin=nonce');
 expect(await session.pin(new Uint8Array([1,2,3]),'image/png',metadata.description)).toEqual({imageUri});
 await session.publish(token,'123',metadata);
 expect(f.calls.every(c=>c.url.startsWith('https://argus.world/api/'))).toBe(true);
 expect(f.calls.every(c=>c.init?.redirect==='error')).toBe(true);
 const upload=f.calls.find(c=>c.url.endsWith('/upload'))!;expect(upload.init?.body).toBeInstanceOf(FormData);expect(new Headers(upload.init?.headers).has('content-type')).toBe(false);
 const saved=f.calls.find(c=>c.url.endsWith('/metadata'))!;expect(JSON.parse(String(saved.init?.body))).toEqual({token,block:'123',metadata});
 session.close();
});
it('refuses a session for a different wallet',async()=>{
 const f=fixture();f.request.mockResolvedValueOnce(json({message,expiresAt:expiry})).mockResolvedValueOnce(json({address:token}));await expect(f.start()).rejects.toThrow('session-wallet');
});
it('requires receipt-backed metadata readback rather than treating a POST acknowledgement as completion',async()=>{
 const f=fixture(),session=await f.start();f.request.mockResolvedValueOnce(json({ok:true})).mockResolvedValueOnce(json({data:{portal:9,chainId:5042,market:{token:{address:token}},details:{...metadata,imageUri:'ipfs://wrong'},description:metadata.description}}));
 await expect(session.publish(token,'123',metadata)).rejects.toThrow('readback');session.close();
});
it('never uploads invalid image content or follows unexpected cookies',async()=>{
 const f=fixture(),session=await f.start();await expect(session.pin(new Uint8Array([1]),'text/html','')).rejects.toThrow('image');expect(f.calls).toHaveLength(2);session.close();
 const g=fixture();g.request.mockResolvedValueOnce(json({message,expiresAt:expiry},'argus_signin=nonce; Domain=evil.invalid'));await expect(g.start()).rejects.toThrow('cookie');expect(g.sign).not.toHaveBeenCalled();
});
