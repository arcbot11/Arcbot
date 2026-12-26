import {expect,it,vi} from 'vitest';
import {encodeAbiParameters,encodeEventTopics,parseAbi,parseAbiParameters,toHex,zeroHash,type Address,type Hex} from 'viem';
import {verifyPortal9Mined} from '../lib/launches/portal9-mined';
import {PORTAL9,portal9Abi,portal9Abis,portal9Addresses} from '../lib/launches/portal9';
import {parseNewLaunchInput,launchFingerprint} from '../lib/launches/input';
import {poolId} from '../lib/arc/routing';
import {ARC_USDC} from '../lib/arc/config';
import type {LaunchStepTerms} from '../lib/launches/execution-types';
const creator='0x1111111111111111111111111111111111111111' as Address,token='0x2222222222222222222222222222222222222222' as Address,escrow='0x3333333333333333333333333333333333333333' as Address,hook='0x4444444444444444444444444444444444444444' as Address,locker='0x5555555555555555555555555555555555555555' as Address;
const transferAbi=parseAbi(['event Transfer(address indexed from,address indexed to,uint256 value)']);
function event(abi:any,name:string,address:Address,args:Record<string,unknown>){const def=abi.find((e:any)=>e.type==='event'&&e.name===name);return {address,topics:encodeEventTopics({abi,eventName:name,args} as never) as [Hex,...Hex[]],data:encodeAbiParameters(def.inputs.filter((x:any)=>!x.indexed),def.inputs.filter((x:any)=>!x.indexed).map((x:any)=>args[x.name]))};}
function fixture(lock=true,buy=true){
 const input=parseNewLaunchInput({name:'Example',symbol:'EX',imageURI:'https://pbs.twimg.com/media/example.jpg',devBuyUSDC:buy?'100':'0',...(lock?{devLock:{lockBps:10000,firstUnlockAfter:2592000,interval:0,count:1}}:{})});
 const id=poolId({protocol:'v4',currency0:token,currency1:ARC_USDC,fee:0x800000,tickSpacing:200,hooks:hook});
 const t={partsSalt:zeroHash,termsHash:toHex(1,{size:32}),seed:'10000',maxSeed:'10500',launchFee:'0',priceUsd:String(10n**18n),treasuryBps:3000,deadline:'2000000000',minTokensOut:buy?'1':'0',predictedLocker:locker};
 const preview={portal:PORTAL9,creator,quote:{symbol:'USDC',address:ARC_USDC,decimals:6,devBuy:buy?'100000000':'0'},portal9:t,predictedToken:token,predictedHook:hook,predictedSplitter:escrow,fingerprint:launchFingerprint({owner:'1',address:creator},input)};
 const terms={requestId:'test',index:0,kind:'launch',input,preview} as unknown as LaunchStepTerms,record={hook,escrow,locker,quote:ARC_USDC,poolId:id,positionId:1n,tickStart:405200,tickBond:376600,tokenIsToken0:true},bought=buy?10n**18n:0n;
 const launched={token,creator,launcher:creator,quote:ARC_USDC,poolId:id,hook,escrow,locker,positionId:1n,payoutMode:0,payoutHash:zeroHash,identityKey:zeroHash,buyTax:100,sellTax:100,alloc:[10000,0,0,0],treasuryBps:3000,tickStart:405200,tickBond:376600,quotePriceUsd:10n**18n,launchFee:0n};
 const stored={token,beneficiary:creator,lockedAt:1000n,firstUnlock:2593000n,amount:bought,released:0n,interval:0,count:1};
 const transfer=(a:Address,from:Address,to:Address,value:bigint)=>event(transferAbi,'Transfer',a,{from,to,value});
 const logs=[event(portal9Abi,'Launched',PORTAL9,launched),event(portal9Abi,'SeedBurned',PORTAL9,{token,quoteIn:10000n,tokensBurned:100n}),transfer(ARC_USDC,creator,PORTAL9,10000n+(buy?100000000n:0n))];
 if(buy){logs.push(event(portal9Abi,'OpeningBuy',PORTAL9,{token,recipient:creator,quoteIn:100000000n,tokensOut:bought}));logs.push(transfer(token,hook,lock?portal9Addresses.VestingVault as Address:creator,bought));}
 if(lock)logs.push(event(portal9Abis.VestingVault,'Locked',portal9Addresses.VestingVault as Address,{id:7n,token,beneficiary:creator,depositor:PORTAL9,amount:bought,firstUnlock:stored.firstUnlock,interval:0,count:1}));
 const receipt={transactionHash:toHex(99,{size:32}),blockNumber:10n,logs} as any;
 const client={getBlock:vi.fn(async()=>({timestamp:1000n})),readContract:vi.fn(async({functionName}:any):Promise<any>=>{if(functionName==='poolManager')return '0x8366a39cc670b4001a1121b8f6a443a643e40951';if(functionName==='launches')return record;if(functionName==='isPortal9Launch')return true;if(functionName==='configOf')return {mode:0,wallet:creator,split:[],provider:zeroHash,subject:0n};if(functionName==='totalSupply')return 10n**27n;if(functionName==='getLock')return stored;if(functionName==='token')return token;if(functionName==='quote')return ARC_USDC;if(functionName==='portal')return PORTAL9;if(functionName==='escrow')return escrow;throw Error(functionName);})};
 return {terms,receipt,client,stored,logs,launched,run:()=>verifyPortal9Mined(client as any,creator,receipt,terms)};
}
it('verifies purchased tokens delivered into the exact immutable developer lock',async()=>{
 const f=fixture();expect(await f.run()).toMatchObject({token,creator,quoteSpent:'100010000',seedQuoteSpent:'10000',devBuyReceived:String(10n**18n),developerLock:{id:'7',beneficiary:creator,amount:String(10n**18n),firstUnlock:'2593000'}});
});
it('accepts optional zero opening buys and unlocked purchases',async()=>{
 const zero=fixture(false,false);expect(await zero.run()).toMatchObject({devBuyReceived:'0',quoteSpent:'10000'});
 const bought=fixture(false,true);expect((await bought.run()).developerLock).toBeUndefined();
});
it('reconciles direct settlement into PoolManager and rejects a different destination',async()=>{
 const f=fixture(),manager='0x8366a39cc670b4001a1121b8f6a443a643e40951' as Address;
 f.logs[2]=event(transferAbi,'Transfer',ARC_USDC,{from:creator,to:manager,value:100010000n});
 expect(await f.run()).toMatchObject({quoteSpent:'100010000'});
 f.logs[2]=event(transferAbi,'Transfer',ARC_USDC,{from:creator,to:token,value:100010000n});
 await expect(f.run()).rejects.toThrow('funding destination');
});
it.each(['beneficiary','amount','release','schedule','storedToken','split','seed','buy','spend','allocation','record'] as const)('rejects mismatched %s evidence',async kind=>{
 const f=fixture(),original=f.client.readContract.getMockImplementation()!;
 if(kind==='beneficiary')f.stored.beneficiary=token;if(kind==='amount')f.stored.amount-=1n;if(kind==='release')f.stored.released=1n;if(kind==='schedule')f.stored.firstUnlock+=1n;if(kind==='storedToken')f.stored.token=creator;
 if(kind==='split')f.client.readContract.mockImplementation(async(a:any)=>a.functionName==='configOf'?{mode:1,wallet:creator,split:[],provider:zeroHash,subject:0n}:original(a));
 if(kind==='record')f.client.readContract.mockImplementation(async(a:any)=>a.functionName==='isPortal9Launch'?false:original(a));
 if(kind==='seed')f.logs.splice(1,1);if(kind==='buy')f.logs.splice(3,1);if(kind==='spend')f.logs.splice(2,1);
 if(kind==='allocation'){f.launched.alloc=[0,10000,0,0];f.logs[0]=event(portal9Abi,'Launched',PORTAL9,f.launched);}
 await expect(f.run()).rejects.toThrow();
});
