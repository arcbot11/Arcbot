import type { LaunchInput } from "./input";
import type { LaunchPreview } from "./prepare";
export type LaunchStepTerms = { requestId: string; index: number; kind: "rewards" | "approval" | "launch"; input: LaunchInput; preview: LaunchPreview;usdcAuthorization?:`0x${string}` };
export type VerifiedLaunch = { hash: string; token: string; creator: string; portal: string; hook: string; splitter: string; locker: string; poolId: string; blockNumber: string; devBuyReceived: string; quoteSpent: string; quoteRefunded: string;seedQuoteSpent?:string;launchFeeUSDC?:string;developerLock?:{id:string;beneficiary:string;amount:string;firstUnlock:string;interval:number;count:number} };
export type LaunchRun = { requestId: string; owner: string; address: string; input: LaunchInput; preview: LaunchPreview;
  metadata?:{status:'pending'|'pinned'|'published'|'failed';imageUri?:string;sha256?:string;attempts:number;lastError?:string;publishedAt?:number;nextAttemptAt?:number};
  sourceRequestId?: string; authorizationExpiresAt?: number; usdcAuthorization?:`0x${string}`; status: "running" | "completed" | "blocked"; steps: string[]; result?: VerifiedLaunch; note?: string };
export const launchTransactionId = (owner: string, requestId: string, index: number) => `launch:${owner}:${requestId}:${index}`;
