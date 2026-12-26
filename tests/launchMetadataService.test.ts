import {beforeEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
const m=vi.hoisted(()=>({session:vi.fn(),image:vi.fn(),pin:vi.fn(),publish:vi.fn(),close:vi.fn(),sign:vi.fn()}));
vi.mock('../lib/launches/argus-metadata-client',async original=>({...await original<typeof import('../lib/launches/argus-metadata-client')>(),argusMetadataSession:m.session}));
vi.mock('../lib/fetch-public-image',()=>({fetchPublicImage:m.image}));
vi.mock('@coinbase/cdp-sdk',()=>({CdpClient:class{evm={signMessage:m.sign};}}));
import {advanceLaunchMetadata} from '../lib/launches/metadata-service';
import {ArgusMetadataError} from '../lib/launches/argus-metadata-client';
import {PORTAL9} from '../lib/launches/portal9';
import type {LaunchRun} from '../lib/launches/execution-types';
const bytes=new Uint8Array([1,2,3]),sha=createHash('sha256').update(bytes).digest('hex'),uri='ipfs://bafkreibtx6vjs7sovvqwab57igfucuakgnahtupcfvnqgii4q673d3eovq';
function fixture(completed=false){
 let run={requestId:'test',owner:'1',address:'0x1111111111111111111111111111111111111111',status:completed?'completed':'running',steps:[],input:{portalVersion:9,imageURI:'https://pbs.twimg.com/media/example.jpg',description:'test',website:'',twitter:'',telegram:''},preview:{portal:PORTAL9,predictedToken:'0x2222222222222222222222222222222222222222',image:{sha256:sha}},metadata:{status:completed?'pinned':'pending',attempts:0,...(completed?{imageUri:uri}:{})},...(completed?{result:{token:'0x2222222222222222222222222222222222222222',creator:'0x1111111111111111111111111111111111111111',portal:PORTAL9,blockNumber:'1'}}:{})} as unknown as LaunchRun;
 const mutate=vi.fn(async(name:string,args:Record<string,unknown>={})=>{
  if(name==='claimMetadata')return {lease:'lease',run:structuredClone(run)};
  if(name==='saveMetadataPin')run={...run,metadata:{...run.metadata!,status:'pinned',imageUri:String(args.imageUri)}};
  if(name==='finishMetadata')run={...run,metadata:{...run.metadata!,...(args.published?{status:'published' as const}:{}),...(args.error?{lastError:String(args.error)}:{})}};
  return structuredClone(run);
 });
 return {run,mutate,backend:{read:async()=>run,mutate:mutate as unknown as <T>(name:string,args?:Record<string,unknown>)=>Promise<T>}};
}
beforeEach(()=>{vi.resetAllMocks();m.session.mockResolvedValue({pin:m.pin,publish:m.publish,close:m.close});m.image.mockResolvedValue({bytes,contentType:'image/png'});m.pin.mockResolvedValue({imageUri:uri});});
it('pins and verifies bytes before persisting launch artwork',async()=>{
 const f=fixture(),run=await advanceLaunchMetadata(f.run,f.backend,'pin');expect(run.metadata).toMatchObject({status:'pinned',imageUri:uri});expect(m.image).toHaveBeenCalledTimes(2);expect(m.publish).not.toHaveBeenCalled();expect(m.close).toHaveBeenCalled();
});
it('refuses source-image changes and a pin serving different content',async()=>{
 for(const pinMismatch of [false,true]){const f=fixture();m.image.mockReset();if(pinMismatch)m.image.mockResolvedValueOnce({bytes,contentType:'image/png'});m.image.mockResolvedValue({bytes:new Uint8Array([9]),contentType:'image/png'});
  await expect(advanceLaunchMetadata(f.run,f.backend,'pin')).rejects.toMatchObject({code:'METADATA_UNAVAILABLE'});expect(f.mutate.mock.calls.some(([name])=>name==='saveMetadataPin')).toBe(false);
 }
});
it('publishes only the exact confirmed token and original metadata',async()=>{
 const f=fixture(true),run=await advanceLaunchMetadata(f.run,f.backend,'publish');expect(run.status).toBe('completed');expect(run.metadata?.status).toBe('published');expect(m.publish).toHaveBeenCalledWith(f.run.result!.token,'1',{imageUri:uri,description:'test',website:'',twitter:'',telegram:''});expect(m.pin).not.toHaveBeenCalled();
});
it('retains a confirmed launch and schedules metadata retry when publication is unavailable',async()=>{
 const f=fixture(true);m.publish.mockRejectedValue(new ArgusMetadataError('network'));
 const run=await advanceLaunchMetadata(f.run,f.backend,'publish');expect(run.status).toBe('completed');expect(run.metadata).toMatchObject({status:'pinned',lastError:'network'});expect(run.steps).toEqual([]);
});
