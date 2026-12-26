import { assertPortal8Claim, portal8ClaimAmounts } from '../launches/portal8-claims';
import {assertPortal9Claim,portal9ClaimAmounts} from '../launches/portal9-claims';
import {FeeClaimError,verifyCreatorToken,assertClaimCall,claimedAmounts} from "../launches/fees";
import {staleUnsigned} from "./unsigned-recovery";
import {operationDiagnostic} from '../operation-diagnostics';
import {WalletChangeError,recheckUnsignedCall} from './external-spending';
import {verifyExternalSignature} from './external-signature';
import {approvalReceiptMatches} from './approval-delivery';
import { otcDepositConfirmed } from "./deposit-confirmation";
import { ARC_NATIVE_TRANSFER, verifyArcUsdcDelivery } from "../arc/usdc-delivery";
import { settlementFailure,withdrawalFailure } from "./settlement-error";
import { baseTransport } from "../base/transport";
import { otcWorkerUrl } from "../project-config";
import { nativeSpend } from "./native-spend";
import { ARC_ROUTER, ARC_ROUTER_CODE_HASH } from "../arc/routing";
import { socialAuthority } from "../arc/social-authority";
import { BASE_USDC, baseUsdcAbi } from "../base/usdc";
import { tokenTransfer, transferAbi, verifyTransferReturn, verifyTransferDelivery } from "./token-delivery";
import { CdpClient } from "@coinbase/cdp-sdk";
import { signWithAuthRecovery } from "./signing";
import { createPublicClient, getAddress, keccak256, parseTransaction, recoverTransactionAddress, serializeTransaction, parseEventLogs, decodeFunctionData, parseAbi, type Address, type Hex } from "viem";
import { arcConfigFromEnv, ARC_USDC } from "../arc/config";
import { createArcRpc, checkArcRpc } from "../arc/rpc";
import { arcTransport } from "../arc/transport";
import { baseConfigFromEnv } from "../base/config";
import { createBaseRpc, checkBaseRpc } from "../base/rpc";
import type { BaseTransaction } from "../base/transfers";
import { exactAmount } from "../arc/amounts";
import { type Chain, type Listing, type Order, type Transaction, type Wallet, locked, lockedBaseUsdc, paymentAsset, walletId, QUOTE_MS } from "./model";
import { PAYMENT_ABI, orderHash, paymentCall, approvalCall, payoutCall } from "./transactions";
import { repository } from "./repository";

const required = (key: string) => { const value = process.env[key]?.trim(); if (!value) throw new Error(`${key} is not configured.`); return value; };
const tradeApprovalAbi=parseAbi(["function approve(address,uint256) returns (bool)","function approve(address,address,uint160,uint48)","function allowance(address,address) view returns (uint256)","function allowance(address,address,address) view returns (uint160,uint48,uint48)"]);
export function walletTransferConfiguration(chain: Chain) {
  required("CDP_API_KEY_ID"); required("CDP_API_KEY_SECRET"); required("CDP_WALLET_SECRET");
  otcWorkerUrl(); repository();
  return chain === 5042 ? arcConfigFromEnv() : baseConfigFromEnv();
}
export function otcConfiguration(_requireEnabled = true) {
  const router = getAddress(required("OTC_BASE_PAYMENT_ROUTER"));
  const feeRecipient = getAddress(required("OTC_FEE_WALLET"));
  const routerCodeHash = required("OTC_BASE_ROUTER_CODE_HASH") as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(routerCodeHash) || /^0x0{40}$/i.test(router) || /^0x0{40}$/i.test(feeRecipient)) throw new Error("Invalid OTC payment configuration.");
  required("CDP_API_KEY_ID"); required("CDP_API_KEY_SECRET"); required("CDP_WALLET_SECRET");
  otcWorkerUrl(); repository();
  return { router, feeRecipient, routerCodeHash, arc: arcConfigFromEnv(), base: baseConfigFromEnv() };
}
export function chainClient(chain: Chain) {
  // Execution and settlement retain normal eth_call semantics. Trace fallback
  // is for discovery and quotes, never evidence of affordability or delivery.
  return createPublicClient({ transport: chain === 5042 ? arcTransport(arcConfigFromEnv(),{traceFallback:false}) : baseTransport(baseConfigFromEnv()) });
}
type BalanceSnapshot={balanceWei:string;block:string;nonce:number;pendingNonce:number};
const snapshotRequests=new Map<string,Promise<BalanceSnapshot>>();
export function balanceSnapshot(chain:Chain,address:string):Promise<BalanceSnapshot>{
  const key=`${chain}:${getAddress(address)}`,pending=snapshotRequests.get(key);if(pending)return pending;
  const request=readBalanceSnapshot(chain,address).finally(()=>{if(snapshotRequests.get(key)===request)snapshotRequests.delete(key);});
  snapshotRequests.set(key,request);return request;
}
async function readBalanceSnapshot(chain: Chain, address: string) {
  const owner = getAddress(address);
  const head = chain === 5042 ? await checkArcRpc(createArcRpc(arcConfigFromEnv()),arcConfigFromEnv()) : await checkBaseRpc(createBaseRpc(baseConfigFromEnv()),baseConfigFromEnv());
  const client = chainClient(chain);
  const [balance, nonce, pendingNonce] = await Promise.all([client.getBalance({address:owner,blockNumber:head.number}), client.getTransactionCount({address:owner,blockTag:"latest"}),client.getTransactionCount({address:owner,blockTag:"pending"})]);
  if ((await client.getBlock({blockNumber:head.number})).hash !== head.hash) throw new Error("Balance snapshot changed.");
  return { balanceWei: balance.toString(), block: head.number.toString(), nonce, pendingNonce };
}
export async function verifyRouter(requireEnabled = true) {
  const config = otcConfiguration(requireEnabled), client = chainClient(8453);
  await checkBaseRpc(createBaseRpc(config.base),config.base);
  const [code, recipient] = await Promise.all([client.getCode({address:config.router}),client.readContract({address:config.router,abi:PAYMENT_ABI,functionName:"feeRecipient"})]);
  if (!code || keccak256(code).toLowerCase() !== config.routerCodeHash.toLowerCase() || recipient.toLowerCase() !== config.feeRecipient.toLowerCase()) throw new Error("Base payment contract does not match the configured deployment.");
  return config;
}
export async function baseUsdcBalance(address: string, block: string) {
  return (await chainClient(8453).readContract({address: BASE_USDC, abi: baseUsdcAbi, functionName: "balanceOf", args: [getAddress(address)], blockNumber: BigInt(block)})).toString();
}
export async function verifyUsdcRouter(router: Address) {
  const token = await chainClient(8453).readContract({address: router, abi: PAYMENT_ABI, functionName: "usdc"});
  if (token.toLowerCase() !== BASE_USDC.toLowerCase()) throw new Error("Base payment contract does not support native USDC.");
}
async function verifyUsdcCoverage(order: Order, w: Wallet, block: string) {
  if (BigInt(w.usdcHolds?.[order.id] ?? "0") !== BigInt(order.totalWei) || BigInt(await baseUsdcBalance(order.buyer, block)) < lockedBaseUsdc(w)) throw new Error("Base USDC reservation is not covered.");
}
export async function ethPrice() {
  const response = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot",{cache:"no-store",signal:AbortSignal.timeout(6000)});
  if (!response.ok) throw new Error("ETH/USD price is unavailable.");
  const json = await response.json();
  if (json?.data?.base !== "ETH" || json?.data?.currency !== "USD" || typeof json.data.amount !== "string") throw new Error("Invalid ETH/USD price response.");
  return { ethUsdMicros: exactAmount(json.data.amount,6).toString(), priceAt: Date.now() };
}
export type Call = {from:Address;to:Address;data:Hex;value:bigint};
export async function prepareCall(chain: Chain, call: Call, allowGasShortfall=false, estimateUnfundedNative=false, launchContext?: {owner: string; terms: NonNullable<Transaction["launchStep"]>}) {
  const launchTerms = launchContext?.terms;
  const spend = nativeSpend(chain, call);
  const snapshot = await balanceSnapshot(chain,call.from);
  if (snapshot.nonce !== snapshot.pendingNonce) throw new Error("Wallet has a pending transaction.");
  const client = chainClient(chain), blockNumber = BigInt(snapshot.block);
  // OTC quote only: estimate EOA transfer execution with zero value when the
  // buyer is underfunded, but price Base's extra fees using the actual envelope.
  // The caller must check full affordability before saving a quote. Signing and
  // reservations retain their independent balance checks.
  if(estimateUnfundedNative){
    if(chain!==8453||call.data!=="0x"||!allowGasShortfall)throw new Error("Invalid native funding estimate.");
    const code=await client.getCode({address:call.to,blockNumber});
    if(code&&code!=="0x")throw new Error("OTC settlement requires standard EVM wallets.");
  }
  if(!estimateUnfundedNative&&BigInt(snapshot.balanceWei)<spend)throw new Error("Not enough funds for the amount and gas.");
  const simulationValue=estimateUnfundedNative?0n:call.value;
  const simulation=await client.call({account:call.from,to:call.to,data:call.data,value:simulationValue,blockNumber});
  if (call.data.startsWith("0x095ea7b3")) verifyTransferReturn(simulation.data);
  if(call.data.startsWith("0xa9059cbb")){ tokenTransfer(call.data,call.value); verifyTransferReturn(simulation.data); }
  const gas = ((await client.estimateGas({account:call.from,to:call.to,data:call.data,value:simulationValue,blockNumber}))*120n+99n)/100n;
  const fees = await client.estimateFeesPerGas({type:"eip1559",chain:null});
  const config = chain === 5042 ? arcConfigFromEnv() : baseConfigFromEnv();
  const maxGas = launchTerms?.kind === "launch" && chain === 5042 ? (await import("../launches/execution-checks")).launchGasLimit(launchTerms) : config.maxGas;
  if (gas <= 0n || gas > maxGas || fees.maxFeePerGas <= 0n || fees.maxFeePerGas > config.maxFeePerGas || fees.maxPriorityFeePerGas < 0n || fees.maxPriorityFeePerGas > fees.maxFeePerGas) throw new Error("Gas exceeds the configured policy.");
  const tx = {chainId:chain,type:"eip1559" as const,to:call.to,data:call.data,value:call.value,nonce:snapshot.nonce,gas,...fees};
  if (launchTerms) {
    const checks = await import("../launches/execution-checks");
    checks.assertLaunchEnabled();
    checks.assertLaunchTransaction(launchContext!.owner, call.from, serializeTransaction(tx), launchTerms);
  }
  let gasWei = gas * fees.maxFeePerGas;
  if (chain === 8453) {
    const base = baseConfigFromEnv();
    const extra = await createBaseRpc(base).extraFees(tx as BaseTransaction,blockNumber);
    if (extra.l1FeeUpperBoundWei < 0n || extra.operatorFeeWei < 0n) throw new Error("Invalid Base fee estimate.");
    gasWei += 2n * (extra.l1FeeUpperBoundWei + extra.operatorFeeWei);
    gasWei *= 2n; // Reserve headroom before signing; unused ETH stays in the payer wallet.
    if (gasWei > base.maxTotalFeeWei) throw new Error("Base fees exceed the configured cap.");
  }
  if (!allowGasShortfall && BigInt(snapshot.balanceWei) < spend + gasWei) throw new Error("Not enough funds for the amount and gas.");
  return { unsigned:serializeTransaction(tx), gasWei:gasWei.toString(), reserveWei:(spend+gasWei).toString(), snapshot };
}
export async function verifyRaw(raw: Hex, unsigned: Hex, sender: string) {
  if (!raw.startsWith("0x02")) throw new Error("Expected an EIP-1559 transaction.");
  const parsed = parseTransaction(raw);
  // Re-serialize only the authorized transaction fields, discarding the signature.
  if (parsed.type !== "eip1559" || serializeTransaction({ type:"eip1559", chainId:parsed.chainId, to:parsed.to, data:parsed.data,
    value:parsed.value, nonce:parsed.nonce, gas:parsed.gas, maxFeePerGas:parsed.maxFeePerGas, maxPriorityFeePerGas:parsed.maxPriorityFeePerGas, accessList:parsed.accessList }) !== unsigned
    || (await recoverTransactionAddress({serializedTransaction:raw as `0x02${string}`})).toLowerCase() !== sender.toLowerCase()) throw new Error("Signer returned a different transaction.");
  return keccak256(raw);
}
async function escrowDepositReadyForPayout(record: Transaction) {
  if (record.chainId !== 5042 || record.escrowRef?.step !== "arc") return true;
  const { escrowTxId } = await import("./escrow-model");
  const repo = repository();
  const order = await repo.read<Order>({ id: record.escrowRef.orderId! });
  const listing = await repo.read<Listing>({ id: record.escrowRef.listingId });
  if (!order?.escrow || !listing?.escrow || order.listingId !== listing.id) return false;
  const deposit = await repo.read<Transaction>({ id: escrowTxId(listing, "deposit", order) });
  return !!deposit && deposit.status === "completed" && await otcDepositConfirmed(chainClient(8453), deposit);
}
/** Persisted unsigned bytes and a wallet lease precede signing; persisted signed bytes precede every broadcast. */
export async function advanceTransaction(id: string, receiptOnly = false):Promise<Transaction> {
  const repo=repository(),lease=crypto.randomUUID();
  const startedAt=Date.now();
  if(!receiptOnly&&!await repo.command<boolean>('recovery_acquire',{id,lease}))return repo.read<Transaction>({id});
  try{return await advanceTransactionAttempt(id,receiptOnly,receiptOnly?undefined:lease);}
  catch(error){
    await operationDiagnostic({requestId:id,channel:'worker',stage:'recovery',startedAt,error});
    if(error instanceof WalletChangeError){
      const repo=repository(),tx=await repo.read<Transaction>({id});
      if(tx?.recoveryVersion===1&&tx.signingStartedAt===undefined&&!tx.raw&&!tx.hash&&(!tx.escrowRef||['fund','deposit'].includes(tx.escrowRef.step))&&!tx.orderId)
        return repo.command<Transaction>('abort_changed_request',{id,reason:error.reason});
    }
    throw error;
  }finally{if(!receiptOnly)await repo.command('recovery_release',{id,lease}).catch(()=>undefined);}
}
async function advanceTransactionAttempt(id:string,receiptOnly:boolean,lease?:string):Promise<Transaction>{
  const repo=repository(); let record=await repo.read<Transaction>({id});
  if(!record)throw Error('Transaction missing.');
  if (["completed","reverted","cancelled"].includes(record.status)) return record;
  if(receiptOnly&&(!record.raw||!record.hash||record.status!=="submitted"))return record;
  if(record.recoveryVersion===1&&record.signingStartedAt===undefined&&!record.raw&&!record.escrowRef&&!record.orderId&&staleUnsigned(record))return repo.command<Transaction>("cancel_unsigned_trade",{id});
  walletTransferConfiguration(record.chainId);
  // A prior fee version may win while its replacement is being signed. Check
  // all persisted hashes before signing or rebroadcasting anything else.
  for(const attempt of record.previousSigned??[]){
    if(attempt.hash===record.hash)continue;
    const client=chainClient(record.chainId);
    const evidence=await client.getTransactionReceipt({hash:attempt.hash as Hex}).catch(error=>{if(error?.name==="TransactionReceiptNotFoundError")return null;throw error;});
    if(evidence&&(await client.getBlock({blockNumber:evidence.blockNumber})).hash===evidence.blockHash){record=await repo.command<Transaction>("select_mined_attempt",{id,hash:attempt.hash});break;}
  }
  if (["approval", "payment"].includes(record.leg) && !record.raw) {
    const config=await verifyRouter(false),order=await repo.read<Order>({id:record.orderId!});
    if(order.router.toLowerCase()!==config.router.toLowerCase()||order.feeRecipient.toLowerCase()!==config.feeRecipient.toLowerCase())throw new Error("Payment configuration changed. Recovery required.");
  }
  const tx=parseTransaction(record.unsigned as Hex);
  if ((!record.externalReplacement&&(tx.type !== "eip1559"||tx.chainId!==record.chainId)) || (tx.chainId!==undefined&&tx.chainId !== record.chainId)) throw new Error("Stored transaction chain mismatch.");
  if(record.orderId){
    const order=await repo.read<Order>({id:record.orderId});
    const expected=record.leg==="approval"?approvalCall(order):record.leg==="payment"?paymentCall(order):payoutCall(order);
    if(tx.to?.toLowerCase()!==expected.to.toLowerCase()||(tx.value??0n)!==expected.value||(tx.data??"0x")!==expected.data||record.wallet.toLowerCase()!==expected.from.toLowerCase())throw new Error("Stored settlement transaction does not match the order.");
  }
  // Reconcile a prior signing attempt using its exact bytes and original idempotency keys.
  // Its authorization was fenced before CDP was called; fresh simulation/nonce checks
  // must not prevent retrieval after the deadline or an already-mined submission.
  if (!record.raw && record.signingStartedAt!==undefined) {
    const cdp=new CdpClient({apiKeyId:required("CDP_API_KEY_ID"),apiKeySecret:required("CDP_API_KEY_SECRET"),walletSecret:required("CDP_WALLET_SECRET")});
    const {signature}=await signWithAuthRecovery(record.signingRevision?`${id}:fees:${record.signingRevision}`:id,idempotencyKey=>cdp.evm.signTransaction({address:getAddress(record.wallet),transaction:record.unsigned as Hex,idempotencyKey}));
    const hash=await verifyRaw(signature as Hex,record.unsigned as Hex,record.wallet);
    record=await repo.command<Transaction>("sign",{id,raw:signature,hash,unsigned:record.unsigned});
  }
  if (!record.raw) {
    if(record.leg==="bridge"){
      if(!record.bridgeStep)throw Error("Bridge review missing.");
      (await import("../bridge/bot-call")).assertBotBridge(record.wallet,record.chainId,record.unsigned,record.bridgeStep);
      await (await import("../bridge/prepare")).revalidate(record.bridgeStep);
    }
    if(record.leg==="launch") await (await import("../launches/service")).assertLaunchSigning(record);
    const snapshot=await balanceSnapshot(record.chainId,record.wallet);
    if (!await escrowDepositReadyForPayout(record)) return record;
    if(record.sourceRequestId){
      const authority=await socialAuthority(record.sourceRequestId);
      if(authority.recoveryOnly||authority.owner!==record.owner||authority.wallet.toLowerCase()!==record.wallet.toLowerCase())throw new Error("Social command authorization changed.");
    }
    if (snapshot.nonce !== tx.nonce || snapshot.pendingNonce !== snapshot.nonce) throw new WalletChangeError('nonce_changed');
    const w=await repo.read<Wallet>({id:walletId(record.chainId,record.wallet)});
    if (!w || w.activeTx !== id) throw new Error('Wallet transaction lease mismatch.');
    if (BigInt(snapshot.balanceWei)<locked(w)) throw new WalletChangeError('balance_changed');
    if(record.leg==="swap"){
      if(record.chainId!==5042||tx.to?.toLowerCase()!==ARC_ROUTER.toLowerCase())throw new Error("Invalid Arc swap target.");
      const code=await chainClient(5042).getCode({address:ARC_ROUTER});
      if(!code||keccak256(code)!==ARC_ROUTER_CODE_HASH)throw new Error("Arc router code changed.");
      await recheckUnsignedCall(()=>chainClient(5042).call({account:getAddress(record.wallet),to:tx.to,data:tx.data,value:tx.value}));
    }
    if(record.escrowRef)await (await import("./escrow-runtime")).assertEscrowTransaction(record);
    if(!record.escrowRef&&!await repo.identity(record.owner,record.wallet))throw new Error("Wallet ownership or active status changed before signing.");
    await (await import("../fee-report/authorize")).authorizeFeeTransaction({get:async <T extends import("./model").RecordValue>(id:string)=>repo.read<T|null>({id}),put:async()=>{throw Error("Read only");}},record,Date.now(),BigInt(snapshot.balanceWei));
    const minimumReserve = nativeSpend(record.chainId, tx) + (tx.gas ?? 0n) * (tx.maxFeePerGas ?? 0n);
    if (BigInt(w.holds[record.holdId] ?? "0") < minimumReserve) throw new Error("Transaction amount and gas exceed its reservation.");
    if (record.orderId && ["approval", "payment"].includes(record.leg)) {
      const order = await repo.read<Order>({id: record.orderId});
      if (paymentAsset(order) === "USDC") {
        await verifyUsdcRouter(getAddress(order.router));
        await verifyUsdcCoverage(order, w, snapshot.block);
      }
    }
    if(record.leg==="send"&&tokenTransfer(tx.data,tx.value)){
      const transfer=tokenTransfer(tx.data,tx.value)!;
      const balance=await chainClient(record.chainId).readContract({address:tx.to!,abi:transferAbi,functionName:'balanceOf',args:[getAddress(record.wallet)],blockNumber:BigInt(snapshot.block)});
      if(balance<transfer.amount)throw new WalletChangeError('balance_changed');
      if(!record.escrowRef&&record.chainId===8453&&tx.to?.toLowerCase()===BASE_USDC.toLowerCase()){
        const transfer=tokenTransfer(tx.data,tx.value)!;
        if(BigInt(w.usdcHolds?.[record.holdId]??"0")!==transfer.amount||BigInt(await baseUsdcBalance(record.wallet,snapshot.block))<lockedBaseUsdc(w))throw new WalletChangeError('balance_changed');
      }
      const simulation=await recheckUnsignedCall(()=>chainClient(record.chainId).call({account:getAddress(record.wallet),to:tx.to,data:tx.data,value:tx.value,blockNumber:BigInt(snapshot.block)}));
      verifyTransferReturn(simulation.data);
    }
    if(record.leg==="claim"){
      if(record.chainId!==5042||!record.creatorClaim)throw Error("Invalid creator claim.");
      if(record.creatorClaim.vesting){
        const vesting=await import('../launches/vesting');
        try{await vesting.verifyVestingTransaction(record,createArcRpc(arcConfigFromEnv()),BigInt(snapshot.block),tx);}
        catch(error){if(error instanceof vesting.VestingError)throw new WalletChangeError('claim_entitlement_changed');throw error;}
      }else if(record.creatorClaim.sponsored){
        await (await import("../fee-report/execution")).verifySponsoredFee(record);
      }else if(record.creatorClaim.reward){
        await (await import("../launches/reward-service")).verifyRewardTransaction(record,BigInt(snapshot.block));
      }else{
      const launch=await verifyCreatorToken(getAddress(record.wallet),getAddress(record.creatorClaim.token),createArcRpc(arcConfigFromEnv()),BigInt(snapshot.block)).catch(error=>{
        if(error instanceof FeeClaimError)throw new WalletChangeError('claim_entitlement_changed');
        throw error; // Provider uncertainty must remain recoverable.
      });
      if(record.creatorClaim.portal9){
        if(JSON.stringify(launch.portal9)!==JSON.stringify(record.creatorClaim.portal9)||launch.splitter.toLowerCase()!==record.creatorClaim.splitter.toLowerCase())throw new WalletChangeError('claim_entitlement_changed');
        assertPortal9Claim(launch.splitter,tx);
      }else if(record.creatorClaim.portal8){
        if(JSON.stringify(launch.portal8)!==JSON.stringify(record.creatorClaim.portal8)||launch.splitter.toLowerCase()!==record.creatorClaim.splitter.toLowerCase())throw new WalletChangeError('claim_entitlement_changed');
        assertPortal8Claim(launch.splitter,tx);
      }else {if(launch.portal8||launch.portal9)throw new WalletChangeError('claim_entitlement_changed');assertClaimCall(record.wallet,launch.splitter,tx);}
      }
      await recheckUnsignedCall(()=>chainClient(5042).call({account:getAddress(record.wallet),to:tx.to,data:tx.data,value:0n}));
    }
    if(record.leg==="allowance"){
      const simulation=await recheckUnsignedCall(()=>chainClient(record.chainId).call({account:getAddress(record.wallet),to:tx.to,data:tx.data,value:tx.value,blockNumber:BigInt(snapshot.block)}));
      if(tx.data?.startsWith("0x095ea7b3"))verifyTransferReturn(simulation.data);
    }
    const cdp=new CdpClient({apiKeyId:required("CDP_API_KEY_ID"),apiKeySecret:required("CDP_API_KEY_SECRET"),walletSecret:required("CDP_WALLET_SECRET")});
    if(record.recoveryVersion===1){
      const fenced=await repo.command<Transaction>("begin_signing",{id});
      if(fenced.status==="cancelled")return fenced;
    }
    const {signature}=await signWithAuthRecovery(id,idempotencyKey=>cdp.evm.signTransaction({address:getAddress(record.wallet),transaction:record.unsigned as Hex,idempotencyKey}));
    const hash=await verifyRaw(signature as Hex,record.unsigned as Hex,record.wallet);
    record=await repo.command<Transaction>("sign",{id,raw:signature,hash,unsigned:record.unsigned});
  }
  if ((record.externalReplacement?await verifyExternalSignature(record):await verifyRaw(record.raw as Hex,record.unsigned as Hex,record.wallet))!==record.hash) throw new Error("Stored signature hash mismatch.");
  const client=chainClient(record.chainId);
  const receipt=await client.getTransactionReceipt({hash:record.hash as Hex}).catch(error=>{
    if (error?.name === "TransactionReceiptNotFoundError") return null; throw error;
  });
  if (receipt) {
    const arrivedBaseNative=record.chainId===8453&&record.leg==="send"&&receipt.status==="success"&&(!tx.data||tx.data==="0x")&&(tx.value??0n)>0n;
    const settlement:Transaction["settlement"]=record.chainId===5042&&(record.leg==="launch"||record.leg==="claim"||record.leg==="swap"||record.leg==="send"&&tx.data&&tx.data!=="0x")?{gasWei:(receipt.gasUsed*receipt.effectiveGasPrice).toString()}:undefined;
    if ((await client.getBlock({blockNumber:receipt.blockNumber})).hash !== receipt.blockHash) throw new Error("Receipt is not canonical.");
    const chainTx=await client.getTransaction({hash:record.hash as Hex});
    if (chainTx.from.toLowerCase()!==record.wallet.toLowerCase() || chainTx.to?.toLowerCase()!==tx.to?.toLowerCase() || chainTx.value!==(tx.value??0n) || chainTx.input!==(tx.data??"0x")) throw new Error("Receipt transaction does not match the order.");
    if(receipt.status==="success"&&record.leg==="launch"){
      if(!record.launchStep||!settlement)throw Error("Launch verification terms missing.");
      settlement.launch=await (await import("../launches/verify-mined")).verifyMinedLaunchStep(record.owner,record.wallet,record.hash as Hex,record.launchStep);
    }
    if(receipt.status==="success"&&record.leg==="claim"){
      if(!record.creatorClaim||!settlement)throw Error("Claim verification terms missing.");
      if(record.creatorClaim.vesting){
        const vesting=await import('../launches/vesting');
        vesting.assertVestingCall(record.wallet,record.creatorClaim.splitter,record.creatorClaim.vesting,tx);
        settlement.claims=await vesting.verifyMinedVestingRelease(record.wallet,record.creatorClaim.token,record.creatorClaim.vesting,createArcRpc(arcConfigFromEnv()),receipt.blockNumber,receipt.logs);
      }else if(record.creatorClaim.sponsored){
        (await import("../fee-report/calls")).assertSponsoredTransaction(record);
        if(record.creatorClaim.sponsored.phase==="creator") {
          const terms=record.creatorClaim.sponsored;
          if(terms.family==="legacy-splitter")settlement.claims=claimedAmounts(terms.beneficiaries[0],record.creatorClaim.splitter,receipt.logs);
          else settlement.claims=(await import("../fee-report/receipts")).sponsoredCreatorAmounts(record.creatorClaim.splitter,terms,receipt.logs);
        }
      }else if(record.creatorClaim.reward){
        (await import("../launches/reward-call")).assertRewardCall(record.creatorClaim.splitter,record.creatorClaim.reward,tx);
      }else{
      if(record.creatorClaim.portal9){
        assertPortal9Claim(record.creatorClaim.splitter,tx);
        settlement.claims=portal9ClaimAmounts(record.wallet,record.creatorClaim.splitter,record.creatorClaim.portal9,receipt.logs);
      }else if(record.creatorClaim.portal8){
        assertPortal8Claim(record.creatorClaim.splitter,tx);
        settlement.claims=portal8ClaimAmounts(record.wallet,record.creatorClaim.splitter,record.creatorClaim.portal8,receipt.logs);
      }else{
        assertClaimCall(record.wallet,record.creatorClaim.splitter,tx);
        settlement.claims=claimedAmounts(record.wallet,record.creatorClaim.splitter,receipt.logs);
      }
      }
    }
    if(receipt.status === "success" && record.leg === "send"){
      const transfer=tokenTransfer(tx.data,tx.value);
      if(transfer){
        if(!tx.to||receipt.blockNumber<=0n)throw new Error("Token delivery evidence unavailable.");
        const token=tx.to;
        const [before,after]=await Promise.all([receipt.blockNumber-1n,receipt.blockNumber].map(blockNumber=>client.readContract({address:token,abi:transferAbi,functionName:"balanceOf",args:[transfer.recipient],blockNumber})));
        const blockLogs=await client.getLogs({address:token,fromBlock:receipt.blockNumber,toBlock:receipt.blockNumber});
        const ordinaryToken=record.chainId===5042&&!record.escrowRef&&!record.orderId&&token.toLowerCase()!==ARC_USDC.toLowerCase();
        const senderBalances=ordinaryToken?await Promise.all([receipt.blockNumber-1n,receipt.blockNumber].map(blockNumber=>client.readContract({address:token,abi:transferAbi,functionName:"balanceOf",args:[getAddress(record.wallet)],blockNumber}))):undefined;
        const delivered=verifyTransferDelivery({token,sender:record.wallet,...transfer,before,after,logs:receipt.logs,blockLogs,...(senderBalances?{taxedSend:{senderBefore:senderBalances[0],senderAfter:senderBalances[1]}}:{})});
        if(settlement){const decimals=await client.readContract({address:token,abi:parseAbi(["function decimals() view returns(uint8)"]),functionName:"decimals",blockNumber:receipt.blockNumber}).catch(()=>undefined);settlement.output={raw:delivered.toString(),...(typeof decimals==="number"&&Number.isInteger(decimals)&&decimals>=0&&decimals<=255?{decimals}:{})};}
      }
    }
    if(receipt.status==="success"&&record.leg==="swap"){
      const output=record.swapOutput;
      if(!output)throw new Error("Swap delivery terms missing.");
      const outputRecipient=getAddress(output.recipient??record.wallet);
      if(output.recipient&&BigInt(outputRecipient)<=2n)throw new Error("Unsupported swap recipient.");
      if(output.recipient&&/^0x0{40}$/i.test(output.token))throw new Error("Native output must go to the wallet.");
      {
        const nativeOutput=/^0x0{40}$/i.test(output.token);
        if(nativeOutput&&record.chainId!==5042)throw new Error("Unsupported native swap chain.");
        const token=nativeOutput?ARC_NATIVE_TRANSFER:getAddress(output.token);
        const transfers=parseEventLogs({abi:transferAbi,logs:receipt.logs.filter(l=>l.address.toLowerCase()===token.toLowerCase()),eventName:"Transfer",strict:true});
        const incoming=transfers.filter(e=>e.args.to.toLowerCase()===outputRecipient.toLowerCase());
        const received=incoming.reduce((sum,e)=>sum+e.args.value,0n);
        const outgoing=transfers.filter(e=>e.args.from.toLowerCase()===outputRecipient.toLowerCase()).reduce((sum,e)=>sum+e.args.value,0n);
        // Native USDC gas is separate from the swap output.
        const netReceived=nativeOutput?received:received-outgoing;
        if(netReceived<0n)throw new Error("Invalid swap receipt amount.");
        const decimals=nativeOutput?18:token.toLowerCase()===ARC_USDC.toLowerCase()?6:await client.readContract({address:token,abi:parseAbi(["function decimals() view returns (uint8)"]),functionName:"decimals",blockNumber:receipt.blockNumber}).catch(()=>undefined);
        if(settlement)settlement.output={raw:netReceived.toString(),...(typeof decimals==="number"&&Number.isInteger(decimals)&&decimals>=0&&decimals<=255?{decimals}:{})};
        if(received<BigInt(output.minimum))throw new Error("Minimum swap output was not delivered.");
        if(record.chainId===5042&&(nativeOutput||token.toLowerCase()===ARC_USDC.toLowerCase())){
          const [before,after,block,blockLogs]=await Promise.all([
            client.getBalance({address:outputRecipient,blockNumber:receipt.blockNumber-1n}),
            client.getBalance({address:outputRecipient,blockNumber:receipt.blockNumber}),
            client.getBlock({blockNumber:receipt.blockNumber,includeTransactions:true}),
            client.getLogs({address:ARC_NATIVE_TRANSFER,fromBlock:receipt.blockNumber,toBlock:receipt.blockNumber}),
          ]);
          if(block.hash!==receipt.blockHash)throw new Error("Arc delivery block changed.");
          const payments=block.transactions.filter(t=>t.from.toLowerCase()===outputRecipient.toLowerCase());
          const gasReceipts=await Promise.all(payments.map(t=>t.hash===record.hash?Promise.resolve(receipt):client.getTransactionReceipt({hash:t.hash})));
          let gasPaid=0n;
          for(let i=0;i<gasReceipts.length;i++){
            const evidence=gasReceipts[i];
            if(evidence.transactionHash!==payments[i].hash||evidence.blockHash!==receipt.blockHash||evidence.blockNumber!==receipt.blockNumber||evidence.from.toLowerCase()!==outputRecipient.toLowerCase())throw new Error("Arc gas receipt mismatch.");
            gasPaid+=evidence.gasUsed*evidence.effectiveGasPrice;
          }
          if(outputRecipient.toLowerCase()===record.wallet.toLowerCase()&&!payments.some(t=>t.hash===record.hash))throw new Error("Arc gas transaction missing.");
          verifyArcUsdcDelivery({recipient:outputRecipient,received,decimals:nativeOutput?18:6,before,after,gasPaid,logs:receipt.logs,blockLogs});
        }else{
        const [before,after]=await Promise.all([receipt.blockNumber-1n,receipt.blockNumber].map(blockNumber=>client.readContract({address:token,abi:transferAbi,functionName:"balanceOf",args:[outputRecipient],blockNumber})));
        const blockLogs=await client.getLogs({address:token,fromBlock:receipt.blockNumber,toBlock:receipt.blockNumber});
        for(const sender of new Set(incoming.map(e=>e.args.from.toLowerCase()))){
          const amount=incoming.filter(e=>e.args.from.toLowerCase()===sender).reduce((sum,e)=>sum+e.args.value,0n);
          verifyTransferDelivery({token,sender,recipient:outputRecipient,amount,before,after,logs:receipt.logs,blockLogs});
        }
      }
    }
    }
    if(receipt.status==="success"&&record.leg==="allowance"){
      if(!tx.data||!tx.to)throw new Error("Approval terms missing.");
      const decoded=decodeFunctionData({abi:tradeApprovalAbi,data:tx.data});
      if(decoded.functionName!=="approve")throw new Error("Invalid approval call.");
      // Later spending/revocation in the block changes current allowance, not this approval's execution.
      const eventVerified=approvalReceiptMatches({address:tx.to,owner:record.wallet,args:decoded.args,logs:receipt.logs});
      if(!eventVerified&&decoded.args.length===2){
        const amount=await client.readContract({address:tx.to,abi:tradeApprovalAbi,functionName:"allowance",args:[getAddress(record.wallet),decoded.args[0]],blockNumber:receipt.blockNumber});
        if(amount!==decoded.args[1])throw new Error("Token approval was not verified.");
      }else if(!eventVerified&&decoded.args.length===4){
        const [amount,expiration]=await client.readContract({address:tx.to,abi:tradeApprovalAbi,functionName:"allowance",args:[getAddress(record.wallet),decoded.args[0],decoded.args[1]],blockNumber:receipt.blockNumber});
        if(amount!==decoded.args[2]||expiration!==decoded.args[3])throw new Error("Router approval was not verified.");
      }
    }
    if (receipt.status === "success" && record.leg === "approval") {
      const order = await repo.read<Order>({id: record.orderId!});
      const logs = parseEventLogs({abi: baseUsdcAbi, logs: receipt.logs.filter(log => log.address.toLowerCase() === BASE_USDC.toLowerCase()), eventName: "Approval", strict: true});
      if (!logs.some(e => e.args.owner.toLowerCase() === order.buyer.toLowerCase() && e.args.spender.toLowerCase() === order.router.toLowerCase() && e.args.value === BigInt(order.totalWei))) throw new Error("USDC approval was not verified.");
    }
    if (receipt.status === "success" && record.leg === "payment") {
      const order=await repo.read<Order>({id:record.orderId!});
      const events=parseEventLogs({abi:PAYMENT_ABI,logs:receipt.logs.filter(log=>log.address.toLowerCase()===order.router.toLowerCase()),eventName:paymentAsset(order)==="USDC"?"PaidUsdc":"Paid",strict:true});
      const event=events.find(e=>e.args.orderId===orderHash(order.id));
      if (!event || event.args.buyer.toLowerCase()!==order.buyer.toLowerCase() || event.args.seller.toLowerCase()!==order.seller.toLowerCase()
        || event.args.arcBuyer.toLowerCase()!==order.buyer.toLowerCase() || event.args.arcUsdcUnits!==BigInt(order.amount) || event.args.sellerWei!==BigInt(order.sellerWei) || event.args.feeWei!==BigInt(order.feeWei)) throw new Error("Base split payment was not verified.");
      if (paymentAsset(order) === "USDC") await verifyUsdcPaymentDelivery(order, receipt.blockNumber, receipt.logs);
    }
    if(arrivedBaseNative){
      if(!tx.to||receipt.blockNumber<=0n)throw new Error("Base delivery evidence unavailable.");
      // The canonical successful receipt and matching top-level transaction
      // above prove this exact ETH credit. Whole-block net balances mix in
      // unrelated spending and contract forwarding, and cannot disprove it.
    }
    if ((await client.getBlock({blockNumber:receipt.blockNumber})).hash !== receipt.blockHash) throw new Error("Receipt changed during verification.");
    // All Base operations use canonical receipt verification and the delivery checks above.
    // Reverted receipts are recorded as failures, never delivery. Arc still requires finality.
    if(record.chainId===8453){
      if(record.escrowRef?.step==="deposit"&&!await otcDepositConfirmed(client,record,Date.now(),receipt.status))return record;
      return repo.command<Transaction>("settled",{id,expectedHash:record.hash,block:receipt.blockNumber.toString(),success:receipt.status==="success"});
    }
    const finalized=await client.getBlock({blockTag:"finalized"});
    if(typeof finalized.number!=="bigint"||finalized.number<receipt.blockNumber){
      return record;
    }
    if((await client.getBlock({blockNumber:finalized.number})).hash!==finalized.hash)throw new Error("Finality evidence changed.");
    return repo.command<Transaction>("settled",{id,expectedHash:record.hash,block:receipt.blockNumber.toString(),success:receipt.status==="success",...(settlement?{settlement}:{})});
  }
  if(receiptOnly)return record;
  const snapshot=await balanceSnapshot(record.chainId,record.wallet);
  if(record.externalReplacement)throw Error('External replacement receipt is unavailable. Reconciliation is required.');
  if (snapshot.nonce>(tx.nonce??0)) return (await import('./recovery-runtime')).discoverConsumedNonce(record);
  const reserved=await repo.read<Wallet>({id:walletId(record.chainId,record.wallet)});
  if(!reserved || reserved.activeTx!==record.id)throw Error('Wallet transaction lease mismatch.');
  if(BigInt(snapshot.balanceWei)<locked(reserved)) {
    if(!record.escrowRef||['fund','deposit','topup','arc_topup'].includes(record.escrowRef.step))await repo.command('pause_signed_broadcast',{id,expectedHash:record.hash});
    throw new Error("Signed transaction is underfunded. Bot broadcasts are paused. It is not cancelled and may execute if funds return. Resolve this request before submitting another.");
  }
  if(record.broadcastPausedAt!==undefined)throw Error('Signed transaction is underfunded. Bot broadcasts remain paused until explicit recovery; signed bytes may still execute.');
  const transfer=record.leg==='send'?tokenTransfer(tx.data,tx.value):null;
  const inputToken=transfer?tx.to:record.swapOutput?.inputToken;
  const inputAmount=transfer?.amount??(record.swapOutput?.inputAmount?BigInt(record.swapOutput.inputAmount):undefined);
  if(inputToken&&BigInt(inputToken)!==0n&&inputAmount!==undefined){
    const balance=await client.readContract({address:getAddress(inputToken),abi:transferAbi,functionName:'balanceOf',args:[getAddress(record.wallet)],blockNumber:BigInt(snapshot.block)});
    if(balance<inputAmount){await repo.command('pause_signed_broadcast',{id,expectedHash:record.hash});throw Error('Signed transaction is underfunded. Input tokens were spent. Bot broadcasts are paused; the signature is not cancelled.');}
  }
  if (record.orderId && ["approval", "payment"].includes(record.leg)) {
    const order = await repo.read<Order>({id: record.orderId});
    if (paymentAsset(order) === "USDC") await verifyUsdcCoverage(order, reserved, snapshot.block);
  }
  if(record.chainId===8453){
    const extra=await createBaseRpc(baseConfigFromEnv()).extraFees(tx as BaseTransaction,BigInt(snapshot.block));
    if(extra.l1FeeUpperBoundWei<0n||extra.operatorFeeWei<0n)throw new Error("Invalid Base fee estimate.");
    const worst=(tx.gas??0n)*(tx.maxFeePerGas??0n)+2n*(extra.l1FeeUpperBoundWei+extra.operatorFeeWei);
    const allowance=BigInt(reserved.holds[record.holdId]??"0")-(tx.value??0n);
    if(worst>baseConfigFromEnv().maxTotalFeeWei)throw new Error("Base fees exceed the configured cap.");
    if(worst>allowance){
      if(record.leg==="send"&&!record.escrowRef&&!record.orderId){
        const {withdrawalGasLimit}=await import("./signed-recovery");
        const available=BigInt(snapshot.balanceWei)-locked(reserved)+allowance;
        const cap=[withdrawalGasLimit(record),available,baseConfigFromEnv().maxTotalFeeWei].reduce((a,b)=>a<b?a:b);
        if(cap<worst)throw Error(available<worst?"Not enough Base ETH for withdrawal gas.":"Withdrawal fee estimate exceeds the automatic recovery limit.");
        record=await repo.command<Transaction>("extend_base_withdrawal_gas",{id,expectedHash:record.hash,gasWei:(worst*2n<cap?worst*2n:cap).toString(),balanceWei:snapshot.balanceWei,block:snapshot.block});
      }else{
      if(!record.escrowRef?.orderId||!["deposit","seller","fee"].includes(record.escrowRef.step))throw new Error("Base fees exceeded the reserved allowance. Signature retained for recovery.");
      const order=await repo.read<Order>({id:record.escrowRef.orderId});
      const {BASE_RECOVERY_WEI}=await import("./gas-recovery");
      const limit=BigInt(order.baseGasWei)+BigInt(order.escrow?.baseRecoveryLimitWei??BASE_RECOVERY_WEI.toString());
      const available=BigInt(snapshot.balanceWei)-locked(reserved)+allowance;
      const cap=[limit,available,baseConfigFromEnv().maxTotalFeeWei].reduce((a,b)=>a<b?a:b);
      const gasWei=worst*2n<cap?worst*2n:cap;
      if(gasWei<worst)throw new Error("Gas exceeds the escrow allowance.");
      record=await repo.command<Transaction>("extend_escrow_base_gas",{id,expectedHash:record.hash,gasWei:gasWei.toString(),balanceWei:snapshot.balanceWei,block:snapshot.block});
      }
    }
  }
  if (!await escrowDepositReadyForPayout(record)) return record;
  record=await repo.command<Transaction>("submitted",{id,lease});
  if(record.status!=='submitted'||record.broadcastPausedAt!==undefined)return record;
  // The signature and submitted state remain durable if broadcasting throws.
  const hash=await client.sendRawTransaction({serializedTransaction:record.raw as Hex});
  if (hash!==record.hash) throw new Error("Broadcast returned the wrong hash.");
  await repo.command("broadcast_ack",{id,hash});
  return record;
}
export async function verifyUsdcPaymentDelivery(order: Order, block: bigint, logs: Parameters<typeof verifyTransferDelivery>[0]["logs"]) {
  if (block <= 0n) throw new Error("Token delivery evidence unavailable.");
  const recipients = new Map<string, bigint>();
  for (const [address, amount] of [[order.seller, order.sellerWei], [order.feeRecipient, order.feeWei]]) {
    const key = address.toLowerCase(); recipients.set(key, (recipients.get(key) ?? 0n) + BigInt(amount));
  }
  for (const [recipient, amount] of recipients) {
    const [before, after] = await Promise.all([block - 1n, block].map(blockNumber => chainClient(8453).readContract({address: BASE_USDC, abi: baseUsdcAbi, functionName: "balanceOf", args: [getAddress(recipient)], blockNumber})));
    const blockLogs=await chainClient(8453).getLogs({address:BASE_USDC,fromBlock:block,toBlock:block});
    verifyTransferDelivery({token: BASE_USDC, sender: order.buyer, recipient, amount, before, after, logs,blockLogs});
  }
}
export async function advanceOrder(id: string) {
  const repo=repository(); const order=await repo.read<Order>({id});
  if (!order) throw new Error("Order missing.");
  if (order.status === "quoted") {
    if (Date.now()>=order.expiresAt) await repo.command("expire",{id});
    return;
  }
  if(order.escrow)return (await import("./escrow-runtime")).advanceEscrowOrder(order);
  const payment=["payment_pending","payment_submitted"].includes(order.status);
  const payout=["payment_finalized","payout_submitted"].includes(order.status);
  if (!payment && !payout) return;
  const approval = payment && paymentAsset(order) === "USDC" && !order.approvalFinalized;
  const leg = approval ? "approval" : payment ? "payment" : "payout";
  const txId=`tx:${id}:${leg}${leg==="payout" && order.payoutAttempt ? `:${order.payoutAttempt}` : ""}`;
  let record=await repo.read<Transaction|null>({id:txId});
  if (!record) {
    if (payment) {
      await verifyRouter(false);
      const preflight=await prepareCall(5042,payoutCall(order));
      const seller=await repo.read<Wallet>({id:walletId(5042,order.seller)});
      if (!seller || BigInt(preflight.snapshot.balanceWei)<locked(seller) || BigInt(preflight.gasWei)>BigInt(order.arcGasWei)) throw new Error("Seller cannot cover the exact Arc payout and reserved gas.");
    }
    const chain=payment?8453:5042, call=approval?approvalCall(order):payment?paymentCall(order):payoutCall(order);
    const prepared=await prepareCall(chain,call);
    if (BigInt(prepared.gasWei)>BigInt(approval?order.approvalGasWei!:payment?order.baseGasWei:order.arcGasWei)) throw new Error("Gas exceeded the accepted reserve. Order remains reserved.");
    record=await repo.command<Transaction>("prepare",{id:txId,owner:payment?order.owner:order.sellerOwner,wallet:call.from,chainId:chain,leg,orderId:id,
      unsigned:prepared.unsigned,reserveWei:prepared.reserveWei,balanceWei:prepared.snapshot.balanceWei,block:prepared.snapshot.block});
  }
  await advanceTransaction(record.id);
}
export function selectSettlementWork(records:Array<Order|Transaction|Listing>,now=Date.now()) {
  const orders=new Set(records.filter(r=>r.kind==="order").map(r=>r.id));
  return records.filter(r=>r.kind==="order" ? r.status!=="quoted" || r.expiresAt<=now : r.kind==="listing" || !(r.orderId??r.escrowRef?.orderId) || !orders.has((r.orderId??r.escrowRef?.orderId)!))
    .sort((a,b)=>a.updatedAt-b.updatedAt).slice(0,12);
}
export async function drainWork() {
  const repo=repository();
  const records=await repo.read<Array<Order|Transaction|Listing>>({work:true});
  let processed=0,failed=0;
  // Bounded batches. Repeated scheduler calls resume immutable jobs.
  const deadline=Date.now()+240_000;
  for (const record of selectSettlementWork(records)) {
    if(Date.now()>=deadline)break;
    // Rotate before external I/O: a killed or timed-out worker must not pin the
    // same oldest batch forever. The query index includes this updatedAt.
    await repo.command("touch",{id:record.id});
    try { if(record.kind==="order") await advanceOrder(record.id); else if(record.kind==="listing")await (await import("./escrow-runtime")).advanceEscrowPosition(record.id);else await advanceTransaction(record.id); await repo.command("touch",{id:record.id}); processed++; }
    catch(error) {
      failed++;
      const note=record.kind==="transaction"&&record.chainId===8453&&record.leg==="send"&&!record.escrowRef&&!record.orderId?withdrawalFailure(error):settlementFailure(error);
      console.error("otc_worker",record.id,note);
      await repo.command("note",{id:record.id,note:record.kind==="listing"&&record.status==="funding"&&!record.escrow?.address?"Escrow wallet setup is pending. Listing funds remain reserved in your wallet.":note});
    }
  }
  const oldestAgeSeconds=records.length?Math.max(...records.map(r=>Math.max(0,Math.floor((Date.now()-r.createdAt)/1000)))):0;
  return {processed,failed,observedQueue:records.length,oldestAgeSeconds};
}
export const quoteFresh = (priceAt:number) => Date.now()-priceAt<=QUOTE_MS;
