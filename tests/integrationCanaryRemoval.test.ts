import {expect,it} from 'vitest';
import {removeFromIndexes} from '../convex/integrationCanary';
import {isTokenIndexExcluded} from '../lib/token-index-exclusions';
const token='0xd5a93f69ce67db135c450322254db95af5f887a7';
it('permanently excludes every casing from the public index',()=>{
 expect(isTokenIndexExcluded(token)).toBe(true);expect(isTokenIndexExcluded(token.toUpperCase())).toBe(true);
});
it('removes only the explicitly named canary indexes while retaining financial records',async()=>{
 const rows:Record<string,Record<string,any>[]>={verifiedBotLaunches:[{_id:'verified',address:token,symbol:'ARGO9CHECK'}],tokenRegistry:[{_id:'registry',normalizedAddress:token}],launchRuns:[{_id:'financial',json:'retained'}],otcRecords:[{_id:'transaction',json:'retained'}]};
 const deleted:string[]=[];
 const ctx={db:{query(table:string){const rules:Array<(r:Record<string,any>)=>boolean>=[];const b={eq(k:string,v:unknown){rules.push(r=>r[k]===v);return b;}};const q={withIndex(_name:string,fn:(b:any)=>unknown){fn(b);return q;},collect:async()=> (rows[table]??[]).filter(r=>rules.every(fn=>fn(r)))};return q;},delete:async(key:string)=>{deleted.push(key);}}};
 const call=(dryRun:boolean)=>(removeFromIndexes as any)._handler(ctx,{dryRun});
 expect((await call(true)).counts.verified).toBe(1);expect(deleted).toHaveLength(0);
 expect((await call(false)).financialHistoryRetained).toBe(true);expect(deleted.sort()).toEqual(['registry','verified']);
});
