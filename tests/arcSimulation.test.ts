import {expect,it} from 'vitest';
import {arcSimulationParams,parseArcSimulation,type ArcSimulationBlock} from '../lib/arc/simulation';
import {toHex,zeroHash,type Address} from 'viem';
const owner='0x1111111111111111111111111111111111111111' as Address;
const blocks:ArcSimulationBlock[]=[{stateOverrides:[{address:owner,balance:10n,stateDiff:[{slot:zeroHash,value:toHex(1,{size:32})}]}],calls:[{from:owner,to:owner,data:'0x',value:0n,gas:21000n}]}];
const response=()=>[{number:'0xb',parentHash:zeroHash,calls:[{status:'0x1',gasUsed:'0x5208',returnData:'0x'}]}];
it('pins discarded simulation to a parent block and exposes no code or signature override',()=>{
 const [payload,parent]=arcSimulationParams(blocks,10n);
 expect(parent).toBe('0xa');expect(payload.validation).toBe(false);
 expect(payload.blockStateCalls[0]).toEqual({stateOverrides:{[owner]:{balance:'0xa',stateDiff:{[zeroHash]:toHex(1,{size:32})}}},calls:[{from:owner,to:owner,data:'0x',value:'0x0',gas:'0x5208'}]});
 expect(JSON.stringify(payload)).not.toMatch(/movePrecompile|code|eth_send/);
});
it('returns measured execution results without accepting partial responses',()=>{
 expect(parseArcSimulation(response(),blocks,10n)).toEqual([{number:11n,parentHash:zeroHash,calls:[{success:true,gasUsed:21000n,data:'0x'}]}]);
 expect(()=>parseArcSimulation([],blocks,10n)).toThrow('Incomplete');
});
it.each(['parent','count','gas','data','status','number'] as const)('rejects malformed simulation %s',field=>{
 const result=response();
 if(field==='parent')result[0].parentHash='bad' as typeof zeroHash;
 if(field==='count')result[0].calls=[];
 if(field==='gas')result[0].calls[0].gasUsed='-1';
 if(field==='data')result[0].calls[0].returnData='0x1';
 if(field==='status')result[0].calls[0].status='success';
 if(field==='number')result[0].number='0xc';
 expect(()=>parseArcSimulation(result,blocks,10n)).toThrow();
});
it('keeps execution failure separate from an unavailable provider',()=>{
 const result=response();result[0].calls[0].status='0x0';
 expect(parseArcSimulation(result,blocks,10n)[0].calls[0].success).toBe(false);
});
it.each([0n,15_000_001n])('rejects invalid simulation call gas %s',gas=>{
 expect(()=>arcSimulationParams([{calls:[{...blocks[0].calls[0],gas}]}],10n)).toThrow();
});
