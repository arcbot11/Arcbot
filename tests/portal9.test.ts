import {expect,it,vi} from 'vitest';
import {decodeAbiParameters,decodeFunctionData,encodeAbiParameters,encodeFunctionData,encodeFunctionResult,getAbiItem,hashDomain,toHex,zeroAddress,zeroHash,type AbiFunction,type Address,type Hex} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {usdcAuthorizationAbi,portal9LaunchDigest,checkedPortal9Authorization} from '../lib/launches/portal9-authorization';
import {parseNewLaunchInput,parseLaunchInput,parseStoredLaunchInput} from '../lib/launches/input';
import {launchInputFromXCommand} from '../lib/launches/x-input';
import {launchBuyAndLock,launchTaxesFromX} from '../lib/launches/x-dev-lock';
import {PORTAL9,portal9Abi,portal9Abis,portal9Addresses,portal9Params,portal9NativeSpend,portal9Approvals,portal9OpeningMinimum} from '../lib/launches/portal9';
import deployment from '../lib/launches/portal9-deployment.json';
import {prepareLaunch,type LaunchReadRpc} from '../lib/launches/prepare';
import {launchCall,launchNativeSpend} from '../lib/launches/execution-checks';
import {approvalAbi} from '../lib/launches/contracts';
import type {ArcConfig} from '../lib/arc/config';
vi.mock('viem',async original=>{const real=await original<typeof import('viem')>();const d=(await import('../lib/launches/portal9-deployment.json')).default;return {...real,keccak256:(v:Hex)=>v.startsWith('0xffee')?Object.values(d.codeHashes)[Number(BigInt(v)&255n)]:real.keccak256(v)};});
const creator='0x1111111111111111111111111111111111111111' as Address,token='0x2222222222222222222222222222222222222222' as Address,escrow='0x3333333333333333333333333333333333333333' as Address;
const fields={name:'Example',symbol:'EX',imageURI:'https://pbs.twimg.com/media/example.jpg'},salt=toHex(123,{size:32});
it('keeps legacy stored inputs unchanged and tags new requests as Portal 9',()=>{
 const old=parseLaunchInput(fields);expect(old.portalVersion).toBeUndefined();expect(old.devBuyUSDC).toBe('4.5');expect(parseStoredLaunchInput(old)).toEqual(old);
 const modern=parseNewLaunchInput(fields);expect(modern).toMatchObject({portalVersion:9,devBuyUSDC:'0'});expect(parseStoredLaunchInput(modern)).toEqual(modern);
 expect(parseNewLaunchInput({...fields,name:'n'.repeat(64),symbol:'T'.repeat(16)})).toMatchObject({portalVersion:9});
 expect(()=>parseNewLaunchInput({...fields,name:'n'.repeat(65)})).toThrow();
});
it('grounds buy-and-lock once in the source, without adding another purchase',()=>{
 const text='@TheArgosBot launch Example ticker EX; buy and lock $100 for 30 days';
 const input=launchInputFromXCommand({kind:'launch',launchMode:'argus',name:'Example',symbol:'EX'},text,fields.imageURI);
 expect(input).toMatchObject({portalVersion:9,devBuyUSDC:'100',devLock:{lockBps:10000,firstUnlockAfter:2592000,interval:0,count:1}});
 expect(launchBuyAndLock('launch Lock ticker LOCK')).toBeNull();
 expect(launchBuyAndLock('launch Example EX; description: buy and lock $500 for 30 days')).toBeNull();
});
it.each(['buy and lock $100','buy and lock $100 for 6 days','buy and lock $100 for 1826 days','buy and lock $0 for 30 days','do not buy and lock $100 for 30 days','buy and lock $100 for 30 days to @other','buy and lock $100 for 30 days or 60 days','dev buy $50; buy and lock $100 for 30 days','buy and lock $100 for 30 days; buy and lock $200 for 40 days'])('rejects ambiguous or invalid locking: %s',text=>expect(()=>launchBuyAndLock(text)).toThrow());
it('supports explicit month/year conventions, optional buy and independent bounded taxes',()=>{
 expect(launchBuyAndLock('buy and lock $100 for 1 month')?.devLock.firstUnlockAfter).toBe(2592000);
 expect(launchBuyAndLock('buy and lock 100 USDC for 1 year')?.devLock.firstUnlockAfter).toBe(31536000);
 expect(launchTaxesFromX('buy tax 3.25%; sell tax 10%')).toEqual({buyTaxBps:325,sellTaxBps:1000});
 expect(()=>launchTaxesFromX('buy tax 0.5%')).toThrow();expect(()=>launchTaxesFromX('buy tax 1.234%')).toThrow();
 expect(()=>parseNewLaunchInput({...fields,devLock:{lockBps:10000,firstUnlockAfter:2592000,interval:0,count:1}})).toThrow();
 expect(()=>parseNewLaunchInput({...fields,feeDestination:{platform:'wallet',address:creator,recipient:creator}})).toThrow('creator');
});
function fixture(){
 const now=Date.now(),blockHash=toHex(1,{size:32}),readAbi=[...portal9Abi,...portal9Abis.LineControl,...portal9Abis.QuoteRegistry,...portal9Abis.LaunchMath,...approvalAbi,...usdcAuthorizationAbi];
 const state={allowance:0n,allowances:{} as Record<string,bigint>,balance:1000n*10n**18n,pending:1,paused:false,badCode:false,reserved:false,delegated:false,termsHash:toHex(999,{size:32}),fee:0n};
 const call=vi.fn(async(tx:{to:Address;data:Hex})=>{
  if(tx.data.startsWith('0xcd922998')){
   const inputs=(getAbiItem({abi:portal9Abi,name:'launch'}) as AbiFunction).inputs;
   const [p,,signer,seed,fee]=decodeAbiParameters([...inputs,{type:'address'},{type:'address'},{type:'uint256'},{type:'uint256'}],('0x'+tx.data.slice(10)) as Hex) as unknown as [ReturnType<typeof portal9Params>,Address,Address,bigint,bigint];
   const d=portal9LaunchDigest(p,signer,{seed:String(seed),launchFee:String(fee)} as never);
   return encodeAbiParameters([{type:'bytes32'},{type:'uint256'}],[d.digest,d.total]);
  }
  const decoded=decodeFunctionData({abi:readAbi,data:tx.data}),name=decoded.functionName;let result:unknown;
  const wires:{[key:string]:string}={lineControl:portal9Addresses.LineControl,quoteRegistry:portal9Addresses.QuoteRegistry,feeRouter:portal9Addresses.FeeRouter};
  if(name in wires)result=wires[name];else if(name==='wired')result=true;else if(name==='launchesPaused')result=state.paused;
  else if(name==='isQuoteSymbol')result=state.reserved;else if(name==='admitted')result=true;else if(name==='revoked')result=false;else if(name==='decimals')result=6;
  else if(name==='priceUsd')result=[10n**18n,10n,true];else if(name==='previewTerms')result=[state.termsHash,10000n,3000,state.fee,10n**18n];
  else if(name==='predictToken')result=token;else if(name==='predictEscrow')result=escrow;else if(name==='hookInitCodeHash')result=toHex(88,{size:32});
  else if(name==='anchorTicks')result=[405200,376600];else if(name==='seedRange')result=[1n<<96n,-887200,405200,10n**24n];
  else if(name==='name')result='USDC';else if(name==='version')result='2';else if(name==='authorizationState')result=false;
  else if(name==='DOMAIN_SEPARATOR')result=hashDomain({domain:{name:'USDC',version:'2',chainId:5042n,verifyingContract:'0x3600000000000000000000000000000000000000'},types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}]}});
  else if(name==='allowance')result=state.allowances[tx.to.toLowerCase()]??state.allowance;else if(name==='approve')result=true;else if(name==='launch'||name==='launchWithPermit')result=token;else throw Error('Unexpected '+name);
  return encodeFunctionResult({abi:readAbi,functionName:name!,result} as never);
 });
 const rpc:LaunchReadRpc={call,chainId:async()=>5042,block:async(number=10n)=>({number,hash:blockHash,timestamp:BigInt(Math.floor(now/1000))}),code:async address=>{if(state.delegated&&address.toLowerCase()===creator.toLowerCase())return '0xef0100'+'12'.repeat(20) as Hex;const i=Object.values(deployment.addresses).findIndex(a=>a.toLowerCase()===address.toLowerCase());return i<0?'0x':state.badCode?'0x1234':toHex(0xffee00+i) as Hex;},balance:async()=>state.balance,nonce:async(_a,p)=>p?state.pending:1,fees:async()=>({maxFeePerGas:10_000_000_000n,maxPriorityFeePerGas:1n}),decimals:async()=>6,tokenBalance:async()=>10n**30n,estimateGas:async tx=>tx.to===PORTAL9?8000000n:60000n};
 const config:ArcConfig={rpcUrl:'https://unused.invalid',rpcFallbackUrls:[],readOnlyRpcUrls:[],checkpointNumber:1n,checkpointHash:blockHash,maxGas:5000000n,maxFeePerGas:100000000000n,maxHeadAgeSeconds:30};
 return {state,call,options:{identity:{owner:'1',address:creator},input:parseNewLaunchInput(fields),tokenSalt:salt,rpc,config,reservedWei:0n,activeTransaction:false,now}};
}
it('prepares, signs and resimulates one exact USDC launch without approvals',async()=>{
 const f=fixture(),test=privateKeyToAccount(('0x'+'12'.repeat(32)) as Hex);f.options.identity.address=test.address;
 const p=await prepareLaunch({...f.options,preferUsdcAuthorization:true,authorizationDeadline:Math.floor(f.options.now)-300000+1800000});
 expect(p.status).toBe('needs_setup');expect(p.steps.map(s=>s.kind)).toEqual(['launch']);expect(p.steps[0].gas).toBeNull();
 expect(BigInt(p.portal9!.deadline)*1000n).toBeLessThanOrEqual(BigInt(f.options.now+1500000));
 const typed=await checkedPortal9Authorization(f.options.rpc,BigInt(p.block),f.options.input,test.address,p.tokenSalt,p.hookSalt,p.quote!,p.portal9!),signature=await test.signTypedData(typed);
 const ready=await prepareLaunch({...f.options,verifiedHook:p,frozenQuote:p.quote,usdcAuthorization:signature});
 expect(ready.status).toBe('simulated');expect(ready.portal9).toEqual(p.portal9);expect(ready.steps).toHaveLength(1);
 expect(launchCall({kind:'launch',input:f.options.input,preview:ready,usdcAuthorization:signature} as never).data).toBe(ready.steps[0].call.data);
});
it('keeps delegated wallets on the direct route before any authorization is signed',async()=>{
 const f=fixture();f.state.delegated=true;
 const p=await prepareLaunch({...f.options,preferUsdcAuthorization:true});expect(p.portal9!.fundingMode).toBeUndefined();expect(p.steps[0].kind).toBe('approval');
 f.state.delegated=false;const signed=await prepareLaunch({...f.options,preferUsdcAuthorization:true});f.state.delegated=true;
 await expect(prepareLaunch({...f.options,verifiedHook:signed,frozenQuote:signed.quote})).rejects.toThrow('authorization type changed');
});
it('prepares a zero-opening-buy launch and reserves seed separately from gas',async()=>{
 const f=fixture(),p=await prepareLaunch(f.options);expect(p.portal).toBe(PORTAL9);expect(p.status).toBe('needs_setup');
 expect(p.quote?.devBuy).toBe('0');expect(p.portal9).toMatchObject({seed:'10000',maxSeed:'10500',minTokensOut:'0',launchFee:'0'});
 expect(p.steps.map(s=>s.kind)).toEqual(['approval','launch']);expect(p.devBuyWei).toBe(String(10500n*10n**12n));
 const params=decodeFunctionData({abi:portal9Abi,data:p.steps[1].call.data}).args![0] as any;
 expect(params.payout).toEqual({mode:0,wallet:creator,split:[],provider:zeroHash,subject:0n});expect(params.openingBuyQuote).toBe(0n);expect(params.openingBuyRecipient).toBe(zeroAddress);
 expect(launchNativeSpend(p.steps[1].call)).toBe(10500n*10n**12n);expect(portal9NativeSpend(p.quote!,p.portal9!)).toBe(10500n*10n**12n);
});
it('encodes and simulates atomic opening buy plus developer lock after setup',async()=>{
 const f=fixture();f.state.allowance=10n**30n;f.options.input=parseNewLaunchInput({...fields,devBuyUSDC:'100',devLock:{lockBps:10000,firstUnlockAfter:2592000,interval:0,count:1}});
 const p=await prepareLaunch(f.options);expect(p.status).toBe('simulated');expect(BigInt(p.portal9!.minTokensOut)).toBeGreaterThan(0n);
 const params=portal9Params(f.options.input,creator,salt,p.hookSalt,p.quote!,p.portal9!);expect(params.devLock).toEqual(f.options.input.devLock);expect(params.openingBuyQuote).toBe(100000000n);expect(params.openingBuyRecipient).toBe(creator);expect(params.payout.wallet).toBe(creator);
 expect(launchCall({kind:'launch',input:f.options.input,preview:p} as never).data).toBe(p.steps[0].call.data);
 expect(portal9Approvals(p.quote!,p.portal9!)[0].amount).toBe(100010500n);
});
it.each(['paused','badCode','pending','balance'] as const)('fails closed on %s before preparing a transaction',async key=>{
 const f=fixture();if(key==='pending')f.state.pending=2;else if(key==='balance')f.state.balance=100n;else f.state[key]=true;
 await expect(prepareLaunch(f.options)).rejects.toThrow();
});
it('freezes deadline, price-based buy amount, minimum output and hash across approval recovery',async()=>{
 const f=fixture(),p=await prepareLaunch(f.options);f.state.allowance=10n**30n;
 const recovered=await prepareLaunch({...f.options,portal:PORTAL9,frozenQuote:p.quote,verifiedHook:p});expect(recovered.portal9).toEqual(p.portal9);expect(recovered.hookSalt).toBe(p.hookSalt);
 f.state.termsHash=zeroHash;await expect(prepareLaunch({...f.options,portal:PORTAL9,frozenQuote:p.quote,verifiedHook:p})).rejects.toThrow('terms changed');
});
it('quotes a positive lower bound in either quote orientation',()=>{
 for(const direction of [true,false])expect(portal9OpeningMinimum(1n<<96n,10n**24n,10000n,100000000n,100,direction)).toBeGreaterThan(0n);
});
it('rejects reserved tickers before checking allowances or simulating approvals',async()=>{
 const f=fixture();f.state.reserved=true;f.options.input=parseNewLaunchInput({...fields,symbol:'USDC'});
 await expect(prepareLaunch(f.options)).rejects.toMatchObject({code:'SYMBOL_RESERVED'});
 const names=f.call.mock.calls.map(([tx])=>decodeFunctionData({abi:[...portal9Abi,...portal9Abis.LineControl,...portal9Abis.QuoteRegistry,...approvalAbi],data:tx.data}).functionName);
 expect(names).toContain('isQuoteSymbol');expect(names).not.toContain('allowance');expect(names).not.toContain('approve');expect(names).not.toContain('launch');
});
it('supports measured Portal 9 deployment gas with a 20% buffer and retains both caps',async()=>{
 const f=fixture();f.state.allowance=10n**30n;f.options.rpc.estimateGas=async()=>11_515_127n;
 const p=await prepareLaunch(f.options);expect(p.steps[0].gas).toBe('13818153');
 f.options.rpc.estimateGas=async()=>13_000_000n;await expect(prepareLaunch(f.options)).rejects.toMatchObject({code:'GAS_LIMIT'});
 f.options.rpc.estimateGas=async()=>11_515_127n;f.options.rpc.fees=async()=>({maxFeePerGas:40_000_000_000n,maxPriorityFeePerGas:1n});
 await expect(prepareLaunch(f.options)).rejects.toThrow('0.5 USDC');
});
it('recovers two separate approvals sequentially without changing the accepted funding',async()=>{
 const f=fixture();f.state.fee=1000000n;f.options.input=parseNewLaunchInput({...fields,pairToken:'EURC',devBuyUSDC:'100'});
 const first=await prepareLaunch(f.options),funding=portal9Approvals(first.quote!,first.portal9!);
 expect(first.steps.map(s=>s.kind)).toEqual(['approval','approval','launch']);
 expect(launchCall({kind:'approval',input:f.options.input,preview:first} as never).to.toLowerCase()).toBe(funding[0].address.toLowerCase());
 f.state.allowances[funding[0].address.toLowerCase()]=funding[0].amount;
 const recover={...f.options,portal:PORTAL9,frozenQuote:first.quote,verifiedHook:first};
 const second=await prepareLaunch(recover);
 expect(second.steps.map(s=>s.kind)).toEqual(['approval','launch']);
 expect(launchCall({kind:'approval',input:f.options.input,preview:second} as never).to.toLowerCase()).toBe(funding[1].address.toLowerCase());
 f.state.allowances[funding[1].address.toLowerCase()]=funding[1].amount;
 const ready=await prepareLaunch(recover);expect(ready.status).toBe('simulated');expect(ready.steps.map(s=>s.kind)).toEqual(['launch']);expect(ready.portal9).toEqual(first.portal9);
});
