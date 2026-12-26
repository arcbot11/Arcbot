import {authorizeFeeTransaction} from "../fee-report/authorize";
import {assertBotBridge} from "../bridge/bot-call";
import {assertLaunchEnabled,assertLaunchTransaction} from "../launches/execution-checks";
import { BASE_USDC, baseUsdcAbi } from "../base/usdc";
import { getAddress, keccak256, parseAbi, encodeFunctionData, stringToHex, parseTransaction, type Hex } from "viem";
import { tokenTransfer } from "./token-delivery";
import { lockedBaseUsdc } from "./model";
import { USDC_SCALE } from "../arc/amounts";
import { type Store, type Transaction, type Order, type Chain, wallet, locked, paymentAsset, paymentNativeReserve, checkSnapshot, reserve, finishOrder } from "./model";

export const PAYMENT_ABI = parseAbi([
  "function pay(bytes32 orderId,address seller,uint256 sellerWei,address arcBuyer,uint256 arcUsdcUnits) payable",
  "function payUsdc(bytes32 orderId,address seller,uint256 sellerUnits,address arcBuyer,uint256 arcUsdcUnits)",
  "function usdc() view returns (address)",
  "event PaidUsdc(bytes32 indexed orderId,address indexed buyer,address indexed seller,address arcBuyer,uint256 arcUsdcUnits,uint256 sellerWei,uint256 feeWei)",
  "function feeRecipient() view returns (address)",
  "event Paid(bytes32 indexed orderId,address indexed buyer,address indexed seller,address arcBuyer,uint256 arcUsdcUnits,uint256 sellerWei,uint256 feeWei)",
]);
export const orderHash = (id: string) => keccak256(stringToHex(`arc-bot-otc-v1:${id}`));
/** Fence a rejected confirmation against a concurrent, delayed prepare call. */
export async function rejectBridge(store: Store, input: {id:string;owner:string;wallet:string;chainId:Chain;bridgeStep:NonNullable<Transaction["bridgeStep"]>;unsigned:string}, now:number) {
  const previous=await store.get<Transaction>(input.id);
  if(previous){if(previous.owner!==input.owner||previous.wallet!==input.wallet||previous.leg!=="bridge")throw Error("Bridge identity mismatch.");return previous;}
  assertBotBridge(input.wallet,input.chainId,input.unsigned,input.bridgeStep,true);
  const tx:Transaction={...input,kind:"transaction",leg:"bridge",holdId:input.id,status:"cancelled",recoveryVersion:1,createdAt:now,updatedAt:now,note:"Bridge review could not be confirmed. Request a fresh review."};
  await store.put(tx);return tx;
}
export function paymentCall(order: Pick<Order,"id"|"buyer"|"router"|"totalWei"|"seller"|"sellerWei"|"amount"|"paymentAsset">) {
  return { from: getAddress(order.buyer), to: getAddress(order.router), value: paymentAsset(order) === "USDC" ? 0n : BigInt(order.totalWei), data: encodeFunctionData({ abi: PAYMENT_ABI, functionName: paymentAsset(order) === "USDC" ? "payUsdc" : "pay", args: [orderHash(order.id), getAddress(order.seller), BigInt(order.sellerWei), getAddress(order.buyer), BigInt(order.amount)] }) };
}
export function approvalCall(order: Pick<Order,"buyer"|"router"|"totalWei"|"paymentAsset">) {
  if (paymentAsset(order) !== "USDC") throw new Error("Approval requires a USDC order.");
  return {from: getAddress(order.buyer), to: BASE_USDC, value: 0n, data: encodeFunctionData({abi: baseUsdcAbi, functionName: "approve", args: [getAddress(order.router), BigInt(order.totalWei)]})};
}
export function payoutCall(order: Order) {
  return { from: getAddress(order.seller), to: getAddress(order.buyer), value: BigInt(order.amount) * USDC_SCALE, data: "0x" as const };
}
/** A new payout attempt is allowed only after finalized failure of the previous one. */
export async function retryPayout(store:Store,input:{id:string;owner:string;attempt:number;balanceWei:string;block:string},now:number){
  const order=await store.get<Order>(input.id);
  if(!order || order.sellerOwner!==input.owner)throw new Error("Order not found.");
  if((order.payoutAttempt??0)!==input.attempt)throw new Error("Order recovery changed. Refresh the order.");
  if(order.status!=="payout_failed" || !order.paymentHash)throw new Error("Order is not eligible for payout recovery.");
  const previous=await store.get<Transaction>(`tx:${order.id}:payout${input.attempt?`:${input.attempt}`:""}`);
  if(!previous || previous.status!=="reverted" || !previous.blockNumber || !previous.hash || previous.hash!==order.payoutHash)throw new Error("Finalized payout failure is not verified.");
  const seller=await wallet(store,5042,order.seller,order.sellerOwner,now);
  checkSnapshot(seller,input.block);
  if(BigInt(input.balanceWei)<locked(seller))throw new Error("Seller must add Arc USDC to cover reserved funds and retry gas.");
  order.payoutAttempt=input.attempt+1;
  order.status="payment_finalized";
  order.note="Payout retry recorded. Funds remain reserved until delivery is verified.";
  order.updatedAt=now;
  await store.put(order);
  return order;
}
export async function prepareTransaction(store: Store, input: { id: string; owner: string; wallet: string; chainId: Chain; leg: Transaction["leg"]; orderId?: string; sourceRequestId?: string; fundingPlan?:string;tradeRouteHint?:string;launchStep?:Transaction["launchStep"];creatorClaim?:Transaction["creatorClaim"];bridgeStep?:Transaction["bridgeStep"];swapOutput?: {token:string;minimum:string;recipient?:string}; unsigned: string; reserveWei: string; balanceWei: string; baseUsdcBalance?:string; block: string }, now: number, escrow = false) {
  await authorizeFeeTransaction(store,input,now,BigInt(input.balanceWei));
  const previous = await store.get<Transaction>(input.id);
  if (previous) { if (previous.wallet !== input.wallet || previous.owner !== input.owner) throw new Error("Transaction identity mismatch."); return previous; }
  if(input.id.startsWith("reward:")&&await store.get("reward-fence:"+input.id))throw Error("This unsubmitted request was cleared. Start a new action.");
  if(input.id.startsWith('vesting:')&&await store.get('vesting-fence:'+input.id))throw Error('This unsubmitted release was cleared. Start a new release.');
  const w = await wallet(store, input.chainId, input.wallet, input.owner, now);
  checkSnapshot(w, input.block);
  let holdId = input.id;
  if (!["send","swap","allowance","claim","launch","bridge"].includes(input.leg)) {
    const order = input.orderId ? await store.get<Order>(input.orderId) : null;
    if (!order) throw new Error("Order missing.");
    const approval = input.leg === "approval";
    const payment = input.leg === "payment" || approval;
    if (approval && (paymentAsset(order) !== "USDC" || order.approvalFinalized)) throw new Error("Approval is not authorized.");
    if (input.leg === "payment" && paymentAsset(order) === "USDC" && !order.approvalFinalized) throw new Error("Approval must be finalized first.");
    if (order.status !== (payment ? "payment_pending" : "payment_finalized") || input.wallet !== (payment ? order.buyer : order.seller)
      || input.chainId !== (payment ? 8453 : 5042)) throw new Error("Settlement leg is not authorized.");
    holdId = payment ? order.id : order.listingId;
    const max = payment ? (approval ? BigInt(order.approvalGasWei ?? "0") : paymentNativeReserve(order)) : BigInt(order.amount) * USDC_SCALE + BigInt(order.arcGasWei);
    if (BigInt(input.reserveWei) > max || BigInt(w.holds[holdId] ?? "0") < BigInt(input.reserveWei)) throw new Error("Transaction exceeds its reservation.");
    if (BigInt(input.balanceWei) < locked(w)) throw new Error("Wallet no longer covers its reservations.");
  } else {
    reserve(w, holdId, BigInt(input.reserveWei), BigInt(input.balanceWei));
  }
  // Escrow steps have their own validated order and token coverage checks.
  if(!escrow&&input.chainId===8453&&input.leg==="send"){
    const transaction=parseTransaction(input.unsigned as Hex);
    if(transaction.to?.toLowerCase()===BASE_USDC.toLowerCase()){
      const transfer=tokenTransfer(transaction.data,transaction.value);
      if(!transfer||transfer.amount<=0n||input.baseUsdcBalance===undefined||BigInt(input.baseUsdcBalance)-lockedBaseUsdc(w)<transfer.amount)throw new Error("Not enough available Base USDC.");
      w.usdcHolds={...w.usdcHolds,[holdId]:transfer.amount.toString()};
    }
  }
  w.activeTx = input.id; w.updatedAt = now;
  if(input.fundingPlan!==undefined&&(typeof input.fundingPlan!=="string"||input.fundingPlan.length>6000))throw Error("Invalid trade funding plan.");
  if(input.leg==="claim"&&(input.chainId!==5042||!input.creatorClaim||input.orderId||escrow))throw Error("Invalid creator claim.");
  if(input.leg==="launch"){assertLaunchEnabled();if(!input.launchStep||input.chainId!==5042||input.orderId||escrow)throw Error("Invalid launch step.");assertLaunchTransaction(input.owner,input.wallet,input.unsigned as Hex,input.launchStep);}
  if(input.leg==="bridge"){if(!input.bridgeStep||input.orderId||escrow)throw Error("Invalid bridge request.");assertBotBridge(input.wallet,input.chainId,input.unsigned,input.bridgeStep);if(now>=input.bridgeStep.expiresAt)throw Error("Bridge review expired.");}
  const tx: Transaction = { kind: "transaction", id: input.id, owner: input.owner, wallet: input.wallet, chainId: input.chainId, leg: input.leg, ...(input.orderId ? { orderId: input.orderId } : {}), holdId, ...(input.bridgeStep?{bridgeStep:input.bridgeStep}:{}), ...(input.launchStep?{launchStep:input.launchStep}:{}), ...(input.creatorClaim?{creatorClaim:input.creatorClaim}:{}), ...(input.swapOutput ? {swapOutput:input.swapOutput} : {}), ...(input.sourceRequestId ? {sourceRequestId:input.sourceRequestId} : {}), unsigned: input.unsigned, recoveryVersion:1, status: "prepared", createdAt: now, updatedAt: now };
  if(input.chainId===8453&&input.leg==="send"&&!escrow){const parsed=parseTransaction(input.unsigned as Hex);tx.initialGasReserveWei=(BigInt(input.reserveWei)-(parsed.value??0n)).toString();}
  if(input.fundingPlan)tx.fundingPlan=input.fundingPlan;
  if(input.tradeRouteHint){if(typeof input.tradeRouteHint!=="string"||input.tradeRouteHint.length>6000)throw Error("Invalid trade route hint.");tx.tradeRouteHint=input.tradeRouteHint;}
  await store.put(w); await store.put(tx); return tx;
}
export async function signTransactionRecord(store: Store, id: string, raw: string, hash: string, now: number,expectedUnsigned?:string) {
  const tx = await store.get<Transaction>(id);
  if (!tx) throw new Error("Transaction missing.");
  if(expectedUnsigned!==undefined&&tx.unsigned!==expectedUnsigned)throw Error("Signing attempt changed. Reconcile the current request.");
  if (tx.raw) { if (tx.raw !== raw || tx.hash !== hash) throw new Error("Signed transaction is immutable."); return tx; }
  if (tx.status !== "prepared") throw new Error("Transaction cannot be signed.");
  tx.raw = raw; tx.hash = hash; tx.status = "signed"; tx.updatedAt = now;
  await store.put(tx); return tx;
}
export async function submitted(store: Store, id: string, now: number) {
  const tx = await store.get<Transaction>(id);
  if (!tx?.raw || !tx.hash) throw new Error("Persist the signature before broadcasting.");
  if (["completed", "reverted", "cancelled"].includes(tx.status)) return tx;
  if(tx.broadcastPausedAt!==undefined)throw Error('Signed transaction is underfunded. Bot broadcasts are paused; reconciliation is required.');
  tx.firstBroadcastAt??=now;tx.lastBroadcastAt=now;tx.broadcastAttempts=(tx.broadcastAttempts??0)+1;
  tx.status = "submitted"; tx.updatedAt = now; await store.put(tx);
  if (tx.orderId) {
    const order = await store.get<Order>(tx.orderId);
    if (!order) throw new Error("Order missing.");
    if (tx.leg === "approval") { order.approvalHash = tx.hash; }
    else if (tx.leg === "payment") { order.paymentHash = tx.hash; order.status = "payment_submitted"; }
    else { order.payoutHash = tx.hash; order.status = "payout_submitted"; }
    delete order.note;
    order.updatedAt = now; await store.put(order);
  }
  return tx;
}
/** Only the private settlement worker may submit canonical, finalized receipt evidence. */
export async function settled(store: Store, id: string, block: string, success: boolean, now: number, evidence?:Transaction["settlement"],expectedHash?:string) {
  const tx = await store.get<Transaction>(id);
  if (!tx?.raw || !tx.hash) throw new Error("Signed transaction missing.");
  if(expectedHash!==undefined&&tx.hash!==expectedHash)throw Error("Settlement attempt changed. Reconcile the mined hash.");
  if (["completed", "reverted"].includes(tx.status)) return tx;
  if(evidence){
    if(!/^\d+$/.test(evidence.gasWei)||evidence.output&&(!success||!["swap","send"].includes(tx.leg)||!/^\d+$/.test(evidence.output.raw)||evidence.output.decimals!==undefined&&(!Number.isInteger(evidence.output.decimals)||evidence.output.decimals<0||evidence.output.decimals>255)))throw new Error("Invalid settlement amounts.");
    tx.settlement=evidence;
  }
  const w = await wallet(store, tx.chainId, tx.wallet, tx.owner, now);
  if (w.activeTx !== id) throw new Error("Wallet transaction lease mismatch.");
  delete w.activeTx; w.lastSettledBlock = block; w.updatedAt = now;
  if (["send","swap","allowance","claim","launch","bridge","payment"].includes(tx.leg)) delete w.holds[tx.holdId];
  if (["payment","send"].includes(tx.leg) && w.usdcHolds) delete w.usdcHolds[tx.holdId];
  await store.put(w);
  delete tx.note;
  tx.status = success ? "completed" : "reverted"; tx.blockNumber = block; tx.updatedAt = now; await store.put(tx);
  // A verified reverted combined deposit delivered no Base funds. No payout may
  // exist before releasing its listing; timeouts and later payout failures stay locked.
  if (!success && tx.chainId===8453 && tx.escrowRef?.step==="deposit" && tx.escrowRef.orderId) {
    const order=await store.get<Order>(tx.escrowRef.orderId);
    if(order?.escrow?.version===2 && order.listingId===tx.escrowRef.listingId && order.buyer.toLowerCase()===tx.wallet.toLowerCase()
      && tx.id===`escrow:${order.id}:deposit:${order.escrow.attempts?.deposit??0}`) {
      const payout=await store.get<Transaction>(`escrow:${order.id}:arc:${order.escrow.attempts?.arc??0}`);
      if(!payout)await finishOrder(store,order,"payment_failed",now);
    }
  }
  if (tx.orderId) {
    const order = await store.get<Order>(tx.orderId);
    if (!order) throw new Error("Order missing.");
    if (tx.leg === "approval") {
      order.approvalHash = tx.hash;
      if (success) {
        order.approvalFinalized = true;
        w.holds[order.id] = paymentNativeReserve(order).toString();
        order.updatedAt = now;
        await store.put(w); await store.put(order);
      } else await finishOrder(store, order, "payment_failed", now);
    } else if (tx.leg === "payment") {
      order.paymentHash = tx.hash;
      if (success) { order.status = "payment_finalized"; delete order.note; order.updatedAt = now; await store.put(order); }
      else await finishOrder(store, order, "payment_failed", now);
    } else if (success) {
      order.payoutHash = tx.hash;
      await finishOrder(store, order, "completed", now);
    } else {
      // Base payment cannot be undone. Retain the USDC hold and record the failed payout.
      order.status = "payout_failed";
      order.payoutHash = tx.hash;
      order.note = "Arc payout reverted. Funds remain reserved. Operator recovery required.";
      order.updatedAt = now; await store.put(order);
    }
  }
  return tx;
}
