import { PORTAL8, portal8Abi, encodePortal8Launch } from './portal8';
import {PORTAL9,PORTAL9_MAX_GAS,portal9Abi,encodePortal9Launch,portal9Approvals} from './portal9';
import { decodeFunctionData, encodeFunctionData, parseTransaction, parseUnits, type Hex } from "viem";
import { approvalAbi, configAbi, LAUNCH_PORTAL, portalAbi } from "./contracts";
import { encodeLaunch, rewardTarget } from "./prepare";
import { launchFingerprint } from "./input";
import { LAUNCH_PAIRS } from "./x-pair";
import { assertLaunchQuote } from "./quote";
import { LaunchError, LAUNCH_EXECUTION_ENABLED, LAUNCH_MAX_GAS, PORTAL8_MAX_GAS, LAUNCH_TOTAL_GAS_WEI, LAUNCH_AUTHORIZATION_MS } from "./policy";
import type { LaunchRun } from "./execution-types";
import { ARC_GAS_POLICY } from "../project-config";
import type { LaunchStepTerms } from "./execution-types";

export function assertLaunchEnabled() {
  if (!LAUNCH_EXECUTION_ENABLED) throw new LaunchError("EXECUTION_DISABLED", "Launch execution is disabled.");
}
export function assertLaunchAuthorization(run: LaunchRun, now = Date.now()) {
  const expires = run.authorizationExpiresAt ?? run.preview.createdAt + LAUNCH_AUTHORIZATION_MS;
  if (!Number.isSafeInteger(expires) || now >= expires) throw new LaunchError("AUTH_EXPIRED", "Launch authorization expired. Review a new draft before continuing.");
}
export function assertLaunchPortal(portal: unknown) {
  if (typeof portal !== "string" || ![LAUNCH_PORTAL.toLowerCase(),PORTAL8.toLowerCase(),PORTAL9.toLowerCase()].includes(portal.toLowerCase()))
    throw new LaunchError("PORTAL_CHANGED", "Prepare a new draft for the current launch Portal.");
}
export function launchCall(terms: LaunchStepTerms) {
  const p=terms.preview, input=terms.input, quote=LAUNCH_PAIRS[input.pairToken];
  assertLaunchPortal(p.portal);
  if(p.portal.toLowerCase()===PORTAL9.toLowerCase()){
    if(!p.portal9||!p.quote||input.portalVersion!==9||terms.kind==='rewards')throw Error('Invalid Portal 9 launch terms.');
    if(terms.kind==='launch'){
      if(p.portal9.fundingMode==='usdc-authorization'&&!terms.usdcAuthorization)throw Error('USDC funding signature missing.');
      return {to:PORTAL9,data:encodePortal9Launch(input,p.creator,p.tokenSalt,p.hookSalt,p.quote,p.portal9,terms.usdcAuthorization),value:0n};
    }
    if(p.portal9.fundingMode)throw Error('Signed USDC launch cannot approve funding.');
    const step=p.steps[0];
    if(step?.kind!=='approval')throw Error('Portal 9 approval missing.');
    const allowed=portal9Approvals(p.quote,p.portal9).some(a=>a.address.toLowerCase()===step.call.to.toLowerCase()&&step.call.data===encodeFunctionData({abi:approvalAbi,functionName:'approve',args:[PORTAL9,a.amount]}));
    if(!allowed)throw Error('Unexpected Portal 9 approval.');return {to:step.call.to,data:step.call.data,value:0n};
  }
  if (p.quote) assertLaunchQuote(input.pairToken, parseUnits(input.devBuyUSDC, 6), p.quote);
  const amount=p.quote ? BigInt(p.quote.devBuy) : parseUnits(input.devBuyUSDC,6);
  if (p.quote && (p.quote.address.toLowerCase()!==quote.address || p.quote.symbol!==input.pairToken || p.quote.decimals!==quote.decimals)) throw Error("Launch quote identity changed.");
  if(p.portal.toLowerCase()===PORTAL8.toLowerCase()){
    if(!p.quote || terms.kind==='rewards')throw Error('Invalid Portal 8 terms.');
    return terms.kind==='launch'?{to:PORTAL8,data:encodePortal8Launch(input,p.creator,p.hookSalt,p.quote),value:0n}
      :{to:quote.address,data:encodeFunctionData({abi:approvalAbi,functionName:'approve',args:[PORTAL8,amount]}),value:0n};
  }
  return terms.kind === "launch" ? {to:LAUNCH_PORTAL,data:encodeLaunch(input,p.tokenSalt,p.hookSalt,p.quote),value:0n}
    : terms.kind === "approval" ? {to:quote.address,data:encodeFunctionData({abi:approvalAbi,functionName:"approve",args:[LAUNCH_PORTAL,amount]}),value:0n}
    : {to:p.rewardConfig,data:encodeFunctionData({abi:configAbi,functionName:"setConfig",args:[rewardTarget(input)]}),value:0n};
}
export function assertLaunchTransaction(owner:string,wallet:string,unsigned:Hex,terms:LaunchStepTerms) {
  const p=terms.preview;
  if (launchFingerprint({owner,address:wallet as Hex},terms.input)!==p.fingerprint || p.creator.toLowerCase()!==wallet.toLowerCase()) throw Error("Launch ownership or terms changed.");
  const expected=launchCall(terms),tx=parseTransaction(unsigned);
  if(tx.chainId!==5042||tx.type!=="eip1559"||tx.to?.toLowerCase()!==expected.to.toLowerCase()||tx.data!==expected.data||(tx.value??0n)!==0n)throw Error("Launch transaction differs from the accepted terms.");
  const maxGas = launchGasLimit(terms);
  if (!tx.gas || tx.gas > maxGas || !tx.maxFeePerGas || tx.maxFeePerGas > BigInt(ARC_GAS_POLICY.maxFeePerGas) || (tx.maxPriorityFeePerGas ?? 0n) > tx.maxFeePerGas || tx.gas * tx.maxFeePerGas > LAUNCH_TOTAL_GAS_WEI)
    throw new LaunchError("GAS_LIMIT", "Launch transaction exceeds the gas policy.");
}
export function launchGasLimit(terms:LaunchStepTerms){
  if(terms.kind==='launch'&&terms.preview.portal.toLowerCase()===PORTAL9.toLowerCase())return PORTAL9_MAX_GAS;
  return terms.kind==='launch' ? (terms.preview.portal.toLowerCase()===PORTAL8.toLowerCase()?PORTAL8_MAX_GAS:LAUNCH_MAX_GAS) : BigInt(ARC_GAS_POLICY.maxGas);
}
/** ERC-20 USDC dev buys draw from the same balance that pays native gas. */
export function launchNativeSpend(call:{to?:string|null;data?:Hex;value?:bigint}) {
  if(call.to?.toLowerCase()===PORTAL9.toLowerCase()&&call.data){
    const decoded=decodeFunctionData({abi:portal9Abi,data:call.data});if(decoded.functionName!=='launch'&&decoded.functionName!=='launchWithPermit')throw Error('Unexpected Portal 9 call');
    const p=decoded.args![0] as {quote:string;openingBuyQuote:bigint;maxSeedQuote:bigint;maxLaunchFee:bigint};
    return (p.maxLaunchFee+(p.quote.toLowerCase()===LAUNCH_PAIRS.USDC.address?p.openingBuyQuote+p.maxSeedQuote:0n))*10n**12n;
  }
  if(call.to?.toLowerCase()===PORTAL8.toLowerCase()&&call.data){
    const decoded=decodeFunctionData({abi:portal8Abi,data:call.data});
    if(decoded.functionName!=='launch')throw Error('Unexpected Portal 8 call');
    const p=decoded.args![0] as {quoteAsset:string;bundle:Array<{amountQuote:bigint}>};
    return p.quoteAsset.toLowerCase()===LAUNCH_PAIRS.USDC.address?p.bundle.reduce((n,b)=>n+b.amountQuote,0n)*10n**12n:0n;
  }
  if(call.to?.toLowerCase()!==LAUNCH_PORTAL.toLowerCase()||!call.data)return 0n;
  try { const {args,functionName}=decodeFunctionData({abi: portalAbi,data:call.data});
    if(functionName!=="launch")return 0n;const p=args[0]; return p.quoteAsset.toLowerCase()===LAUNCH_PAIRS.USDC.address? p.devBuyQuote*10n**12n:0n;
  } catch { return 0n; }
}
