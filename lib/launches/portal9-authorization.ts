import {concatHex,decodeAbiParameters,decodeFunctionResult,encodeAbiParameters,encodeFunctionData,getAbiItem,hashDomain,keccak256,parseAbi,parseAbiParameters,recoverTypedDataAddress,toHex,type Abi,type AbiFunction,type Address,type Hex} from 'viem';
import {PORTAL9,portal9Abi,portal9Addresses,portal9Params,type Portal9Terms} from './portal9';
import type {LaunchInput} from './input';
import type {LaunchQuote} from './quote';
import type {LaunchReadRpc} from './prepare';
import {LAUNCH_PAIRS} from './x-pair';
import {LaunchError} from './policy';
export const usdcAuthorizationAbi=parseAbi(['function name() view returns(string)','function version() view returns(string)','function DOMAIN_SEPARATOR() view returns(bytes32)','function authorizationState(address,bytes32) view returns(bool)']);
const output=parseAbiParameters('bytes32 digest,uint256 total');
export function portal9LaunchDigest(params:ReturnType<typeof portal9Params>,signer:Address,t:Portal9Terms){
 if(params.quote.toLowerCase()!==LAUNCH_PAIRS.USDC.address)throw new LaunchError('QUOTE_ASSET','Signed launch funding requires USDC.');
 const total=BigInt(t.seed)+params.openingBuyQuote+BigInt(t.launchFee),inputs=(getAbiItem({abi:portal9Abi,name:'launch'}) as AbiFunction).inputs;
 const typehash=keccak256(toHex('ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address signer,uint256 totalAmount,uint256 deadline)'));
 const digest=keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256,address,bytes32,address,uint256,uint256'),[typehash,5042n,PORTAL9,keccak256(encodeAbiParameters(inputs,[params])),signer,total,params.deadline]));
 const libraryCall=concatHex(['0xcd922998',encodeAbiParameters([...inputs,...parseAbiParameters('address,address,uint256,uint256')],[params,PORTAL9,signer,BigInt(t.seed),BigInt(t.launchFee)])]);
 return {digest,total,libraryCall};
}
export function portal9UsdcAuthorization(params:ReturnType<typeof portal9Params>,signer:Address,t:Portal9Terms,name:string,version:string){
 const {digest,total}=portal9LaunchDigest(params,signer,t);
 return {domain:{name,version,chainId:5042n,verifyingContract:LAUNCH_PAIRS.USDC.address as Address},primaryType:'ReceiveWithAuthorization' as const,types:{ReceiveWithAuthorization:[{name:'from',type:'address'},{name:'to',type:'address'},{name:'value',type:'uint256'},{name:'validAfter',type:'uint256'},{name:'validBefore',type:'uint256'},{name:'nonce',type:'bytes32'}]},message:{from:signer,to:PORTAL9,value:total,validAfter:0n,validBefore:params.deadline,nonce:digest}};
}
/** Independently verify domain, full launch digest, replay state and signature at one pinned block. */
export async function checkedPortal9Authorization(rpc:Pick<LaunchReadRpc,'call'>,block:bigint,input:LaunchInput,creator:Address,tokenSalt:Hex,hookSalt:Hex,quote:LaunchQuote,t:Portal9Terms,signature?:Hex){
 const params=portal9Params(input,creator,tokenSalt,hookSalt,quote,t);
 const abi:Abi=usdcAuthorizationAbi;
 const read=async<T>(name:string,args:unknown[]=[])=>decodeFunctionResult({abi,functionName:name,data:await rpc.call({from:creator,to:LAUNCH_PAIRS.USDC.address as Address,value:0n,data:encodeFunctionData({abi,functionName:name,args})},block)}) as T;
 const name=await read<string>('name'),version=await read<string>('version');
 const typed=portal9UsdcAuthorization(params,creator,t,name,version),{digest,total,libraryCall}=portal9LaunchDigest(params,creator,t);
 if(hashDomain({domain:typed.domain,types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}]}})!==await read<Hex>('DOMAIN_SEPARATOR'))throw new LaunchError('AUTH_DOMAIN','USDC authorization domain differs from the chain.');
 const raw=await rpc.call({from:creator,to:portal9Addresses.LaunchMath as Address,data:libraryCall,value:0n},block),[chainDigest,chainTotal]=decodeAbiParameters(output,raw);
 if(chainDigest!==digest||chainTotal!==total||await read<boolean>('authorizationState',[creator,digest]))throw new LaunchError('AUTH_CHANGED','Launch funding authorization changed or was already used. Reconcile before continuing.');
 if(signature){
  let recovered:Address;try{recovered=await recoverTypedDataAddress({...typed,signature});}catch{throw new LaunchError('AUTH_SIGNATURE','Invalid USDC funding signature.');}
  if(recovered.toLowerCase()!==creator.toLowerCase())throw new LaunchError('AUTH_SIGNATURE','USDC funding signature belongs to another wallet.');
 }
 return typed;
}
