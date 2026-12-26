import {createHash} from "node:crypto";
import {indexedSocialToken} from "../arc/indexed-social-token";
import {repository} from "../otc/repository";
import {readFeeReport} from "./read";
import {readServiceFeeReport} from "./history-service";
import {feeReportSummary} from "./format";
import {runFeeJob} from "./execution";
import type {FeeJob} from "./jobs";
import {feeFunding} from "./funding";
import {FEE_SOCIAL_ENABLED} from "./policy";
import {SocialTokenResolutionError} from "../arc/social-token-resolution";
import {getAddress} from 'viem';
import {creatorClaimId,runCreatorClaim} from '../launches/fee-service';
import {FeeClaimError} from '../launches/fees';
import type {Transaction} from '../otc/model';
import {ARC_COMMAND_AUTHORIZATION_MS} from '../arc/social-timing';
export async function socialFees(auth:{owner:string;wallet?:string;source:string;createdAt:number;recoveryOnly?:boolean},requestId:string,command:{kind:"check_fees"|"claim_fees";token?:string}) {
  const repo=repository();
  const id=`fee:${createHash("sha256").update(JSON.stringify([auth.owner,requestId])).digest("hex")}`;
  if(command.kind==="claim_fees") {
    const saved=await repo.read<FeeJob|null>({id});
    if(saved) {
      try {const result=await runFeeJob(id);return {...result,processing:result.pending};}
      catch{return {ok:false,pending:true,processing:true,message:"Fee workflow is awaiting recovery. Retry the same request; do not start another claim."};}
    }
    if(auth.wallet&&await repo.read<Transaction|null>({id:creatorClaimId(auth.owner,auth.wallet,requestId)})){
      const result=await runCreatorClaim(auth.owner,getAddress(auth.wallet),requestId,undefined,requestId,false);
      return {...result,processing:result.pending};
    }
  }
  if(command.kind==='claim_fees'&&!auth.wallet&&!FEE_SOCIAL_ENABLED)return {ok:false,message:"Sponsored claims are not available yet."};
  if(auth.recoveryOnly||Date.now()-auth.createdAt>ARC_COMMAND_AUTHORIZATION_MS)return {ok:false,message:"Fee request expired. Submit a new command."};
  if(!command.token)return {ok:false,message:`Specify a token contract address or ticker: ${command.kind==="check_fees"?"check":"claim"} fees for ARGOS.`};
  if(!await repo.command<boolean>("fee_report_limit",{principal:`social:${auth.owner}`}))return {ok:false,message:"Fee request rate limit reached. Try again in a minute."};
  let target:Awaited<ReturnType<typeof indexedSocialToken>>;
  try {target=await indexedSocialToken(command.token);}
  catch(error) {return {ok:false,message:error instanceof SocialTokenResolutionError?error.message:"Token lookup is temporarily unavailable. Try again shortly; no claim was started."};}
  if(target==="native")return {ok:false,message:"Specify an Argus launch token, not native USDC."};
  const report=await (command.kind==="check_fees"?readServiceFeeReport:readFeeReport)({token:target});
  if(command.kind==="check_fees")return {ok:!["unavailable","unsupported"].includes(report.status),message:feeReportSummary(report).join("\n")};
  if(["unavailable","unsupported"].includes(report.status))return {ok:false,message:feeReportSummary(report).join("\n")};
  // Normal social claims use the authenticated user's existing wallet and gas.
  // The separately gated commercial/sponsored service remains unchanged.
  if(auth.wallet){
    try{
      const result=await runCreatorClaim(auth.owner,getAddress(auth.wallet),requestId,target,requestId);
      return {...result,processing:result.pending,message:result.message+(result.hash?`\nTransaction: https://arc.etherscan.io/tx/${result.hash}`:'')};
    }catch(error){
      if(error instanceof FeeClaimError)return {ok:false,message:error.message};
      throw error;
    }
  }
  try{await repo.command("fee_admit",{id,channel:auth.source==="telegram"?"telegram":"x",principal:auth.owner,token:target,balanceWei:await feeFunding(),sourceRequestId:requestId});}
  catch{return {ok:false,message:"Free fee workflow unavailable: the service may need funding, activation, or a quota/cooldown reset. Your wallet was not charged."};}
  try{const result=await runFeeJob(id);return {...result,processing:result.pending};}
  catch{return {ok:false,pending:true,processing:true,message:"Fee workflow queued. The service wallet pays gas; do not submit another request."};}
}
