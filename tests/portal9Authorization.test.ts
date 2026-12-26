import {expect,it} from 'vitest';
import {privateKeyToAccount} from 'viem/accounts';
import {decodeFunctionData,encodeAbiParameters,encodeFunctionResult,hashDomain,toHex,zeroHash,type Hex,type Abi} from 'viem';
import {checkedPortal9Authorization,portal9LaunchDigest,portal9UsdcAuthorization,usdcAuthorizationAbi} from '../lib/launches/portal9-authorization';
import {PORTAL9,portal9Params,encodePortal9Launch,portal9Abi} from '../lib/launches/portal9';
import {parseNewLaunchInput} from '../lib/launches/input';
import {launchCall,launchNativeSpend} from '../lib/launches/execution-checks';
import {LAUNCH_PAIRS} from '../lib/launches/x-pair';
const test=privateKeyToAccount(('0x'+'12'.repeat(32)) as Hex),creator=test.address,salt=toHex(1,{size:32});
const input=parseNewLaunchInput({name:'Example',symbol:'EX',imageURI:'https://pbs.twimg.com/media/example.jpg',devBuyUSDC:'100'});
const quote={symbol:'USDC' as const,address:LAUNCH_PAIRS.USDC.address,decimals:6,start:'2500000000',bond:'45000000000',devBuy:'100000000',block:'1'};
const terms={fundingMode:'usdc-authorization' as const,partsSalt:zeroHash,termsHash:zeroHash,seed:'10000',maxSeed:'10500',launchFee:'0',priceUsd:'1000000000000000000',treasuryBps:3000,deadline:'1999999999',minTokensOut:'1'};
const params=portal9Params(input,creator,salt,salt,quote,terms),typed=portal9UsdcAuthorization(params,creator,terms,'USDC','2');
function fixture(){
 const flags={badDomain:false,badDigest:false,used:false};
 const rpc={call:async(tx:{data:Hex})=>{
  if(tx.data.startsWith('0xcd922998')){const d=portal9LaunchDigest(params,creator,terms);return encodeAbiParameters([{type:'bytes32'},{type:'uint256'}],[flags.badDigest?zeroHash:d.digest,d.total]);}
  const {functionName}=decodeFunctionData({abi:usdcAuthorizationAbi,data:tx.data});
  const result=functionName==='name'?'USDC':functionName==='version'?'2':functionName==='authorizationState'?flags.used:flags.badDomain?zeroHash:hashDomain({domain:typed.domain,types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}]}});
  return encodeFunctionResult({abi:usdcAuthorizationAbi as Abi,functionName,result});
 }};
 const check=(signature?:Hex)=>checkedPortal9Authorization(rpc,1n,input,creator,salt,salt,quote,terms,signature);
 return {flags,check};
}
it('binds exact USDC spend, recipient, deadline and full params into one authorization',async()=>{
 const {check}=fixture(),actual=await check();expect(actual).toEqual(typed);
 expect(actual.message).toMatchObject({from:creator,to:PORTAL9,value:100010000n,validAfter:0n,validBefore:1999999999n});
 const signature=await test.signTypedData(actual);expect(await check(signature)).toEqual(actual);
 const data=encodePortal9Launch(input,creator,salt,salt,quote,terms,signature),decoded=decodeFunctionData({abi:portal9Abi,data});
 expect(decoded.functionName).toBe('launchWithPermit');expect(decoded.args?.[1]).toMatchObject({signer:creator,nonce:0n,signature});
 expect(launchNativeSpend({to:PORTAL9,data})).toBe(100010500n*10n**12n);
});
it.each(['badDomain','badDigest','used'] as const)('refuses changed or consumed authorization: %s',async flag=>{
 const f=fixture();f.flags[flag]=true;await expect(f.check()).rejects.toThrow();
});
it('refuses another signer, altered spend and altered metadata',async()=>{
 const {check}=fixture();
 for(const signature of [await privateKeyToAccount(('0x'+'13'.repeat(32)) as Hex).signTypedData(typed),await test.signTypedData({...typed,message:{...typed.message,value:1n}}),await test.signTypedData(portal9UsdcAuthorization({...params,name:'Different'},creator,terms,'USDC','2'))])await expect(check(signature)).rejects.toThrow('another wallet');
});
it('requires a durable funding signature to encode a signed transaction',()=>{
 expect(()=>launchCall({kind:'launch',input,preview:{portal:PORTAL9,portal9:terms,quote,creator,tokenSalt:salt,hookSalt:salt}} as never)).toThrow('signature missing');
});
it('keeps old accepted direct launches on their original path',()=>{
 const {fundingMode,...direct}=terms;void fundingMode;
 expect(decodeFunctionData({abi:portal9Abi,data:encodePortal9Launch(input,creator,salt,salt,quote,direct)}).functionName).toBe('launch');
});
