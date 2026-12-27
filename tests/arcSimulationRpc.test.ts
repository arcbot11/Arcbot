import {afterEach,expect,it,vi} from 'vitest';
import {createArcRpc} from '../lib/arc/rpc';
import {arcConfig} from '../lib/arc/config';
import {clearArcTransportCache} from '../lib/arc/transport';
import {clearArcRpcPacing} from '../lib/arc/rpc-pacing';
import {toHex,type Address} from 'viem';
const hash=toHex(42,{size:32}),primary='https://simulation-primary.example',fallback='https://simulation-fallback.example';
afterEach(()=>{vi.unstubAllGlobals();clearArcTransportCache();clearArcRpcPacing();});
it('fails over a missing simulation method while keeping the original pinned block and discarded state',async()=>{
 const requests:{url:string;method:string;params:unknown[]}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
  const {method,params}=JSON.parse(String(init.body));requests.push({url,method,params});
  if(method==='eth_simulateV1'&&url===primary)return new Response(JSON.stringify({error:{code:-32601,message:'method not found'}}));
  const result=method==='eth_chainId'?'0x13b2':method==='eth_getBlockByNumber'?{number:params[0]==='latest'?'0xa':params[0],hash,timestamp:toHex(Math.floor(Date.now()/1000))}:method==='eth_simulateV1'?[{number:'0xb',parentHash:hash,calls:[{status:'0x1',gasUsed:'0x5208',returnData:'0x'}]}]:null;
  return new Response(JSON.stringify({result}));
 }));
 const rpc=createArcRpc(arcConfig({rpcUrl:primary,rpcFallbackUrls:[fallback],readOnlyRpcUrls:[],checkpointNumber:'1',checkpointHash:hash})),owner='0x1111111111111111111111111111111111111111' as Address;
 expect(await rpc.simulate!([{stateOverrides:[{address:owner,balance:10n}],calls:[{from:owner,to:owner,data:'0x',value:0n,gas:21000n}]}],10n)).toEqual([{number:11n,parentHash:hash,calls:[{success:true,gasUsed:21000n,data:'0x'}]}]);
 const simulations=requests.filter(r=>r.method==='eth_simulateV1');
 expect(simulations.map(r=>r.url)).toEqual([primary,fallback]);expect(simulations.every(r=>r.params[1]==='0xa')).toBe(true);
 expect(requests.some(r=>r.method==='eth_sendRawTransaction')).toBe(false);
 expect(JSON.stringify(simulations[1].params)).toContain('"validation":false');
});
