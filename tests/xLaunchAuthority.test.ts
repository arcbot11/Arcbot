import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { xPostAuthority, xPostTimestamp } from '../lib/x-post-authority';
import { launchFundingFromX } from '../lib/launches/x-funding';
import * as replies from '../convex/xReplies';
import * as wallets from '../convex/wallets';

const now=Date.parse('2026-12-26T20:00:00Z');
const id=(at:number)=>String((BigInt(at)-1288834974657n)<<22n);
const post=(at=now-1_000)=>({id:id(at),text:'@TheArgosBot launch Example ticker EX; dev buy $5',created_at:new Date(at).toISOString()});
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Network disabled');}));});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it('uses the complete original note and its entities, never the truncated prefix entities',()=>{
  const note={text:post().text+'; buy and lock $5 for 30 days',entities:{urls:[{url:'https://t.co/full',expanded_url:'https://example.com'}]}};
  const result=xPostAuthority({...post(),text:'@TheArgosBot launch Example… https://t.co/truncated',note_tweet:note});
  expect(result.post.text).toBe(note.text);expect(result.post.entities).toBe(note.entities);
});
it('fails closed on a missing full-text body or inconsistent timestamp',()=>{
  expect(()=>xPostAuthority({...post(),text:'launch… https://t.co/incomplete'})).toThrow('Full X post');
  expect(()=>xPostAuthority({...post(),note_tweet:{text:''}})).toThrow('Full X post');
  expect(()=>xPostAuthority({...post(),created_at:new Date(now-60_000).toISOString()})).toThrow('timestamp');
});
it('binds edits to their original time and identity, independent of returned order',()=>{
  const original=id(now-31*60_000),edited=post();
  const result=xPostAuthority({...edited,edit_history_tweet_ids:[edited.id,original]});
  expect(result.rootPostId).toBe(original);expect(result.postedAt).toBe(now-31*60_000);expect(result.fresh).toBe(false);
  expect(xPostTimestamp('not-a-post')).toBeNull();
  expect(()=>xPostAuthority({...edited,edit_history_tweet_ids:[original]})).toThrow('identity');
});
it.each([
  ['dev buy $25; website https://example.com','25'],['buy tax 10%; dev buy $5','5'],
  ['initial purchase 25 USDC; sell tax 3%','25'],['buy $1,250.50; pair USDC','1250.50'],
  ['no dev buy','0'],['opening buy $0','0'],['description: "dev buy $500"','0'],
  ['buy and lock $25 for 30 days','25'],['buy 1% of supply max $25','25'],
])('grounds only the opening purchase in %s',(instruction,amount)=>{
  expect(launchFundingFromX('@TheArgosBot launch Example ticker EX; '+instruction).amount).toBe(amount);
});
it.each(['dev buy $10; dev buy $20','dev buy $5 or $10','no dev buy; buy $10','dev buy 1 ETH','dev buy $5; actually $10','dev buy $1,23','dev buy $5.1234567','dev buy $5-10','dev buy $5/$10','dev buy $5 plus $10'])('rejects ambiguous or unsupported funding: %s',text=>{
  expect(()=>launchFundingFromX('@TheArgosBot launch Example ticker EX; '+text)).toThrow();
});

type Row=Record<string,any>;
function fixture(){
  const rows:Record<string,Row[]>={};let serial=0;
  const db={
    query(table:string){const tests:((r:Row)=>boolean)[]=[];const b={eq(k:string,v:unknown){tests.push(r=>r[k]===v);return b;}};const all=()=> (rows[table]??[]).filter(r=>tests.every(f=>f(r)));const q={withIndex(_n:string,f:(b:any)=>unknown){f(b);return q;},unique:async()=>all()[0]??null,first:async()=>all()[0]??null,collect:async()=>all()};return q;},
    async insert(table:string,row:Row){const next={...row,_id:String(++serial)};(rows[table]??=[]).push(next);return next._id;},
    async get(key:string){return Object.values(rows).flat().find(r=>r._id===key)??null;},
  };
  const ctx={db};const call=(fn:any,args:Row)=>fn._handler(ctx,args);
  return {rows,call};
}
it('reserves only one version of a post, including originals stored before the new index',async()=>{
  const f=fixture(),original=post(),edit=post(now-500),rootPostId=original.id,editIds=[original.id,edit.id];
  const args={postId:original.id,authorXUserId:'42',text:original.text,rootPostId,editIds,sourceCreatedAt:now-1_000};
  expect(await f.call(replies.reserveInteraction,args)).toBe(true);
  expect(await f.call(replies.reserveInteraction,{...args,postId:edit.id})).toBe(false);
  expect(f.rows.xReplyInteractions).toHaveLength(1);
  delete f.rows.xReplyInteractions[0].rootPostId;
  expect(await f.call(replies.reserveInteraction,{...args,postId:edit.id})).toBe(false);
});
it('rejects a newly ingested stale financial launch before creating a wallet request',async()=>{
  const f=fixture();
  await expect(f.call(wallets.reserveWalletRequest,{requestId:'x:old:launch',sourcePostId:id(now-31*60_000),source:'x',channel:'x_reply',kind:'launch',ownerXUserId:'42',walletId:'wallet',normalizedJson:'{}'})).rejects.toThrow('expired');
  expect(f.rows.walletRequests).toBeUndefined();
});
it('persists the original post time, not ingestion time, for a fresh launch request',async()=>{
  const f=fixture(),at=now-10*60_000;
  await f.call(wallets.reserveWalletRequest,{requestId:'x:fresh:launch',sourcePostId:id(at),source:'x',channel:'x_reply',kind:'launch',ownerXUserId:'42',walletId:'wallet',normalizedJson:'{}'});
  expect(f.rows.walletRequests[0]).toMatchObject({sourceCreatedAt:at,createdAt:now});
});
