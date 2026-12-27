import { resolveGithubFeeRecipient } from '../lib/launches/github-recipient';
import { PORTAL8_IDENTITY, portal8ReadAbi, read8, verifyPortal8 } from '../lib/launches/portal8';
import { createArcRpc, checkArcRpc } from '../lib/arc/rpc';
import { arcConfigFromEnv } from '../lib/arc/config';
import { toHex, getAddress } from 'viem';
import {verifyXPostingIdentity} from "../lib/x-posting-identity";
import { isXBotAuthor, xBotUserId } from "../lib/x-bot-identity";
import { socialAddressLinks } from "../lib/social-address-links";
import {ARC_WALLET_PENDING,arcPendingRetryDelay} from "../lib/arc/social-timing";
import { explicitReplyRequest } from "../lib/x-passive-chain-policy";
import { xPostAuthority, xPostTimestamp } from '../lib/x-post-authority';
import { authorizedRadarContinuation, radarScanRequest, radarReply, RADAR_ATTRIBUTION, RADAR_CA_PROMPT } from "../lib/radar-scan";
import { retiredFeatureEnabled } from "../lib/retired-features";
import { disabledCreationRequest, disabledCreationKind } from "../lib/disabled-creation";

import { v } from "convex/values";
import { parseContextualBuy, resolveContextualBuyToken } from "../lib/contextual-buy";
import { internal } from "./_generated/api";
import { retiredSocialRequest, retiredSocialKind } from "../lib/retired-social-commands";

import { unverifiedReplyDay, UNVERIFIED_REPLY_LIMIT, admitUnverifiedContinuation } from "./lib/xUnverifiedReplyLimit";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { shouldSuppressXResponse } from "./xReplyPolicy";
import { compareXPriority, readOnlyReplyCategory } from "../lib/x-wallet-flood-policy";
import { suppressReadOnlyReply, rejectReadOnlyReply, suppressInsufficientEthReply } from "./xFloodProtection";
import { temporaryXReplySuppressionReason, isInsufficientEthReply } from "../lib/x-temporary-reply-policy";
import { publicationCapacity } from "./xPublicationBudget";
import { REPLY_QUEUE_WINDOW_MS, REPLY_QUEUE_WINDOW_LIMIT, REPLY_QUEUE_C_GAP_MS, replyQueueWaitMs } from "../lib/x-reply-queue-policy";
import { directPostCommandText } from "../lib/x-direct-post-policy";
import { loadReplyMetadata, type ReferencePost } from "../lib/x-reference-metadata";
import { loadAuthorProfiles } from "../lib/x-author-profiles";
import { grokLaunchFeeRejection, GROK_EXTERNAL_LAUNCH_FEES } from "../lib/launch-recipient-policy";
import { normalizeLaunchFeeOptions } from "./walletCommands";
import type { WalletCommand } from "./walletCommands";
import { buyTargetContractReply } from "../lib/buy-target-policy";
import { restrictedXSearchQuery, intakeSourceTransition, walletBalanceReadsExcluded, verifiedXReadsOnly, effectiveXIntakeFilters } from "../lib/x-intake-filter";
import { advanceXIntakeSpikeGuard, xAutoIntakeGuardEnabled } from "../lib/x-intake-spike-guard";

import { AUTOMATED_FEE_WORKFLOW_CONTINUATION, isAutomatedFeeWorkflowContinuation } from "../lib/automated-fee-workflow";
import { creatorBurnLaunchReply, creatorBurnSweepAcceptedMessage } from "../lib/creator-burn-messages";
import {
  decodePersistedXWalletIntent,
  explicitInformationalTopic,
  parseXWalletIntent,
  requestedOperations,
  straightforwardCommandOperation,
  walletHelpMessage,
} from "./xWalletIntent";
import type { XWalletIntent } from "./xWalletIntent";
import { fitXReply, xWeightedLength } from "./xText";
import {
  mentionPaginationProgress,
  paginationFailureState,
  shouldRecoverXInteraction,
  shouldSendBurstNotice,
  shouldSendCooldownNotice,
  shouldSendDailyNotice,
  xInteractionDispatchDelay,
} from "../lib/x-operational-policy";
import {
  firstPhotoUrl,
  requestsReferencedLaunchImage,
  selectLaunchImageReference,
  type XReferenceType,
} from "../lib/x-launch-image-policy";
import {
  hasExplicitBotMention,
  isPassiveBotChainReply,
  launchPostAuthorized,
  shouldRestrictChainReply,
} from "../lib/x-passive-chain-policy";

import { X_COMMAND_HELP, X_CONTRACT_CLARIFICATION_TTL_MS, retiredXWorkflow, xCommandReply, tokenClarificationReply } from "../lib/x-command-workflows";
import { exceedsXReplyDepthLimit } from "../lib/x-reply-depth-policy";

// Only reuse locally recorded context. No extra X reads or wallet operations.
export const feeQuestionParentText = internalQuery({
  args: { postId: v.string() },
  handler: async (ctx, { postId }): Promise<string | null> => {
    const parent = await ctx.db.query("xReplyInteractions").withIndex("by_post_id", q => q.eq("postId", postId)).unique()
      || await ctx.db.query("xReplyInteractions").withIndex("by_response_post_id", q => q.eq("responsePostId", postId)).first();
    return parent?.text ?? null;
  },
});

const X_API = "https://api.x.com/2";
export const contextualBuyParent = internalQuery({
  args: { postId: v.string() },
  handler: async (ctx, { postId }): Promise<{ token?: string; text?: string }> => {
    const botReply = await ctx.db.query("xReplyInteractions").withIndex("by_response_post_id", q => q.eq("responsePostId", postId)).unique();
    if (botReply?.status === "completed") {
      const requests = await ctx.db.query("walletRequests").withIndex("by_source_post_id", q => q.eq("sourcePostId", botReply.postId)).collect();
      const addresses = new Set<string>();
      for (const request of requests.filter(r => r.kind === "launch" && r.status === "confirmed")) {
        const launch = await ctx.db.query("tokenLaunches").withIndex("by_request_id", q => q.eq("requestId", request.requestId)).unique();
        if (launch?.tokenAddress && launch.publicPublished) addresses.add(launch.tokenAddress.toLowerCase());
      }
      if (addresses.size === 1) return { token: [...addresses][0] };
    }
    const original = await ctx.db.query("xReplyInteractions").withIndex("by_post_id", q => q.eq("postId", postId)).unique();
    return original ? { text: original.text } : {};
  },
});
const X_MENTION_PAGE_SIZE = 100;
// One page per two-minute poll; persist pagination to drain bursts safely.
const X_MENTION_PAGES_PER_POLL = 1;
const X_POLL_LEASE_MS = 15 * 60_000;
const REFERENCED_IMAGE_FAILURE =
  "Could not prepare that image. Make a new launch post with your token details and attach a static logo, then tag @TheArgosBot.";
const X_DISPATCH_BATCH_SIZE = 5;
const X_DISPATCH_BATCH_DELAY_MS = 1_000;
const MAX_X_REPLY_DEPTH = 6;
function repliesEnabled() {
  return process.env.X_REPLIES_ENABLED === "true";
}

function automatedFeeUpgradeCommandsEnabled() {
  return retiredFeatureEnabled()
    && retiredFeatureEnabled()
    && retiredFeatureEnabled();
}

function standaloneMentionsEnabled() {
  return process.env.X_STANDALONE_MENTIONS_ENABLED === "true";
}

function standaloneMentionsSince() {
  const value = Number(process.env.X_STANDALONE_MENTIONS_SINCE_MS);
  return Number.isFinite(value) && value > 0 ? value : Number.MAX_SAFE_INTEGER;
}

function positiveInteger(name: string, fallback: number, maximum: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0
    ? Math.min(value, maximum)
    : fallback;
}

function premiumSubscription(subscriptionType?: string) {
  return subscriptionType === "Premium" || subscriptionType === "PremiumPlus";
}

function nonNegativeInteger(name: string, fallback: number, maximum: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= 0
    ? Math.min(value, maximum)
    : fallback;
}

function replyLimits(premium = false) {
  const regularDaily = positiveInteger(
    "X_REPLY_USER_DAILY_LIMIT",
    10_000,
    100_000,
  );
  const premiumDaily = Math.max(
    regularDaily,
    positiveInteger("X_REPLY_PREMIUM_DAILY_LIMIT", regularDaily, 100_000),
  );
  return {
    userDaily: premium ? premiumDaily : regularDaily,
    globalDaily: positiveInteger(
      "X_REPLY_GLOBAL_DAILY_LIMIT",
      100_000,
      100_000,
    ),
    userWindow: positiveInteger("X_REPLY_USER_WINDOW_LIMIT", 20, 100),
    globalWindow: positiveInteger("X_REPLY_GLOBAL_WINDOW_LIMIT", 1_000, 10_000),
    windowMs: positiveInteger("X_REPLY_WINDOW_MINUTES", 10, 60) * 60_000,
    cooldownMs:
      nonNegativeInteger("X_REPLY_COOLDOWN_SECONDS", 0, 3_600) * 1_000,
  };
}

function rateLimitMessage(reason: string) {
  if (reason === "user cooldown")
    return "Pending: Wait before sending another request.";
  if (reason === "user daily limit")
    return "You've reached today's wallet request limit. It resets at 00:00 UTC.";
  if (reason === "user burst limit")
    return "Request limit reached. Wait a few minutes.";
  return "I'm handling lots of wallet requests right now. Try again later.";
}

async function helpReply(
  _ctx: ActionCtx,
  topic: Parameters<typeof walletHelpMessage>[0],
) {
  if (topic === "capabilities") return X_COMMAND_HELP;
  if (topic === "buy_sell") return "Tag @TheArgosBot with a full command: buy 10 USDC of TICKER; sell 100 TICKER; swap 50% TOKEN for OTHER. Use a contract address for an unlisted token.";
  if (topic === "send") return "Tag @TheArgosBot with the amount, token and recipient: send 10 USDC to @user or a full wallet address.";
  return walletHelpMessage(topic);
}

function oauthEncode(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

async function hmacSha1Base64(key: string, value: string) {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value)),
  );
  return btoa(String.fromCharCode(...bytes));
}

async function xAuthorization(
  method: "GET" | "POST",
  url: string,
  query: URLSearchParams = new URLSearchParams(),
) {
  const consumerKey = process.env.X_API_KEY;
  const consumerSecret = process.env.X_API_SECRET;
  const accessToken = process.env.X_ACCESS_TOKEN;
  const accessTokenSecret = process.env.X_ACCESS_TOKEN_SECRET;
  if (!consumerKey || !consumerSecret || !accessToken || !accessTokenSecret)
    throw new Error("X OAuth credentials are not configured");
  const oauth: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: crypto.randomUUID().replaceAll("-", ""),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(Math.floor(Date.now() / 1_000)),
    oauth_token: accessToken,
    oauth_version: "1.0",
  };
  const parameters = [...Object.entries(oauth), ...query.entries()]
    .sort(([ak, av], [bk, bv]) =>
      ak === bk ? av.localeCompare(bv) : ak.localeCompare(bk),
    )
    .map(([key, value]) => `${oauthEncode(key)}=${oauthEncode(value)}`)
    .join("&");
  const signatureBase = `${method}&${oauthEncode(url)}&${oauthEncode(parameters)}`;
  oauth.oauth_signature = await hmacSha1Base64(
    `${oauthEncode(consumerSecret)}&${oauthEncode(accessTokenSecret)}`,
    signatureBase,
  );
  return `OAuth ${Object.entries(oauth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${oauthEncode(key)}="${oauthEncode(value)}"`)
    .join(", ")}`;
}

async function xGet<T>(
  path: string,
  query: URLSearchParams,
  timeoutMs = 20_000,
): Promise<T> {
  const url = `${X_API}${path}`;
  const response = await fetch(`${url}?${query}`, {
    headers: { authorization: await xAuthorization("GET", url, query) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const payload = (await response.json().catch(() => ({}))) as T & {
    detail?: string;
  };
  if (!response.ok)
    throw new Error(payload.detail || `X GET failed (${response.status})`);
  return payload;
}

class ReplyPublicationRejectedError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status: number,
    readonly rate: XRateHeaders,
  ) {
    super(message);
  }
}

async function checkPostingAccount() {
  const credentials=[process.env.X_API_KEY,process.env.X_API_SECRET,process.env.X_ACCESS_TOKEN,process.env.X_ACCESS_TOKEN_SECRET].join("\0");
  await verifyXPostingIdentity(credentials,()=>xGet<{data?:{id?:string}}>("/users/me",new URLSearchParams()));
}

class ReplyPublicationDeferredError extends Error {
  constructor(readonly waitMs: number) {
    super("X publication pacing required");
  }
}

type XRateHeaders = { limit?: number; remaining?: number; reset?: number };
function numericHeader(response: Response, name: string) {
  const raw = response.headers.get(name);
  if (!raw?.trim()) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}
function xRateHeaders(response: Response): XRateHeaders {
  return {
    limit: numericHeader(response, "x-rate-limit-limit"),
    remaining: numericHeader(response, "x-rate-limit-remaining"),
    reset: numericHeader(response, "x-rate-limit-reset"),
  };
}
function temporarilyWriteRestricted(status: number, message: string) {
  return (
    status === 403 &&
    /not permitted to access this feature|posting limitation|post limit|status update limit/i.test(
      message,
    )
  );
}

/** The only X POST sender. It consumes a frozen reply, never a wallet command. */
export const drainReplyQueue = internalAction({
  args: { wakeToken: v.string() },
  handler: async (ctx, args): Promise<void> => {
    const reserved = await ctx.runMutation(internal.xReplyQueue.takeNext, args);
    if (!reserved) return;
    const { row, leaseToken } = reserved;
    type Outcome = { outcome: "published" | "retry" | "blocked" | "uncertain"; responsePostId?: string; error?: string; httpStatus?: number; retryAfterMs?: number } & XRateHeaders;
    let outcome: Outcome;
    let attempted = false;
    try {
      let text = socialAddressLinks(row.text);
      if (row.standalone && row.kind !== "graduation") {
        const username = row.username?.replace(/^@/, "");
        if (!username || !/^[a-zA-Z0-9_]{1,15}$/.test(username)) throw new Error("X recipient username unavailable");
        text = `@${username} ${text}`;
      }
      if (!row.allowLong) text = fitXReply(text);
      if (xWeightedLength(text) > (row.allowLong ? 8000 : 280)) throw new Error("X reply exceeded its character limit");
      if (!row.standalone && !row.postId) throw new Error("X reply source unavailable");
      const url = `${X_API}/tweets`;
      const authorization = await xAuthorization("POST", url);
      if (!repliesEnabled()) {
        outcome = { outcome: "retry", error: "X publishing is disabled", retryAfterMs: 60_000 };
      } else {
        await checkPostingAccount();
        attempted = true;
        const response = await fetch(url, {
          method: "POST",
          headers: { authorization, "content-type": "application/json" },
          body: JSON.stringify(row.standalone ? { text } : { text, reply: { in_reply_to_tweet_id: row.postId } }),
          signal: AbortSignal.timeout(20_000),
        });
        const payload = await response.json().catch(() => ({})) as {
          data?: { id?: string }; detail?: string; title?: string; errors?: Array<{ message?: string }>;
        };
        const rate = xRateHeaders(response);
        const error = (payload.detail || payload.errors?.map(e => e.message).filter(Boolean).join("; ") || payload.title || `X publication failed (${response.status})`).slice(0, 1000);
        if (response.ok && payload.data?.id) outcome = { outcome: "published", responsePostId: payload.data.id, httpStatus: response.status, ...rate };
        else if (response.ok || response.status >= 500) {
          // X may have committed a write before returning an incomplete/5xx
          // response. Retain it for reconciliation, never blindly duplicate.
          outcome = { outcome: "uncertain", error, httpStatus: response.status, ...rate };
        } else {
          const rawRetryAfter = response.headers.get("retry-after");
          const parsedSeconds = rawRetryAfter === null ? NaN : Number(rawRetryAfter);
          const retryAfterMs = Number.isFinite(parsedSeconds) ? Math.max(0, parsedSeconds * 1000)
            : rawRetryAfter ? Math.max(0, Date.parse(rawRetryAfter) - Date.now()) : undefined;
          outcome = {
            outcome: response.status === 429 || temporarilyWriteRestricted(response.status, error) ? "retry" : "blocked",
            error, httpStatus: response.status, ...rate,
            ...(retryAfterMs !== undefined && Number.isFinite(retryAfterMs) ? { retryAfterMs } : {}),
          };
        }
      }
    } catch (error) {
      outcome = { outcome: attempted ? "uncertain" : "blocked", error: error instanceof Error ? error.message.slice(0, 1000) : "X publication failed" };
    }
    // Keep persistence outside the network catch: a DB failure after success
    // must not be mistaken for an explicit X rejection and resubmitted.
    await ctx.runMutation(internal.xReplyQueue.finish, { queueId: row._id, leaseToken, ...outcome });
  },
});

export const publishStandalonePost = internalAction({
  args: { text: v.string(), publicationKey: v.string(), launchId: v.id("tokenLaunches") },
  handler: async (ctx, args): Promise<{ status: "queued" | "posted" | "rejected" | "uncertain"; postId?: string; error?: string }> => {
    const queued = await ctx.runMutation(internal.xReplyQueue.enqueue, {
      key: args.publicationKey, text: args.text, launchId: args.launchId, kind: "graduation", ok: true,
    });
    if (queued.status === "published" && queued.responsePostId) return { status: "posted", postId: queued.responsePostId };
    if (queued.status === "queued" || queued.status === "paused" || queued.status === "sending") return { status: "queued" };
    return { status: queued.status === "cancelled" || queued.status === "expired" ? "rejected" : "uncertain", error: `Publication queue: ${queued.status}` };
  },
});

// Legacy audit/reservation API; live publishers now exclusively use xReplyQueue.
export const beginStandalonePublication = internalMutation({
  args: { publicationKey: v.string() },
  handler: async (ctx, { publicationKey }) => {
    if (process.env.X_REPLIES_ENABLED !== "true") return { reserved: false, waitMs: 60_000 };
    const prior = await ctx.db.query("xPublicationEvents").withIndex("by_post_id", q => q.eq("postId", publicationKey)).order("desc").first();
    if (prior && prior.status !== "rejected") return { reserved: false, waitMs: 0, priorStatus: prior.status, responsePostId: prior.responsePostId };
    const now = Date.now();
    const capacity = await publicationCapacity(ctx, now);
    if (capacity.waitMs) return { reserved: false, waitMs: capacity.waitMs };
    const eventId = await ctx.db.insert("xPublicationEvents", { postId: publicationKey, replyCategory: "other", status: "reserved", createdAt: now, updatedAt: now });
    return { reserved: true, waitMs: 0, eventId };
  },
});

export const publicationBudgetStatus = internalQuery({
  args: {},
  handler: async (ctx) => {
    const state = await ctx.db.query("xReplyQueueState").withIndex("by_key", q => q.eq("key", "main")).unique();
    const now = Date.now(), attempts = state?.attempts ?? [];
    const groups = await Promise.all((["A", "B", "C"] as const).map(async priority => {
      const entries = await ctx.db.query("xReplyQueue").withIndex("by_status_priority_ready", q => q.eq("status", "queued").eq("priority", priority)).take(1001);
      return { priority, queued: entries.length, countIsLowerBound: entries.length === 1001, oldestReadyAt: entries[0]?.readyAt,
        waitMs: replyQueueWaitMs(attempts, priority, now, state ?? undefined) };
    }));
    return { policy: "priority_queue", initialized: Boolean(state), enabled: repliesEnabled(), windowMs: REPLY_QUEUE_WINDOW_MS,
      limit: REPLY_QUEUE_WINDOW_LIMIT, lowPriorityGapMs: REPLY_QUEUE_C_GAP_MS,
      recentAttempts: attempts.filter(a => a.at > now - REPLY_QUEUE_WINDOW_MS).length, groups,
      activeId: state?.activeId, wakeAt: state?.wakeAt, remaining: state?.remaining, reset: state?.reset };
  },
});

class ReplyPublicationUncertainError extends Error {}
class ReplyPublicationSuppressedError extends Error {}

class ReplyPublicationQueuedError extends Error {}

async function publishReplyOnce(
  ctx: ActionCtx,
  text: string,
  sourcePostId: string,
  publicationKey?: string,
  allowLongReply = false,
  options?: { ok?: boolean; kind?: "reply" },
) {
  const queued = await ctx.runMutation(internal.xReplyQueue.enqueue, {
    key: publicationKey || sourcePostId, postId: sourcePostId, text,
    kind: options?.kind ?? "reply",
    allowLong: allowLongReply, ...options,
  });
  if (queued.status === "published" && queued.responsePostId) return queued.responsePostId;
  if (queued.status === "queued" || queued.status === "sending") throw new ReplyPublicationQueuedError("Reply saved for publication");
  if (queued.status === "cancelled" || queued.status === "expired") throw new ReplyPublicationSuppressedError(queued.status);
  throw new ReplyPublicationUncertainError(`Reply retained for review: ${queued.status}`);
}

export const getPollState = internalQuery({
  args: {},
  handler: async (ctx) =>
    await ctx.db
      .query("xReplyState")
      .withIndex("by_key", (q) => q.eq("key", "mentions"))
      .unique(),
});

export const preparePollSource = internalMutation({
  args: {},
  handler: async ctx => {
    const state = await ctx.db.query("xReplyState").withIndex("by_key", q => q.eq("key", "mentions")).unique();
    const now = Date.now();
    if (!state?.leaseUntil || state.leaseUntil <= now) throw new Error("Poll lease required");
    const guard = advanceXIntakeSpikeGuard(state.intakeSpikeGuard, now, [], xAutoIntakeGuardEnabled(), {
      excludeWalletBalance: walletBalanceReadsExcluded(), verifiedOnly: verifiedXReadsOnly(),
    });
    if (JSON.stringify(guard.state) !== JSON.stringify(state.intakeSpikeGuard))
      await ctx.db.patch(state._id, { intakeSpikeGuard: guard.state });
    const effectiveFilters = effectiveXIntakeFilters(guard.filters);
    const patch = intakeSourceTransition(state.intakeSource, effectiveFilters.excludeWalletBalance, now, effectiveFilters.verifiedOnly, effectiveFilters.countries, effectiveFilters.excludeShowMyWallet);
    if (patch) await ctx.db.patch(state._id, patch);
    return { ...state, ...patch, intakeSpikeGuard: guard.state, effectiveFilters };
  },
});

// Called once per fetched page, before profiles/AI. No additional X requests,
// historical scans, response jobs, or environment-variable writes are needed.
export const observeIntakeTraffic = internalMutation({
  args: { postIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    if (!xAutoIntakeGuardEnabled()) return effectiveXIntakeFilters();
    if (args.postIds.length > X_MENTION_PAGE_SIZE) throw new Error("Intake observation exceeds one page");
    const state = await ctx.db.query("xReplyState").withIndex("by_key", q => q.eq("key", "mentions")).unique();
    const now = Date.now();
    if (!state?.leaseUntil || state.leaseUntil <= now) throw new Error("Poll lease required");
    const guard = advanceXIntakeSpikeGuard(state.intakeSpikeGuard, now, args.postIds, true, {
      excludeWalletBalance: walletBalanceReadsExcluded(), verifiedOnly: verifiedXReadsOnly(),
    });
    if (JSON.stringify(guard.state) !== JSON.stringify(state.intakeSpikeGuard))
      await ctx.db.patch(state._id, { intakeSpikeGuard: guard.state, updatedAt: now });
    return effectiveXIntakeFilters(guard.filters);
  },
});

export const consumeReplyLimit = internalMutation({
  args: { xUserId: v.string(), premium: v.boolean(), postId: v.optional(v.string()) },
  handler: async (ctx, { xUserId, premium, postId }) => {
    if (postId) {
      const interaction = await ctx.db.query("xReplyInteractions").withIndex("by_post_id", q => q.eq("postId", postId)).unique();
      if (interaction?.authorXUserId === xUserId && interaction.authorVerified !== true
        && (await unverifiedReplyDay(ctx, xUserId)).count >= UNVERIFIED_REPLY_LIMIT
        && !await admitUnverifiedContinuation(ctx, interaction))
        return { allowed: false, reason: "unverified daily reply limit", shouldNotify: false };

    }
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const limits = replyLimits(premium);
    const keys = [`user:${xUserId}`, "global"];
    const records = await Promise.all(
      keys.map((key) =>
        ctx.db
          .query("xReplyRateLimits")
          .withIndex("by_key", (q) => q.eq("key", key))
          .unique(),
      ),
    );
    const states = records.map((record) => {
      const sameDay = record?.utcDay === day;
      const sameWindow = Boolean(
        record && now - record.windowStartedAt < limits.windowMs,
      );
      return {
        dailyCount: sameDay ? record!.dailyCount : 0,
        windowCount: sameWindow ? record!.windowCount : 0,
        windowStartedAt: sameWindow ? record!.windowStartedAt : now,
        lastAcceptedAt: record?.lastAcceptedAt || 0,
      };
    });
    if (
      limits.cooldownMs > 0 &&
      now - states[0].lastAcceptedAt < limits.cooldownMs
    ) {
      // Publish at most one notice for each accepted-request cooldown period.
      // A later accepted request starts a new period and may receive one new notice.
      const shouldNotify = shouldSendCooldownNotice(
        records[0]?.lastCooldownNoticeAt,
        states[0].lastAcceptedAt,
      );
      if (shouldNotify && records[0])
        await ctx.db.patch(records[0]._id, {
          lastCooldownNoticeAt: now,
          updatedAt: now,
        });
      return { allowed: false, reason: "user cooldown", shouldNotify };
    }
    if (states[0].dailyCount >= limits.userDaily) {
      const shouldNotify = shouldSendDailyNotice(
        records[0]?.lastDailyNoticeAt,
        day,
      );
      if (shouldNotify && records[0])
        await ctx.db.patch(records[0]._id, {
          lastDailyNoticeAt: now,
          updatedAt: now,
        });
      return { allowed: false, reason: "user daily limit", shouldNotify };
    }
    if (states[1].dailyCount >= limits.globalDaily)
      return {
        allowed: false,
        reason: "global daily limit",
        shouldNotify: false,
      };
    if (states[0].windowCount >= limits.userWindow) {
      const shouldNotify = shouldSendBurstNotice(
        records[0]?.lastBurstNoticeAt,
        states[0].windowStartedAt,
      );
      if (shouldNotify && records[0])
        await ctx.db.patch(records[0]._id, {
          lastBurstNoticeAt: now,
          updatedAt: now,
        });
      return { allowed: false, reason: "user burst limit", shouldNotify };
    }
    if (states[1].windowCount >= limits.globalWindow)
      return {
        allowed: false,
        reason: "global burst limit",
        shouldNotify: false,
      };
    for (let index = 0; index < keys.length; index += 1) {
      const value = {
        utcDay: day,
        dailyCount: states[index].dailyCount + 1,
        windowStartedAt: states[index].windowStartedAt,
        windowCount: states[index].windowCount + 1,
        lastAcceptedAt: now,
        updatedAt: now,
      };
      if (records[index]) await ctx.db.patch(records[index]!._id, value);
      else
        await ctx.db.insert("xReplyRateLimits", { key: keys[index], ...value });
    }
    return { allowed: true, reason: "accepted", shouldNotify: false };
  },
});

export const admitWorkflowContinuation = internalMutation({
  args: { ownerXUserId: v.string(), postId: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const windowMs = 15 * 60_000;
    const record = await ctx.db.query("xWorkflowReplyLimits")
      .withIndex("by_owner", q => q.eq("ownerXUserId", args.ownerXUserId)).unique();
    const slots = (record?.slots || []).filter(slot => slot.at > now - windowMs);
    if (slots.some(slot => slot.postId === args.postId)) return { allowed: true, notify: false };
    if ((record?.cooldownUntil || 0) > now) {
      return { allowed: false, notify: record?.noticePostId === args.postId, cooldownUntil: record!.cooldownUntil };
    }
    if (slots.length >= 20) {
      const cooldownUntil = now + windowMs;
      const value = { slots, cooldownUntil, noticePostId: args.postId, updatedAt: now };
      if (record) await ctx.db.patch(record._id, value);
      else await ctx.db.insert("xWorkflowReplyLimits", { ownerXUserId: args.ownerXUserId, ...value });
      return { allowed: false, notify: true, cooldownUntil };
    }
    const value = { slots: [...slots, { postId: args.postId, at: now }], cooldownUntil: undefined, noticePostId: undefined, updatedAt: now };
    if (record) await ctx.db.patch(record._id, value);
    else await ctx.db.insert("xWorkflowReplyLimits", { ownerXUserId: args.ownerXUserId, ...value });
    return { allowed: true, notify: false };
  },
});

export const updatePollState = internalMutation({
  args: {
    newestSeenPostId: v.optional(v.string()),
    backlogPaginationToken: v.optional(v.string()),
    backlogNewestPostId: v.optional(v.string()),
    backlogPaginationFailures: v.optional(v.number()),
    backlogVisitedPaginationTokens: v.optional(v.array(v.string())),
    clearBacklog: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const state = await ctx.db
      .query("xReplyState")
      .withIndex("by_key", (q) => q.eq("key", "mentions"))
      .unique();
    const { clearBacklog, ...updates } = args;
    const patch = clearBacklog
      ? {
          ...updates,
          backlogPaginationToken: undefined,
          backlogNewestPostId: undefined,
          backlogVisitedPaginationTokens: undefined,
          leaseUntil: undefined,
          lastPolledAt: now,
          updatedAt: now,
        }
      : {
          ...updates,
          leaseUntil: undefined,
          lastPolledAt: now,
          updatedAt: now,
        };
    if (state) await ctx.db.patch(state._id, patch);
    else
      await ctx.db.insert("xReplyState", {
        key: "mentions",
        ...updates,
        lastPolledAt: now,
        updatedAt: now,
      });
  },
});

export const acquirePollLease = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const state = await ctx.db
      .query("xReplyState")
      .withIndex("by_key", (q) => q.eq("key", "mentions"))
      .unique();
    if (state?.leaseUntil && state.leaseUntil > now) return false;
    if (state)
      await ctx.db.patch(state._id, {
        leaseUntil: now + X_POLL_LEASE_MS,
        updatedAt: now,
      });
    else
      await ctx.db.insert("xReplyState", {
        key: "mentions",
        leaseUntil: now + X_POLL_LEASE_MS,
        updatedAt: now,
      });
    return true;
  },
});

export const releasePollLease = internalMutation({
  args: {},
  handler: async (ctx) => {
    const state = await ctx.db
      .query("xReplyState")
      .withIndex("by_key", (q) => q.eq("key", "mentions"))
      .unique();
    if (state)
      await ctx.db.patch(state._id, {
        leaseUntil: undefined,
        updatedAt: Date.now(),
      });
  },
});

export const reserveInteraction = internalMutation({
  args: {
    postId: v.string(),
    rootPostId: v.optional(v.string()),
    editIds: v.optional(v.array(v.string())),
    sourceCreatedAt: v.optional(v.number()),
    authorXUserId: v.string(),
    authorVerified: v.optional(v.boolean()),
    text: v.string(),
    mediaUrl: v.optional(v.string()),
    mediaSource: v.optional(v.union(v.literal("direct"), v.literal("quoted"), v.literal("replied_to"))),
    referencedPostId: v.optional(v.string()),
    referencedPostType: v.optional(
      v.union(v.literal("quoted"), v.literal("replied_to")),
    ),
    nestedReply: v.optional(v.boolean()),
    botParentAuthorized: v.optional(v.boolean()),
    parentPostId: v.optional(v.string()),
    replyDepth: v.optional(v.number()),
    parsedIntentJson: v.optional(v.string()),
    recipientAddress: v.optional(v.string()),
    guidedHelpStateJson: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const parent = args.parentPostId && !args.parsedIntentJson && buyTargetContractReply(directPostCommandText(args.text))
      ? await ctx.db.query("xReplyInteractions").withIndex("by_response_post_id", q => q.eq("responsePostId", args.parentPostId)).unique() : null;
    const radarContinuationAuthorized = !!parent && parent.authorXUserId === args.authorXUserId
      && parent.commandKind === "token_scan_ca" && parent.updatedAt > Date.now() - 10 * 60_000;
    if(isXBotAuthor(args.authorXUserId)||(!explicitReplyRequest(args.text,args.parentPostId) && !radarContinuationAuthorized))return false;
    const existing = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (existing) return false;
    const rootPostId = args.rootPostId ?? args.postId;
    if (await ctx.db.query('xReplyInteractions').withIndex('by_root_post_id', q => q.eq('rootPostId', rootPostId)).first()) return false;
    // Older interactions predate the edit-root index. Check every edit ID so
    // deploying this guard cannot authorize another version of an old command.
    for (const id of args.editIds ?? [rootPostId]) {
      if (await ctx.db.query('xReplyInteractions').withIndex('by_post_id', q => q.eq('postId', id)).first()) return false;
    }
    const {editIds: _editIds, ...stored} = args;
    const now = Date.now();
    await ctx.db.insert("xReplyInteractions", {
      ...stored,
      rootPostId,
      status: "received",
      ...(radarContinuationAuthorized ? { radarContinuationAuthorized: true } : {}),
      createdAt: now,
      updatedAt: now,
    });
    return true;
  },
});

export const sourceAuthority = internalQuery({args:{postId:v.string()},handler:async(ctx,{postId})=>{
  const row=await ctx.db.query('xReplyInteractions').withIndex('by_post_id',q=>q.eq('postId',postId)).unique();
  return row?{rootPostId:row.rootPostId??row.postId,sourceCreatedAt:row.sourceCreatedAt??xPostTimestamp(row.rootPostId??row.postId)}:null;
}});

export const updateInteraction = internalMutation({
  args: {
    postId: v.string(),
    status: v.union(
      v.literal("received"),
      v.literal("processing"),
      v.literal("publishing"),
      v.literal("completed"),
      v.literal("rejected"),
      v.literal("failed"),
    ),
    commandKind: v.optional(v.string()),
    responsePostId: v.optional(v.string()),
    safeError: v.optional(v.string()),
    guidedHelpStateJson: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (interaction?.commandKind === "operator_cancelled") return;
    if (interaction?.walletLookupSuppressed) return;
    if (interaction?.replySuppressedReason) return;
    // The saved publication owns status until its publisher settles it.
    if (interaction?.publicationQueued) return;
    if (interaction)
      await ctx.db.patch(interaction._id, {
        status: args.status,
        commandKind: args.commandKind,
        responsePostId: args.responsePostId,
        safeError: args.safeError,
        guidedHelpStateJson: args.guidedHelpStateJson,
        updatedAt: Date.now(),
      });
  },
});

export const replyDepthFromParent = internalQuery({
  args: { parentPostId: v.string() },
  handler: async (ctx, { parentPostId }) => {
    const parentInteraction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", parentPostId))
      .unique();
    if (parentInteraction) return (parentInteraction.replyDepth || 0) + 1;
    const botReplyInteraction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_response_post_id", (q) =>
        q.eq("responsePostId", parentPostId),
      )
      .unique();
    // The bot response is one level below its source interaction, and this
    // incoming reply is one further level below the bot response.
    if (botReplyInteraction) return (botReplyInteraction.replyDepth || 0) + 2;
    return undefined;
  },
});

export const insufficientEthReplyContext = internalQuery({
  args: { ownerXUserId: v.string(), parentPostId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.parentPostId) return false;
    const parent = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_response_post_id", q => q.eq("responsePostId", args.parentPostId!))
      .unique();
    return Boolean(parent && parent.authorXUserId === args.ownerXUserId && parent.safeError
      && isInsufficientEthReply(parent.safeError));
  },
});

export const ownedBotReplyContext = internalQuery({
  args: { ownerXUserId: v.string(), parentPostId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.parentPostId) return false;
    const parent = await ctx.db.query("xReplyInteractions")
      .withIndex("by_response_post_id", q => q.eq("responsePostId", args.parentPostId!)).unique();
    return Boolean(parent && parent.authorXUserId === args.ownerXUserId);
  },
});

export const botReplyContext = internalQuery({
  args: { parentPostId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.parentPostId) return false;
    const parent = await ctx.db.query("xReplyInteractions")
      .withIndex("by_response_post_id", q => q.eq("responsePostId", args.parentPostId!)).unique();
    return Boolean(parent);
  },
});

type AmbiguousTokenField = "token" | "fromToken" | "toToken" | "pairAsset";

function ambiguousTokenField(command: WalletCommand, ticker?: string): AmbiguousTokenField | null {
  if (command.kind === "show_burned") return "token";
  const normalizedTicker = ticker?.replace(/^\$/, "").toUpperCase();
  if ("token" in command && typeof command.token === "string"
    && (!normalizedTicker || command.token.replace(/^\$/, "").toUpperCase() === normalizedTicker)) return "token";
  if (command.kind === "swap_token_for_token") {
    if (!normalizedTicker || command.fromToken.replace(/^\$/, "").toUpperCase() === normalizedTicker) return "fromToken";
    if (command.toToken.replace(/^\$/, "").toUpperCase() === normalizedTicker) return "toToken";
  }
  if ("pairAsset" in command && typeof command.pairAsset === "string"
    && (!normalizedTicker || command.pairAsset.replace(/^\$/, "").toUpperCase() === normalizedTicker)) return "pairAsset";
  return null;
}

function replaceAmbiguousToken(intent: Extract<XWalletIntent, { kind: "command" }>, field: AmbiguousTokenField, token: string): XWalletIntent {
  if (field === "token" && "token" in intent.command)
    return { kind: "command", command: { ...intent.command, token } } as XWalletIntent;
  if (intent.command.kind === "swap_token_for_token")
    return { kind: "command", command: { ...intent.command, [field]: token } } as XWalletIntent;
  if (field === "pairAsset" && "pairAsset" in intent.command)
    return { kind: "command", command: { ...intent.command, pairAsset: token } } as XWalletIntent;
  return intent;
}

function ambiguousTokenValue(command: WalletCommand, field: AmbiguousTokenField) {
  if (field === "token") return "token" in command && typeof command.token === "string" ? command.token : null;
  if (field === "pairAsset") return "pairAsset" in command && typeof command.pairAsset === "string" ? command.pairAsset : null;
  return command.kind === "swap_token_for_token" ? command[field] : null;
}

function decodeAmbiguousTokenState(value?: string) {
  if (!value || value.length > 2_000) return null;
  try {
    const parsed = JSON.parse(value) as { type?: unknown; reason?: unknown; intent?: unknown; field?: unknown; explicitMentionAuthorized?: unknown };
    if (parsed.type !== "ambiguous_token" || !["duplicate_ticker","unknown_ticker"].includes(String(parsed.reason)) || parsed.explicitMentionAuthorized !== true) return null;
    const intent = decodePersistedXWalletIntent(JSON.stringify(parsed.intent));
    if (intent.kind !== "command") return null;
    const field = parsed.field === "token" || parsed.field === "fromToken" || parsed.field === "toToken" || parsed.field === "pairAsset"
      ? parsed.field
      : ambiguousTokenField(intent.command);
    const identifier=field?ambiguousTokenValue(intent.command,field):null;
    return field && identifier && !/^0x/i.test(identifier) ? { intent, field, reason:parsed.reason, explicitMentionAuthorized: parsed.explicitMentionAuthorized } : null;
  } catch {
    return null;
  }
}

export const ambiguousTokenReplyContext = internalQuery({
  args: { ownerXUserId: v.string(), parentPostId: v.optional(v.string()), consumerPostId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.parentPostId) return null;
    const parent = await ctx.db.query("xReplyInteractions")
      .withIndex("by_response_post_id", q => q.eq("responsePostId", args.parentPostId!)).unique();
    if (!parent || parent.authorXUserId !== args.ownerXUserId
      || parent.updatedAt < Date.now() - X_CONTRACT_CLARIFICATION_TTL_MS
      || (parent.guidedHelpConsumedByPostId && parent.guidedHelpConsumedByPostId !== args.consumerPostId)) return null;
    return decodeAmbiguousTokenState(parent.guidedHelpStateJson);
  },
});

export const claimAmbiguousTokenReply = internalMutation({
  args: { ownerXUserId: v.string(), parentPostId: v.string(), consumerPostId: v.string() },
  handler: async (ctx, args) => {
    const parent = await ctx.db.query("xReplyInteractions")
      .withIndex("by_response_post_id", q => q.eq("responsePostId", args.parentPostId)).unique();
    if (!parent || parent.authorXUserId !== args.ownerXUserId
      || parent.updatedAt < Date.now() - X_CONTRACT_CLARIFICATION_TTL_MS
      || !decodeAmbiguousTokenState(parent.guidedHelpStateJson)) return false;
    if (parent.guidedHelpConsumedByPostId) return parent.guidedHelpConsumedByPostId === args.consumerPostId;
    await ctx.db.patch(parent._id, { guidedHelpConsumedByPostId: args.consumerPostId, updatedAt: Date.now() });
    return true;
  },
});

export const bindInteractionMedia = internalMutation({
  args: {
    postId: v.string(),
    mediaUrl: v.string(),
    mediaSource: v.union(v.literal("quoted"), v.literal("replied_to")),
    referencedPostId: v.string(),
  },
  handler: async (ctx, args) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (!interaction) throw new Error("X interaction was not reserved");
    if (interaction.mediaUrl) return interaction.mediaUrl;
    if (
      interaction.referencedPostId !== args.referencedPostId ||
      interaction.referencedPostType !== args.mediaSource
    ) {
      throw new Error("X referenced image binding mismatch");
    }
    await ctx.db.patch(interaction._id, {
      mediaUrl: args.mediaUrl,
      mediaSource: args.mediaSource,
      updatedAt: Date.now(),
    });
    return args.mediaUrl;
  },
});

export const recordBacklogPaginationFailure = internalMutation({
  args: {},
  handler: async (ctx) => {
    const state = await ctx.db
      .query("xReplyState")
      .withIndex("by_key", (q) => q.eq("key", "mentions"))
      .unique();
    if (!state?.backlogPaginationToken) return false;
    const { failures, reset } = paginationFailureState(
      state.backlogPaginationFailures,
    );
    await ctx.db.patch(
      state._id,
      reset
        ? {
            backlogPaginationToken: undefined,
            backlogNewestPostId: undefined,
            backlogPaginationFailures: 0,
            updatedAt: Date.now(),
          }
        : { backlogPaginationFailures: failures, updatedAt: Date.now() },
    );
    return reset;
  },
});

// Kept for existing operator tooling. This does not post, and is not used by
// the durable queue or any live publication action.
export const beginReplyPublication = internalMutation({
  args: { postId: v.string(), publicationKey: v.optional(v.string()), replyText: v.optional(v.string()) },
  handler: async (ctx, { postId, publicationKey, replyText }) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", postId))
      .unique();
    if (!interaction || (!explicitReplyRequest(interaction.text,interaction.parentPostId) && !authorizedRadarContinuation(interaction)) || isXBotAuthor(interaction.authorXUserId) || interaction.commandKind === "operator_cancelled")
      return { reserved: false, waitMs: 0 };
    if (interaction.replySuppressedReason)
      return { reserved: false, waitMs: 0, suppressedReason: interaction.replySuppressedReason };
    const suppressedReason = temporaryXReplySuppressionReason(replyText ?? "");
    if (suppressedReason) {
      // Don't rewrite an ordinary reply whose publication already began.
      if (!publicationKey && (interaction.publicationAttempted || interaction.responsePostId || interaction.status === "publishing"))
        return { reserved: false, waitMs: 0 };
      await ctx.db.patch(interaction._id, {
        status: "rejected",
        replySuppressedReason: suppressedReason,
        nextRetryAt: undefined,
        safeError: `X response silently suppressed: ${suppressedReason}`,
        updatedAt: Date.now(),
      });
      // No publication reservation, X API call, replacement reply, or retry.
      return { reserved: false, waitMs: 0, suppressedReason };
    }
    if (await suppressReadOnlyReply(ctx, interaction, true)) {
      return { reserved: false, waitMs: 0 };
    }
    if (publicationKey) {
      const prior = await ctx.db
        .query("xPublicationEvents")
        .withIndex("by_post_id", (q) => q.eq("postId", publicationKey))
        .order("desc")
        .first();
      // A published or uncertain follow-up must never be repeated. Explicit
      // X rejections remain retryable through the caller's bounded workflow.
      if (prior && prior.status !== "rejected")
        return { reserved: false, waitMs: 0 };
    } else if (
      interaction.publicationAttempted ||
      interaction.status === "publishing" ||
      interaction.responsePostId ||
      interaction.status === "completed" ||
      interaction.status === "rejected"
    )
      return { reserved: false, waitMs: 0 };
    const insufficientEthReply = isInsufficientEthReply(replyText ?? "");
    if (insufficientEthReply && await suppressInsufficientEthReply(ctx, interaction, publicationKey)) {
      return { reserved: false, waitMs: 0, suppressedReason: "insufficient_eth_reply_budget" };
    }
    const now = Date.now();
    const capacity = await publicationCapacity(ctx, now);
    const category = insufficientEthReply ? "insufficient_eth" : readOnlyReplyCategory(interaction);
    if (category && capacity.lowPriorityFull) {
      await rejectReadOnlyReply(ctx, interaction, category);
      return { reserved: false, waitMs: 0, suppressedReason: `${category}_reply_budget` };
    }
    const waitMs = capacity.waitMs;
    if (waitMs > 0) {
      if (category) {
        // Low-priority read-only responses never accumulate a publication backlog.
        await rejectReadOnlyReply(ctx, interaction, category);
        return { reserved: false, waitMs: 0 };
      }
      return { reserved: false, waitMs };
    }
    const eventId = await ctx.db.insert("xPublicationEvents", {
      postId: publicationKey || postId,
      replyCategory: category ?? "other",
      status: "reserved",
      createdAt: now,
      updatedAt: now,
    });
    if (!publicationKey)
      await ctx.db.patch(interaction._id, {
        status: "publishing",
        publicationAttempted: true,
        updatedAt: now,
      });
    return { reserved: true, waitMs: 0, eventId };
  },
});

export const completePublicationEvent = internalMutation({
  args: {
    eventId: v.id("xPublicationEvents"),
    status: v.union(
      v.literal("published"),
      v.literal("rejected"),
      v.literal("uncertain"),
    ),
    responsePostId: v.optional(v.string()),
    httpStatus: v.optional(v.number()),
    error: v.optional(v.string()),
    limit: v.optional(v.number()),
    remaining: v.optional(v.number()),
    reset: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.eventId, {
      status: args.status,
      responsePostId: args.responsePostId,
      httpStatus: args.httpStatus,
      error: args.error,
      rateLimit: args.limit,
      rateLimitRemaining: args.remaining,
      rateLimitReset: args.reset,
      updatedAt: Date.now(),
    });
  },
});

export const deferInteractionPublication = internalMutation({
  args: { postId: v.string(), delayMs: v.number(), safeError: v.string() },
  handler: async (ctx, { postId, delayMs, safeError }) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", postId))
      .unique();
    if (
      !interaction ||
      interaction.responsePostId ||
      interaction.status === "completed" ||
      interaction.status === "rejected"
    )
      return false;
    const nextRetryAt = Date.now() + Math.max(60_000, delayMs);
    await ctx.db.patch(interaction._id, {
      status: "failed",
      publicationAttempted: false,
      nextRetryAt,
      safeError,
      updatedAt: Date.now(),
    });
    return nextRetryAt;
  },
});

export const resetReplyPublication = internalMutation({
  args: { postId: v.string(), safeError: v.string() },
  handler: async (ctx, args) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (interaction?.status === "publishing" && !interaction.responsePostId) {
      await ctx.db.patch(interaction._id, {
        status: "failed",
        publicationAttempted: false,
        safeError: args.safeError,
        updatedAt: Date.now(),
      });
    }
  },
});

export const bindInteractionIntent = internalMutation({
  args: { postId: v.string(), parsedIntentJson: v.string() },
  handler: async (ctx, args) => {
    if (args.parsedIntentJson.length > 8_000)
      throw new Error("parsed X intent is too large");
    decodePersistedXWalletIntent(args.parsedIntentJson);
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (!interaction) throw new Error("X interaction was not reserved");
    if (interaction.parsedIntentJson) return interaction.parsedIntentJson;
    await ctx.db.patch(interaction._id, {
      parsedIntentJson: args.parsedIntentJson,
      updatedAt: Date.now(),
    });
    return args.parsedIntentJson;
  },
});

export const markPublicationTerminalFailure = internalMutation({
  args: { postId: v.string(), safeError: v.string() },
  handler: async (ctx, args) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (
      !interaction ||
      interaction.responsePostId ||
      interaction.status === "completed" ||
      interaction.status === "rejected"
    )
      return;
    await ctx.db.patch(interaction._id, {
      status: "failed",
      publicationAttempted: false,
      nextRetryAt: undefined,
      retryCount: Math.max(6, interaction.retryCount || 0),
      safeError: args.safeError,
      updatedAt: Date.now(),
    });
  },
});

export const markRateLimitPublicationRetry = internalMutation({
  args: {
    postId: v.string(),
    reason: v.string(),
    attempt: v.number(),
    nextRetryAt: v.number(),
  },
  handler: async (ctx, args) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (
      !interaction ||
      interaction.responsePostId ||
      interaction.status === "completed" ||
      interaction.status === "rejected"
    )
      return;
    await ctx.db.patch(interaction._id, {
      status: "failed",
      commandKind: "rate_limited",
      publicationAttempted: false,
      retryCount: args.attempt,
      nextRetryAt: args.nextRetryAt,
      safeError: args.reason,
      updatedAt: Date.now(),
    });
  },
});

export const bindInteractionRecipient = internalMutation({
  args: {
    postId: v.string(),
    recipientXUserId: v.string(),
    recipientAddress: v.string(),
  },
  handler: async (ctx, args) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (!interaction) throw new Error("X interaction was not reserved");
    if (interaction.recipientXUserId || interaction.recipientAddress) {
      if (
        interaction.recipientXUserId !== args.recipientXUserId ||
        interaction.recipientAddress?.toLowerCase() !==
          args.recipientAddress.toLowerCase()
      ) {
        throw new Error("X recipient binding mismatch");
      }
      return {
        recipientXUserId: interaction.recipientXUserId,
        recipientAddress: interaction.recipientAddress,
      };
    }
    await ctx.db.patch(interaction._id, {
      recipientXUserId: args.recipientXUserId,
      recipientAddress: args.recipientAddress,
      updatedAt: Date.now(),
    });
    return {
      recipientXUserId: args.recipientXUserId,
      recipientAddress: args.recipientAddress,
    };
  },
});

export const bindLaunchFeeDestination = internalMutation({
 args:{postId:v.string(),destinationJson:v.string()},handler:async(ctx,args)=>{
  const row=await ctx.db.query('xReplyInteractions').withIndex('by_post_id',q=>q.eq('postId',args.postId)).unique();
  if(!row)throw Error('X interaction missing.');
  if(row.launchFeeDestinationJson)return row.launchFeeDestinationJson;
  const dest=JSON.parse(args.destinationJson);
  if(dest.platform==='x'){
    if(!row.recipientXUserId||row.recipientAddress?.toLowerCase()!==dest.address.toLowerCase())throw Error('Fee wallet binding changed.');
    dest.userId=row.recipientXUserId;
  }
  const json=JSON.stringify(dest);await ctx.db.patch(row._id,{launchFeeDestinationJson:json});return json;
 }
});
async function resolveLaunchDestination(ctx:ActionCtx,postId:string,recipient:string,saved?:string){
 if(saved)return JSON.parse(saved);
 let destination;
 if(recipient.startsWith('https://github.com/')){
  const github=await resolveGithubFeeRecipient(recipient),config=arcConfigFromEnv(),rpc=createArcRpc(config),head=await checkArcRpc(rpc,config);
  await verifyPortal8(rpc,head.number);
  const address=await read8<string>(rpc,head.number,PORTAL8_IDENTITY,portal8ReadAbi,'predict',[toHex('github',{size:32}),BigInt(github.userId)]);
  destination={platform:'github',userId:github.userId,address:getAddress(address),recipient};
 }else if(recipient.startsWith('@'))destination={platform:'x',address:await resolveXRecipient(ctx,postId,recipient),recipient};
 else destination={platform:'wallet',address:getAddress(recipient),recipient};
 return JSON.parse(await ctx.runMutation(internal.xReplies.bindLaunchFeeDestination,{postId,destinationJson:JSON.stringify(destination)}));
}

async function resolveXRecipient(
  ctx: ActionCtx,
  postId: string,
  recipient: string,
) {
  if (/^0x[a-fA-F0-9]{40}$/.test(recipient)) return recipient;
  const username = recipient.replace(/^@/, "");
  if (!/^[a-zA-Z0-9_]{1,15}$/.test(username))
    throw new Error("invalid X recipient");
  const query = new URLSearchParams({
    "user.fields": "id,username,verified,verified_type,subscription_type",
  });
  const response = await xGet<{ data?: XUser }>(
    `/users/by/username/${encodeURIComponent(username)}`,
    query,
  );
  const user = response.data;
  if (!user?.id) throw new Error("that X account could not be found");
  await ctx.runMutation(internal.wallets.upsertXUser, {
    xUserId: user.id,
    username: user.username,
    verified: Boolean(user.verified),
    ...(user.verified_type ? { verifiedType: user.verified_type } : {}),
    ...(user.subscription_type
      ? { subscriptionType: user.subscription_type }
      : {}),
  });
  const wallet = await ctx.runAction(internal.wallets.ensureWallet, {
    xUserId: user.id,
  });
  if (!wallet?.address)
    throw new Error("the recipient wallet could not be prepared");
  const bound = await ctx.runMutation(
    internal.xReplies.bindInteractionRecipient,
    {
      postId,
      recipientXUserId: user.id,
      recipientAddress: wallet.address,
    },
  );
  return bound.recipientAddress;
}

export const resolveTerminalRecipient = internalAction({
  args: { recipient: v.string() },
  handler: async (ctx, { recipient }): Promise<string> => {
    if (/^0x[a-fA-F0-9]{40}$/.test(recipient)) return recipient;
    const username = recipient.replace(/^@/, "");
    if (!/^[a-zA-Z0-9_]{1,15}$/.test(username))
      throw new Error("invalid X recipient");
    const response = await xGet<{ data?: XUser }>(
      `/users/by/username/${encodeURIComponent(username)}`,
      new URLSearchParams({
        "user.fields": "id,username,verified,verified_type,subscription_type",
      }),
    );
    const user = response.data;
    if (!user?.id) throw new Error("that X account could not be found");
    await ctx.runMutation(internal.wallets.upsertXUser, {
      xUserId: user.id,
      username: user.username,
      verified: Boolean(user.verified),
      ...(user.verified_type ? { verifiedType: user.verified_type } : {}),
      ...(user.subscription_type
        ? { subscriptionType: user.subscription_type }
        : {}),
    });
    const wallet = await ctx.runAction(internal.wallets.ensureWallet, {
      xUserId: user.id,
    });
    if (!wallet?.address)
      throw new Error("the recipient wallet could not be prepared");
    return wallet.address;
  },
});

async function fetchReferencedPhoto(postId: string) {
  if (!/^\d+$/.test(postId)) return undefined;
  const query = new URLSearchParams({
    expansions: "attachments.media_keys",
    "tweet.fields": "attachments",
    "media.fields": "media_key,type,url",
  });
  const response = await xGet<{
    data?: { attachments?: { media_keys?: string[] } };
    includes?: { media?: Media[] };
  }>(`/tweets/${postId}`, query, 5_000);
  return firstPhotoUrl(
    response.data?.attachments?.media_keys,
    response.includes?.media,
  );
}

async function prepareReferencedLaunchImage(
  ctx: ActionCtx,
  input: {
    postId: string;
    text: string;
    isLaunch: boolean;
    mediaUrl?: string;
    referencedPostId?: string;
    referencedPostType?: XReferenceType;
  },
): Promise<{ mediaUrl?: string; lookupFailed?: boolean }> {
  // A direct attachment (or an image already bound during an earlier attempt)
  // is final. Do not inspect phrases or touch a referenced post in that case.
  if (input.mediaUrl) return { mediaUrl: input.mediaUrl };
  if (
    !input.isLaunch ||
    !requestsReferencedLaunchImage(input.text) ||
    !input.referencedPostId ||
    !input.referencedPostType
  )
    return {};
  try {
    const mediaUrl = await fetchReferencedPhoto(input.referencedPostId);
    if (!mediaUrl) return {};
    const bound = await ctx.runMutation(
      internal.xReplies.bindInteractionMedia,
      {
        postId: input.postId,
        mediaUrl,
        mediaSource: input.referencedPostType,
        referencedPostId: input.referencedPostId,
      },
    );
    return { mediaUrl: bound };
  } catch (error) {
    console.error("x_referenced_image_lookup_failed", {
      postId: input.postId,
      referencedPostId: input.referencedPostId,
      message: error instanceof Error ? error.message : "unknown",
    });
    return { lookupFailed: true };
  }
}

export const getRetryContext = internalQuery({
  args: { postId: v.string() },
  handler: async (ctx, { postId }) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", postId))
      .unique();
    if (!interaction) return null;
    const user = await ctx.db
      .query("xReplyUsers")
      .withIndex("by_x_user_id", (q) =>
        q.eq("xUserId", interaction.authorXUserId),
      )
      .unique();
    return { interaction, user };
  },
});

export const scheduleInteractionRetry = internalMutation({
  args: { postId: v.string(), safeError: v.string() },
  handler: async (ctx, args) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", args.postId))
      .unique();
    if (
      !interaction || interaction.publicationQueued ||
      interaction.status === "completed" ||
      interaction.status === "rejected"
    )
      return;
    // Once publication begins, a network or persistence failure is ambiguous:
    // X may already have accepted the reply. Never auto-republish it.
    if (interaction.status === "publishing") {
      await ctx.db.patch(interaction._id, {
        status: "failed",
        nextRetryAt: undefined,
        safeError: "reply publication outcome requires manual review",
        updatedAt: Date.now(),
      });
      return;
    }
    if(args.safeError===ARC_WALLET_PENDING){
      const now=Date.now();
      if(interaction.safeError===ARC_WALLET_PENDING&&interaction.nextRetryAt&&interaction.nextRetryAt>now)return;
      const delay=arcPendingRetryDelay(interaction.createdAt,now);
      await ctx.db.patch(interaction._id,{status:"failed",retryCount:0,nextRetryAt:now+delay,safeError:ARC_WALLET_PENDING,updatedAt:now});
      await ctx.scheduler.runAfter(delay,internal.xReplies.retryInteraction,{postId:args.postId});
      return;
    }
    if (args.safeError === "claim workflow continuation required" || args.safeError === "automated fee workflow continuation required") {
      const delay = args.safeError === "automated fee workflow continuation required" ? 15_000 : 5_000;
      await ctx.db.patch(interaction._id, {
        status: "failed",
        nextRetryAt: Date.now() + delay,
        safeError: args.safeError,
        updatedAt: Date.now(),
      });
      await ctx.scheduler.runAfter(delay, internal.xReplies.retryInteraction, {
        postId: args.postId,
      });
      return;
    }
    const retryCount = (interaction.retryCount || 0) + 1;
    if (retryCount > 5) {
      await ctx.db.patch(interaction._id, {
        status: "failed",
        retryCount,
        nextRetryAt: undefined,
        safeError: args.safeError,
        updatedAt: Date.now(),
      });
      return;
    }
    const delay = Math.min(15 * 60_000, 30_000 * 2 ** (retryCount - 1));
    await ctx.db.patch(interaction._id, {
      status: "failed",
      retryCount,
      nextRetryAt: Date.now() + delay,
      safeError: args.safeError,
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(delay, internal.xReplies.retryInteraction, {
      postId: args.postId,
    });
  },
});

export const retryInteraction = internalAction({
  args: { postId: v.string() },
  handler: async (ctx, { postId }) => {
    if (!repliesEnabled()) return;
    const current = await ctx.runQuery(internal.xReplies.getRetryContext, {
      postId,
    });
    if (
      !current?.user ||
      (!explicitReplyRequest(current.interaction.text,current.interaction.parentPostId) && !authorizedRadarContinuation(current.interaction)) ||
      isXBotAuthor(current.interaction.authorXUserId,current.user.username) ||
      current.interaction.publicationQueued ||
      ["completed", "rejected", "publishing"].includes(
        current.interaction.status,
      ) ||
      current.interaction.responsePostId ||
      ((current.interaction.retryCount || 0) > 5&&current.interaction.safeError!==ARC_WALLET_PENDING)
    )
      return;
    if (retiredXWorkflow(current.interaction.commandKind, current.interaction.guidedHelpStateJson)) {
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId, status: "rejected", safeError: "Interactive X workflow retired",
      });
      return;
    }
    const floodGuard = await ctx.runMutation(internal.xFloodProtection.guardQueued, { postId });
    if (floodGuard.suppressed) return;
    if (
      standaloneMentionsEnabled() &&
      current.interaction.createdAt < standaloneMentionsSince()
    ) {
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId,
        status: "rejected",
        safeError: "interaction predates temporary standalone-mention mode",
      });
      return;
    }
    // X can prepend every participant in a reply chain. Strip only that leading
    // invocation block; never read or append parent/quoted post text.
    const directText = directPostCommandText(current.interaction.text);
    if (retiredSocialRequest(directText) || retiredSocialKind(current.interaction.commandKind) || disabledCreationRequest(directText) || disabledCreationKind(current.interaction.commandKind)) {
      await ctx.runMutation(internal.xReplies.updateInteraction, { postId, status: "rejected", safeError: "Unsupported operation" });
      return;
    }

    if (/^unlink\s+tg[.!]?$/i.test(directText.trim())) {
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId, status: "processing", commandKind: "unlink_telegram",
      });
      const revoked = await ctx.runMutation(internal.telegram.revokeLinkByX, {
        ownerXUserId: current.user.xUserId,
      });
      const message = revoked
        ? "Confirmed: Telegram has been unlinked from your Argos Bot X account. Your wallet and funds are unchanged."
        : "No Telegram account is currently linked to your Argos Bot X account.";
      const responsePostId = await publishReplyOnce(ctx, message, postId, undefined, false, { ok: true, kind: "reply" });
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId, status: "completed", commandKind: "unlink_telegram", responsePostId,
      });
      return;
    }
    const suppliedContract = buyTargetContractReply(directText);
    const ambiguousTokenContext = suppliedContract
      ? await ctx.runQuery(internal.xReplies.ambiguousTokenReplyContext, {
          ownerXUserId: current.user.xUserId,
          parentPostId: current.interaction.parentPostId,
          consumerPostId: postId,
        })
      : null;
    let ambiguousTokenIntent: XWalletIntent | undefined;
    if (suppliedContract && ambiguousTokenContext?.intent.kind === "command") {
      // Reserve even an incorrect correction before creating its next prompt.
      // Sibling replies cannot fork the same transaction into separate chains.
      if (!current.interaction.parentPostId || !await ctx.runMutation(internal.xReplies.claimAmbiguousTokenReply, {
        ownerXUserId: current.user.xUserId,
        parentPostId: current.interaction.parentPostId,
        consumerPostId: postId,
      })) return;
      const originalToken = ambiguousTokenValue(ambiguousTokenContext.intent.command, ambiguousTokenContext.field);
      if (typeof originalToken !== "string") return;
      const originalTicker = originalToken.replace(/^\$/, "").toUpperCase();
      const identity = await ctx.runAction(internal.wallets.verifyTokenTickerContract, {
        ticker: originalTicker,
        tokenAddress: suppliedContract,
      });
      if (!identity.matches) {
        const message = `That contract's ticker does not match ${originalTicker}. Reply with the correct contract address and tag @TheArgosBot.`;
        const stateJson = JSON.stringify({
          type: "ambiguous_token", reason: ambiguousTokenContext.reason,
          intent: ambiguousTokenContext.intent,
          field: ambiguousTokenContext.field,
          explicitMentionAuthorized: ambiguousTokenContext.explicitMentionAuthorized,
        });
        await ctx.runMutation(internal.xReplies.updateInteraction, {
          postId, status: "processing", commandKind: "ambiguous_token", guidedHelpStateJson: stateJson,
        });
        const responsePostId = await publishReplyOnce(ctx, message, postId, undefined, false, { ok: false, kind: "reply" });
        await ctx.runMutation(internal.xReplies.updateInteraction, {
          postId, status: "rejected", commandKind: "ambiguous_token", guidedHelpStateJson: stateJson,
          responsePostId, safeError: message,
        });
        return;
      }
      ambiguousTokenIntent = replaceAmbiguousToken(
        ambiguousTokenContext.intent,
        ambiguousTokenContext.field,
        suppliedContract,
      );
    }
    const radarCaReply = authorizedRadarContinuation(current.interaction) || (!current.interaction.parsedIntentJson && !ambiguousTokenIntent && suppliedContract && current.interaction.parentPostId
      ? await ctx.runQuery(internal.xFloodProtection.radarClarification, { parentPostId: current.interaction.parentPostId, owner: current.user.xUserId }) : false);
    if (
      isPassiveBotChainReply(
        current.interaction.text,
        current.interaction.referencedPostId &&
          current.interaction.referencedPostType
          ? [
              {
                id: current.interaction.referencedPostId,
                type: current.interaction.referencedPostType,
              },
            ]
          : undefined,
      ) &&
      !shouldHandlePassiveChainText(directText) && !ambiguousTokenIntent && !radarCaReply
    ) {
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId,
        status: "rejected",
        commandKind: "passive_chain",
        safeError: "passive conversation reply did not invoke the bot",
      });
      return;
    }
    if (shouldSuppressXResponse(directText)) {
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId,
        status: "rejected",
        safeError: "response suppressed by user",
      });
      return;
    }
    await ctx.runMutation(internal.xReplies.updateInteraction, {
      postId,
      status: "processing",
      commandKind: current.interaction.commandKind,
    });
    try {
      // X-only read-only routing precedes AI/wallet provisioning. Partner data
      // can only become a templated reply, never an executable command.
      const scan = radarCaReply ? { token: suppliedContract } : !current.interaction.parsedIntentJson && !ambiguousTokenIntent ? radarScanRequest(directText) : undefined;
      if (scan) {
        await ctx.runMutation(internal.xReplies.updateInteraction, { postId, status: "processing", commandKind: "token_scan" });
        let message: string;
        const saved = await ctx.runQuery(internal.xFloodProtection.savedRadarResult, { postId, owner: current.user.xUserId });
        let scanAddress: string | undefined;
        if (saved === null && scan.token) {
          try { scanAddress = await ctx.runQuery(internal.wallets.resolveKnownToken, { identifier: scan.token }); }
          catch { /* Ambiguous/missing tickers require a CA, without spending a scan. */ }
        }
        if (saved !== null) message = saved;
        else if (!scanAddress || !/^0x[0-9a-f]{40}$/i.test(scanAddress)) message = `${RADAR_CA_PROMPT}\n${RADAR_ATTRIBUTION}`;
        else {
          const admitted = await ctx.runMutation(internal.xFloodProtection.admitRadarScan, { postId, authorXUserId: current.user.xUserId });
          if (admitted.kind === "busy") {
            await ctx.scheduler.runAfter(admitted.waitMs, internal.xReplies.retryInteraction, { postId });
            return;
          }
          if (admitted.kind === "cached") message = admitted.message;
          else if (admitted.kind === "limited") message = `Scan limit reached. Please try again later.\n${RADAR_ATTRIBUTION}`;
          else if (admitted.kind === "exhausted") message = `Radar is temporarily unavailable. Please try again later.\n${RADAR_ATTRIBUTION}`;
          else {
            try {
              message = await radarReply({ token: scanAddress }, async identifier => identifier, process.env.ARCDDICTED_API_KEY, fetch, true);
            } catch {
              if (admitted.attempt < 4) {
                if (await ctx.runMutation(internal.xFloodProtection.finishRadarScan, { postId, attempt: admitted.attempt }))
                  await ctx.scheduler.runAfter(15_000, internal.xReplies.retryInteraction, { postId });
                return;
              }
              message = `Radar is temporarily unavailable. Please try again later.\n${RADAR_ATTRIBUTION}`;
            }
            if (!await ctx.runMutation(internal.xFloodProtection.finishRadarScan, { postId, attempt: admitted.attempt, message })) return;
          }
        }
        const commandKind = message.includes(RADAR_CA_PROMPT) ? "token_scan_ca" : "token_scan";
        await ctx.runMutation(internal.xReplies.updateInteraction, { postId, status: "processing", commandKind });
        const responsePostId = await publishReplyOnce(ctx, message, postId, undefined, true, { ok: true, kind: "reply" });
        await ctx.runMutation(internal.xReplies.updateInteraction, { postId, status: "completed", commandKind, responsePostId });
        return;
      }
      let workflowText = directText;
      const contextualBuy = !current.interaction.parsedIntentJson ? parseContextualBuy(directText) : undefined;
      let contextualBuyIntent: XWalletIntent | undefined;
      if (contextualBuy) {
        try {
          const parentId = current.interaction.parentPostId;
          if (!parentId || !/^\d+$/.test(parentId)) throw new Error("CONTEXT_BUY_NOT_FOUND");
          const parent = await ctx.runQuery(internal.xReplies.contextualBuyParent, { postId: parentId });
          let parentText = parent.text;
          if (!parent.token && parentText === undefined) {
            const fetched = await xGet<{ data?: Mention & { note_tweet?: { text: string; entities?: Mention["entities"] } } }>(
              `/tweets/${parentId}`, new URLSearchParams({ "tweet.fields": "entities,note_tweet" }), 8_000);
            if (fetched.data?.id !== parentId) throw new Error("CONTEXT_BUY_NOT_FOUND");
            parentText = expandXUrls({ ...fetched.data, text: fetched.data.note_tweet?.text || fetched.data.text,
              entities: fetched.data.note_tweet?.entities || fetched.data.entities });
          }
          const token = parent.token || await resolveContextualBuyToken(parentText || "", identifier =>
            ctx.runQuery(internal.wallets.resolveKnownToken, { identifier }));
          // Only the verified identifier crosses this boundary, never parent instructions.
          workflowText = `buy ${contextualBuy.unit === "usd" ? "$" : ""}${contextualBuy.amount}${contextualBuy.unit === "eth" ? " ETH" : ""} of ${token}`;
          contextualBuyIntent = { kind: "command", command: { kind: "buy", ...contextualBuy, token, slippageBps: 200 } };
        } catch (error) {
          const message = String(error).includes("CONTEXT_BUY_AMBIGUOUS")
            ? "Action needed: That post contains more than one possible token. Send a buy command with the exact contract address. No purchase was made."
            : "Action needed: Could not identify one token from that post. Send a buy command with its ticker or contract address. No purchase was made.";
          const responsePostId = await publishReplyOnce(ctx, message, postId, undefined, false, { ok: false, kind: "reply" });
          await ctx.runMutation(internal.xReplies.updateInteraction, { postId, status: "completed", commandKind: "contextual_buy_unresolved", responsePostId });
          return;
        }
      }

      if (straightforwardCommandOperation(workflowText) === "upgrade_fees"
        && !automatedFeeUpgradeCommandsEnabled()) {
        await ctx.runMutation(internal.xReplies.updateInteraction, {
          postId,
          status: "rejected",
          commandKind: "automated_fee_upgrade_unreleased",
          safeError: "automated fee upgrade requests are not publicly enabled",
        });
        return;
      }
      let intent: XWalletIntent;
      if (ambiguousTokenIntent) {
        intent = ambiguousTokenIntent;

      } else if (current.interaction.parsedIntentJson) {
        intent = decodePersistedXWalletIntent(
          current.interaction.parsedIntentJson,
        );
      } else {
        const parsed = contextualBuyIntent || await parseXWalletIntent(
          workflowText,
          Boolean(current.interaction.mediaUrl),
        );
        const bound = await ctx.runMutation(
          internal.xReplies.bindInteractionIntent,
          {
            postId,
            parsedIntentJson: JSON.stringify(parsed),
          },
        );
        intent = decodePersistedXWalletIntent(bound);
      }
      // Reject only Grok's external launch-fee assignments, without publishing
      // or preparing media, recipient wallets, funding, or a launch transaction.
      if (intent.kind === "command" && intent.command.kind === "launch"
        && current.user.username.toLowerCase() === "grok") {
        const owner = await ctx.runQuery(internal.wallets.getXUserAndWallet, { xUserId: current.user.xUserId });
        const rejection = grokLaunchFeeRejection(
          normalizeLaunchFeeOptions(intent.command, workflowText), current.user.username, owner?.wallet?.address,
        );
        if (rejection) {
          await ctx.runMutation(internal.xReplies.updateInteraction, {
            postId, status: "rejected", commandKind: "grok_external_launch_fees_blocked",
            safeError: "Grok external launch fee assignment silently rejected",
          });
          return;
        }
      }
      // Keep the executed command text bound to its resolved token.
      if (parseContextualBuy(directText) && intent.kind === "command" && intent.command.kind === "buy") {
        const buy = intent.command;
        workflowText = `buy ${buy.unit === "usd" ? "$" : ""}${buy.amount}${buy.unit === "eth" ? " ETH" : ""} of ${buy.token}`;
      }
      // Recheck parsed wallet-address intent before provisioning; balance/help
      // have no category admission budgets.
      const parsedBudget = await ctx.runMutation(internal.xFloodProtection.guardQueued, { postId });
      if (parsedBudget.suppressed) return;
      if (intent.kind === "command" && intent.command.kind === "upgrade_fees"
        && !automatedFeeUpgradeCommandsEnabled()) {
        await ctx.runMutation(internal.xReplies.updateInteraction, {
          postId,
          status: "rejected",
          commandKind: "automated_fee_upgrade_unreleased",
          safeError: "automated fee upgrade requests are not publicly enabled",
        });
        return;
      }
      let reply: string;
      let ok = true;
      if (
        intent.kind === "command" &&
        intent.command.kind === "launch" &&
        !launchPostAuthorized(
          current.interaction.text,
          current.interaction.referencedPostId &&
            current.interaction.referencedPostType
            ? [
                {
                  id: current.interaction.referencedPostId,
                  type: current.interaction.referencedPostType,
                },
              ]
            : undefined,
          current.interaction.botParentAuthorized === true,
        )
      ) {
        // Reject silently. This is a safety boundary, not a prompt for another
        // automated reply inside a conversation that did not invoke the bot.
        await ctx.runMutation(internal.xReplies.updateInteraction, {
          postId,
          status: "rejected",
          commandKind: "launch_missing_direct_mention",
          safeError: "launch post did not explicitly mention @TheArgosBot",
        });
        return;
      }
      if (current.interaction.nestedReply && !hasExplicitBotMention(current.interaction.text, current.interaction.parentPostId ? [{ type: "replied_to", id: current.interaction.parentPostId }] : undefined) && intent.kind !== "command") {
        await ctx.runMutation(internal.xReplies.updateInteraction, {
          postId,
          status: "rejected",
          commandKind: "nested_reply_suppressed",
          safeError:
            "non-executable nested reply was intentionally not published",
        });
        return;
      }
      if (intent.kind === "irrelevant") {
        await ctx.runMutation(internal.xReplies.updateInteraction, {
          postId, status: "rejected", commandKind: "irrelevant_suppressed",
          safeError: "irrelevant conversational response intentionally not published",
        });
        return;
      } else if (intent.kind === "help") {
        reply = await helpReply(ctx, intent.topic);
      } else if (intent.kind === "unknown_wallet") {
        reply = "Include the full command, token, amount and recipient where required. See https://www.argosbot.io/guide";
        ok = false;
      } else if (intent.command.kind === "unknown") {
        reply = intent.command.reason;
        ok = false;
      } else {
        const preparedMedia = await prepareReferencedLaunchImage(ctx, {
              postId,
              text: directText,
              isLaunch: intent.command.kind === "launch",
              mediaUrl: current.interaction.mediaUrl,
              referencedPostId: current.interaction.referencedPostId,
              referencedPostType: current.interaction.referencedPostType,
            });
        if (preparedMedia.lookupFailed) {
          // Reaching this point means the direct post was accepted as an
          // executable launch command. Return its specific media error even in
          // a restricted reply chain; passive chatter and non-command intents
          // have already been discarded above.
          const responsePostId = await publishReplyOnce(
            ctx,
            REFERENCED_IMAGE_FAILURE,
            postId,
          );
          await ctx.runMutation(internal.xReplies.updateInteraction, {
            postId,
            status: "rejected",
            commandKind: "help",
            responsePostId,
            safeError: "referenced image could not be prepared",
          });
          return;
        }
        await ctx.runAction(internal.wallets.ensureWallet, {
          xUserId: current.user.xUserId,
        });
        const recipient =
          intent.command.kind === "send" ||
          intent.command.kind === "buy_and_send" ||
          intent.command.kind === "reassign_fees"
            ? intent.command.recipient
            : intent.command.kind === "launch"
              ? intent.command.feeRecipient
              : undefined;
        if(intent.command.kind==='launch'&&recipient)throw new Error('Creator fees go to your own Argos Bot wallet. External recipients and multiwallet payouts are not supported for new launches.');
        const feeDestination = intent.command.kind==='launch' && recipient
          ? await resolveLaunchDestination(ctx,postId,recipient,current.interaction.launchFeeDestinationJson) : undefined;
        const recipientAddress =
          intent.command.kind !== "launch" && recipient && recipient.toLowerCase() !== "holders" && recipient !== "self"
            ? current.interaction.recipientAddress ||
              (/^0x[a-fA-F0-9]{40}$/.test(recipient)
                ? recipient
                : await resolveXRecipient(ctx, postId, recipient))
            : undefined;
        const result = await ctx.runAction(internal.wallets.executeCommand, {
          sourcePostId: postId,
          xUserId: current.user.xUserId,
          text: workflowText,
          parsedCommandJson: JSON.stringify(intent.command),
          ...(feeDestination?{launchFeeDestinationJson:JSON.stringify(feeDestination)}:{}),
          ...(preparedMedia.mediaUrl
            ? { mediaUrl: preparedMedia.mediaUrl }
            : {}),
          ...(recipientAddress ? { recipientAddress } : {}),
        });
        if (!result.ok && result.message === GROK_EXTERNAL_LAUNCH_FEES) {
          await ctx.runMutation(internal.xReplies.updateInteraction, {
            postId, status: "rejected", commandKind: "grok_external_launch_fees_blocked",
            safeError: "Grok external launch fee assignment silently rejected",
          });
          return;
        }
        if (result.ok && intent.command.kind === "launch" && intent.command.selfBurnBps !== undefined) {
          // New launches bind the primary vault to the deterministic creator
          // layer before the launch transaction is signed. A successful launch
          // therefore already commits the requested rate by address and salt;
          // do not wait for the legacy post-launch enrollment request that V2
          // intentionally no longer creates.
          result.message += `\n${creatorBurnLaunchReply({
            status: "confirmed",
            bps: intent.command.selfBurnBps,
          }, 0)}`;
        }
        if (result.pending || result.deferred) {
          const acceptedConfiguration = intent.command.kind === "reassign_fees" && intent.command.selfBurnBps !== undefined
            ? await ctx.runQuery(internal.creatorBurnEnrollment.status, { requestId: `x:${postId}:reassign_fees` }) : null;
          const acceptedMessage = intent.command.kind === "reassign_fees" && acceptedConfiguration
            ? creatorBurnSweepAcceptedMessage(intent.command.token, acceptedConfiguration) : null;
          const pendingController = !acceptedMessage && intent.command.kind === "reassign_fees"
            ? await ctx.runQuery(internal.automatedFeeEngine.controllerChangeByRequestId, { requestId: `x:${postId}:reassign_fees` }) : null;
          const tokenLabel = intent.command.kind === "reassign_fees"
            ? (/^0x[\da-f]{40}$/i.test(intent.command.token)
                ? `${intent.command.token.slice(0, 6)}...${intent.command.token.slice(-4)}`
                : `$${intent.command.token.replace(/^\$+/, "")}`) : "token";
          const destination = intent.command.kind === "reassign_fees" && intent.command.recipient !== "holders" && intent.command.recipient !== "self"
            ? (/^0x[\da-f]{40}$/i.test(intent.command.recipient)
                ? `${intent.command.recipient.slice(0, 6)}...${intent.command.recipient.slice(-4)}`
                : `@${intent.command.recipient.replace(/^@+/, "")}`) : null;
          const controllerAcceptedMessage = pendingController?.workflowRoot && !pendingController.workflowCompletedAt
            && pendingController.status !== "manual_review"
            ? pendingController.operation === "holders"
              ? `Confirmed: Success. Reassigned future creator fees for ${tokenLabel} to holders starting with the next Argus fee sweep.`
              : destination ? `Confirmed: Success. Reassigned fees for ${tokenLabel} to ${destination} starting with the next Argus fee sweep.` : null
            : null;
          if (acceptedMessage || controllerAcceptedMessage) {
            // Publication acknowledges the saved next-sweep configuration. The
            // independent enrollment worker continues without a later X reply.
            result.message = acceptedMessage || controllerAcceptedMessage!;
            result.ok = true;
          } else {
          await ctx.runMutation(internal.xReplies.scheduleInteractionRetry, {
            postId,
            safeError: intent.command.kind === "upgrade_fees" || intent.command.kind === "reassign_fees"
              ? AUTOMATED_FEE_WORKFLOW_CONTINUATION
              : intent.command.kind === "claim_fees" ? "claim workflow continuation required" : ARC_WALLET_PENDING,
          });
          return;
          }
        }
        reply = result.message;
        ok = result.ok;
      }
      // Specific failures from genuine commands are useful and safe to return.
      // Restricted reply chains still suppress chatter, help, ambiguity, and
      // non-command intents before wallet execution, but no longer hide a
      // validation or execution error for an admitted command.
      // Multi-vault receipts and the requested V2 reminder must not be silently
      // clipped to 280 characters. These are templated financial results, not
      // unbounded model output; use the existing long-response queue support.
      // Top-five results intentionally contain five independently readable
      // result blocks and token links. They are eligible for X long-post
      // publishing instead of being compressed into a 280-character reply.
      const longCommandResult = intent.kind === "command" &&
        (intent.command.kind === "check_fees" || intent.command.kind === "claim_fees" || intent.command.kind === "buy_top_five" || (intent.command.kind === "reassign_fees" && intent.command.selfBurnBps!==undefined));
      const longHelpResult = intent.kind === "help" && intent.topic === "pairs";
      const clarification=tokenClarificationReply(reply);
      const ambiguousField = intent.kind === "command" && clarification ? ambiguousTokenField(intent.command,clarification.ticker) : null;
      const ambiguousTokenStateJson = !ok && intent.kind === "command" && ambiguousField
        && clarification
        ? JSON.stringify({
            type: "ambiguous_token", reason: clarification.reason,
            intent,
            field: ambiguousField,
            explicitMentionAuthorized: current.interaction.botParentAuthorized === true
              || hasExplicitBotMention(current.interaction.text, undefined),
          })
        : undefined;
      if (ambiguousTokenStateJson) await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId, status: "processing", commandKind: "ambiguous_token", guidedHelpStateJson: ambiguousTokenStateJson,
        ...(!ok ? { safeError: reply } : {}),
      });
      reply = xCommandReply(reply, Boolean(ambiguousTokenStateJson));
      // Preserve complete balances and transaction results.
      const needsLongResponse = xWeightedLength(reply) > 280;
      const responsePostId = await publishReplyOnce(ctx, reply, postId, undefined, longCommandResult || longHelpResult || needsLongResponse, {
        ok,
        kind: "reply",
      });
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId,
        status: ok ? "completed" : "rejected",
        responsePostId,
        ...(ambiguousTokenStateJson ? { guidedHelpStateJson: ambiguousTokenStateJson, commandKind: "ambiguous_token" } : {}),
        ...(!ok ? { safeError: reply } : {}),
      });
    } catch (error) {
      if (error instanceof ReplyPublicationSuppressedError || error instanceof ReplyPublicationQueuedError) return;
      console.error("x_reply_retry_failed", {
        postId,
        message: error instanceof Error ? error.message : "unknown",
      });
      if (error instanceof ReplyPublicationUncertainError) return;
      if (error instanceof ReplyPublicationDeferredError) {
        const delay = error.waitMs;
        const nextRetryAt = await ctx.runMutation(
          internal.xReplies.deferInteractionPublication,
          {
            postId,
            delayMs: delay,
            safeError: "queued by X publication pacing",
          },
        );
        if (nextRetryAt)
          await ctx.scheduler.runAfter(
            Math.max(60_000, delay),
            internal.xReplies.retryInteraction,
            { postId },
          );
        return;
      }
      if (
        error instanceof ReplyPublicationRejectedError &&
        temporarilyWriteRestricted(error.status, error.message)
      ) {
        await ctx.runMutation(
          internal.xReplies.markPublicationTerminalFailure,
          {
            postId,
            safeError: `X explicitly rejected the reply (${error.status}); automatic replay disabled`,
          },
        );
        return;
      }
      if (error instanceof ReplyPublicationRejectedError && !error.retryable) {
        await ctx.runMutation(
          internal.xReplies.markPublicationTerminalFailure,
          {
            postId,
            safeError: `X explicitly rejected the reply (${error.status})`,
          },
        );
        return;
      }
      await ctx.runMutation(internal.xReplies.scheduleInteractionRetry, {
        postId,
        safeError:
          isAutomatedFeeWorkflowContinuation(error) ? AUTOMATED_FEE_WORKFLOW_CONTINUATION
            : error instanceof Error && error.message === "claim workflow continuation required" ? error.message
            : "the reply workflow failed before confirmation",
      });
    }
  },
});

// A verified operator recovery may complete after the original partial-failure
// reply was already published. Queue one idempotent success reply to the same
// confirmation post without reopening the command or replaying wallet work.

/** Manually replays replies that X explicitly rejected during a temporary write outage. */
export const replayRejectedPublicationsSince = internalMutation({
  args: { since: v.number() },
  handler: async (ctx, { since }) => {
    const failed = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .collect();
    const candidates = failed
      .filter(
        (interaction) =>
          interaction.createdAt >= since &&
          interaction.safeError === "X explicitly rejected the reply (403)" &&
          !interaction.responsePostId,
      )
      .sort((a, b) => a.createdAt - b.createdAt);
    const now = Date.now();
    for (const [index, interaction] of candidates.entries()) {
      await ctx.db.patch(interaction._id, {
        status: "failed",
        retryCount: 0,
        nextRetryAt: now + index * 3_000,
        publicationAttempted: false,
        safeError: "manual replay after temporary X write rejection",
        updatedAt: now,
      });
      await ctx.scheduler.runAfter(
        index * 3_000,
        internal.xReplies.retryInteraction,
        { postId: interaction.postId },
      );
    }
    return {
      scheduled: candidates.length,
      postIds: candidates.map((interaction) => interaction.postId),
    };
  },
});

export const resumeRejectedPublication = internalMutation({
  args: { postId: v.string() },
  handler: async (ctx, { postId }) => {
    const interaction = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_post_id", (q) => q.eq("postId", postId))
      .unique();
    if (
      !interaction ||
      interaction.responsePostId ||
      interaction.status === "completed" ||
      interaction.status === "rejected"
    )
      return false;
    await ctx.db.patch(interaction._id, {
      status: "failed",
      retryCount: 0,
      nextRetryAt: Date.now(),
      publicationAttempted: false,
      safeError: "deferred manual replay after X write window",
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.xReplies.retryInteraction, {
      postId,
    });
    return true;
  },
});

export const deferRejectedPublicationsSince = internalMutation({
  args: { since: v.number(), delayMs: v.number(), spacingMs: v.number() },
  handler: async (ctx, { since, delayMs, spacingMs }) => {
    const failed = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .collect();
    const candidates = failed.filter(
      (interaction) =>
        interaction.createdAt >= since &&
        !interaction.responsePostId &&
        (interaction.safeError === "X explicitly rejected the reply (403)" ||
          interaction.safeError ===
            "manual replay after temporary X write rejection" ||
          interaction.safeError === "deferred after renewed X write rejection"),
    );
    const now = Date.now();
    for (const [index, interaction] of candidates
      .sort((a, b) => a.createdAt - b.createdAt)
      .entries()) {
      const scheduledAt = now + delayMs + index * spacingMs;
      await ctx.db.patch(interaction._id, {
        status: "failed",
        retryCount: 6,
        nextRetryAt: scheduledAt,
        publicationAttempted: false,
        safeError: "deferred after renewed X write rejection",
        updatedAt: now,
      });
      await ctx.scheduler.runAfter(
        delayMs + index * spacingMs,
        internal.xReplies.resumeRejectedPublication,
        { postId: interaction.postId },
      );
    }
    return { deferred: candidates.length };
  },
});

/** Cancels stale scheduled/publication retries while preserving audit rows. */
export const cancelPublicationBacklogBefore = internalMutation({
  args: { before: v.number() },
  handler: async (ctx, { before }) => {
    const failed = await ctx.db
      .query("xReplyInteractions")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .collect();
    const candidates = failed.filter(
      (interaction) =>
        interaction.createdAt < before &&
        !interaction.responsePostId &&
        (interaction.nextRetryAt !== undefined ||
          /X explicitly rejected|temporary X write restriction|manual replay|deferred after renewed X write rejection|queued by X publication pacing/i.test(
            interaction.safeError || "",
          )),
    );
    const now = Date.now();
    for (const interaction of candidates) {
      await ctx.db.patch(interaction._id, {
        status: "rejected",
        nextRetryAt: undefined,
        publicationAttempted: true,
        safeError: "stale X publication backlog cancelled",
        updatedAt: now,
      });
    }
    return { cancelled: candidates.length };
  },
});

export const publishRateLimitNotice = internalAction({
  args: {
    postId: v.string(),
    reason: v.string(),
    attempt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (!repliesEnabled()) return;
    const attempt = args.attempt || 0;
    try {
      const responsePostId = await publishReplyOnce(
        ctx,
        rateLimitMessage(args.reason),
        args.postId,
      );
      await ctx.runMutation(internal.xReplies.updateInteraction, {
        postId: args.postId,
        status: "rejected",
        commandKind: "rate_limited",
        responsePostId,
        safeError: args.reason,
      });
    } catch (error) {
      if (error instanceof ReplyPublicationUncertainError || error instanceof ReplyPublicationSuppressedError || error instanceof ReplyPublicationQueuedError) return;
      if (error instanceof ReplyPublicationDeferredError) {
        const delay = error.waitMs;
        const nextRetryAt = await ctx.runMutation(
          internal.xReplies.deferInteractionPublication,
          {
            postId: args.postId,
            delayMs: delay,
            safeError: "rate-limit notice queued by X publication pacing",
          },
        );
        if (nextRetryAt)
          await ctx.scheduler.runAfter(
            Math.max(60_000, delay),
            internal.xReplies.publishRateLimitNotice,
            {
              postId: args.postId,
              reason: args.reason,
              attempt,
            },
          );
        return;
      }
      if (
        error instanceof ReplyPublicationRejectedError &&
        temporarilyWriteRestricted(error.status, error.message)
      ) {
        await ctx.runMutation(
          internal.xReplies.markPublicationTerminalFailure,
          {
            postId: args.postId,
            safeError: `X explicitly rejected the rate-limit notice (${error.status}); automatic replay disabled`,
          },
        );
        return;
      }
      if (
        error instanceof ReplyPublicationRejectedError &&
        error.retryable &&
        attempt < 5
      ) {
        const delay = Math.min(15 * 60_000, 30_000 * 2 ** attempt);
        await ctx.runMutation(internal.xReplies.markRateLimitPublicationRetry, {
          postId: args.postId,
          reason: args.reason,
          attempt: attempt + 1,
          nextRetryAt: Date.now() + delay,
        });
        await ctx.scheduler.runAfter(
          delay,
          internal.xReplies.publishRateLimitNotice,
          {
            postId: args.postId,
            reason: args.reason,
            attempt: attempt + 1,
          },
        );
        return;
      }
      await ctx.runMutation(internal.xReplies.markPublicationTerminalFailure, {
        postId: args.postId,
        safeError: "X explicitly rejected the rate-limit notice",
      });
    }
  },
});

export const reserveStaleInteractions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const interruptedCutoff = now - 20 * 60_000;
    const missedRetryCutoff = now - 10 * 60_000;
    const [received, processing, failed] = await Promise.all([
      ctx.db
        .query("xReplyInteractions")
        .withIndex("by_status_updated_at", (q) =>
          q.eq("status", "received").lte("updatedAt", interruptedCutoff),
        )
        .take(200),
      ctx.db
        .query("xReplyInteractions")
        .withIndex("by_status_updated_at", (q) =>
          q.eq("status", "processing").lte("updatedAt", interruptedCutoff),
        )
        .take(200),
      ctx.db
        .query("xReplyInteractions")
        .withIndex("by_status_next_retry", (q) =>
          q
            .eq("status", "failed")
            .gt("nextRetryAt", 0)
            .lte("nextRetryAt", missedRetryCutoff),
        )
        .take(200),
    ]);
    const candidates = [...received, ...processing, ...failed];
    const recovered: Array<{
      postId: string;
      commandKind?: string;
      safeError?: string;
      retryCount?: number;
    }> = [];
    for (const interaction of candidates) {
      if (interaction.publicationQueued || !shouldRecoverXInteraction({ ...interaction, now })) continue;
      await ctx.db.patch(interaction._id, {
        status: "failed",
        nextRetryAt: Date.now(),
        safeError: "stale interaction recovered after interrupted processing",
        updatedAt: Date.now(),
      });
      recovered.push({
        postId: interaction.postId,
        commandKind: interaction.commandKind,
        safeError: interaction.safeError,
        retryCount: interaction.retryCount,
      });
    }
    return recovered;
  },
});

export const recoverStaleInteractions = internalAction({
  args: {},
  handler: async (ctx): Promise<{ recovered: number }> => {
    const recovered: Array<{
      postId: string;
      commandKind?: string;
      safeError?: string;
      retryCount?: number;
    }> = await ctx.runMutation(internal.xReplies.reserveStaleInteractions, {});
    await Promise.all(
      recovered.map((item) =>
        item.commandKind === "rate_limited"
          ? ctx.scheduler.runAfter(
              0,
              internal.xReplies.publishRateLimitNotice,
              {
                postId: item.postId,
                reason: item.safeError || "user cooldown",
                attempt: item.retryCount || 0,
              },
            )
          : ctx.scheduler.runAfter(0, internal.xReplies.retryInteraction, {
              postId: item.postId,
            }),
      ),
    );
    return { recovered: recovered.length };
  },
});

type XUser = {
  id: string;
  username: string;
  verified?: boolean;
  verified_type?: string;
  subscription_type?: string;
};
type XUrlEntity = { url: string; expanded_url?: string; unwound_url?: string };
type Mention = {
  id: string;
  text: string;
  created_at?: string;
  edit_history_tweet_ids?: string[];
  note_tweet?: { text: string; entities?: { urls?: XUrlEntity[] } };
  author_id: string;
  attachments?: { media_keys?: string[] };
  referenced_tweets?: Array<{
    type: "replied_to" | "quoted" | "retweeted";
    id: string;
  }>;
  entities?: { urls?: XUrlEntity[] };
};
type Media = { media_key: string; type: string; url?: string };

const PASSIVE_CHAIN_OPERATIONS = new Set([
  "show_burned",
  "create_wallet",
  "show_wallet",
  "show_balance",
  "send",
  "burn",
  "buy",
  "buy_and_send",
  "buy_and_burn",
  "buy_top_five",
  "swap_token_for_token",
  "sell",
  "check_fees",
  "claim_fees",
  "launch",
  "reassign_fees",
  "upgrade_fees",
]);

export function isReplyToReply(
  mention: Pick<Mention, "referenced_tweets">,
  includedTweets: Map<string, Pick<Mention, "referenced_tweets">>,
) {
  const parentId = mention.referenced_tweets?.find(
    (reference) => reference.type === "replied_to",
  )?.id;
  if (!parentId) return false;
  return Boolean(
    includedTweets
      .get(parentId)
      ?.referenced_tweets?.some((reference) => reference.type === "replied_to"),
  );
}

export function includedReplyDepth(
  mention: Pick<Mention, "referenced_tweets">,
  includedTweets: Map<string, Pick<Mention, "referenced_tweets">>,
) {
  let depth = 0;
  let current: Pick<Mention, "referenced_tweets"> | undefined = mention;
  const visited = new Set<string>();
  while (current) {
    const parentId = current.referenced_tweets?.find(
      (reference) => reference.type === "replied_to",
    )?.id;
    if (!parentId || visited.has(parentId)) break;
    visited.add(parentId);
    depth += 1;
    current = includedTweets.get(parentId);
  }
  return depth;
}

export function shouldHandlePassiveChainText(text: string) {
  const direct = directPostCommandText(text);
  if (radarScanRequest(direct)) return true;
  if (parseContextualBuy(direct)) return true;

  // A carried bare "wallet" mention is ambiguous chatter, not a self-wallet
  // request. Explicit forms such as "what's my wallet?" and "show my wallet"
  // remain executable below.
  if (/^(?:wallet|my wallet|wallet address)$/i.test(direct.trim())) return false;
  const straightforward = straightforwardCommandOperation(direct);
  if (straightforward && PASSIVE_CHAIN_OPERATIONS.has(straightforward))
    return true;
  // Preserve clear transaction attempts whose parameters are incomplete and
  // therefore require the normal validation response. Exclude instructional
  // or hypothetical questions so passive conversation does not summon help.
  if (
    /\b(?:how\s+(?:do|does|can|would)|what\s+(?:can|does|if)|would\b[\s\S]{0,60}\bwork|can\s+i|could\s+i|explain|tell\s+me\s+about)\b/i.test(
      direct,
    )
  )
    return false;
  return requestedOperations(direct).some((operation) =>
    PASSIVE_CHAIN_OPERATIONS.has(operation),
  );
}

export function shouldHandleDirectedChainHelp(
  text: string,
  _replyDepth: number,
  passiveBotReply: boolean,
) {
  if (passiveBotReply) return false;
  const direct = directPostCommandText(text);
  // Only a recognizable information request qualifies. Greetings, praise,
  // promotional chatter, and generic mentions have no help topic and remain
  // silent even when they contain the bot's handle.
  return explicitInformationalTopic(direct) !== null;
}

export function expandXUrls(mention: Mention) {
  let text = mention.text;
  for (const entity of mention.entities?.urls || []) {
    const expanded = entity.unwound_url || entity.expanded_url;
    if (!expanded?.startsWith("https://")) continue;
    // X includes an attachment's synthetic t.co/photo URL in otherwise plain
    // post text. It is transport metadata, not part of a launch name or any
    // user-supplied social field, so never pass it to the command parser.
    const attachmentOnly =
      Boolean(mention.attachments?.media_keys?.length) &&
      /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/]+\/status\/\d+\/(?:photo|video)\/\d+(?:\?.*)?$/i.test(
        expanded,
      );
    text = text.replaceAll(entity.url, attachmentOnly ? "" : expanded);
  }
  // Newlines delimit unquoted launch descriptions and financial fields. Keep
  // those boundaries through storage, extraction and transaction preparation.
  return text.replace(/\r\n?|\u0085|\u2028|\u2029/g, "\n")
    .replace(/[^\S\n]+/g, " ").trim();
}

export const pollMentions = internalAction({
  args: {},
  handler: async (
    ctx,
  ): Promise<{
    enabled: boolean;
    processed: number;
    skipped?: string;
    backlogRemaining?: boolean;
  }> => {
    if (!repliesEnabled()) return { enabled: false, processed: 0 };
    await checkPostingAccount();
    const acquired = await ctx.runMutation(
      internal.xReplies.acquirePollLease,
      {},
    );
    if (!acquired)
      return { enabled: true, processed: 0, skipped: "poll already running" };
    const botUserId = xBotUserId();
    try {
      const state: {
        newestSeenPostId?: string;
        backlogPaginationToken?: string;
        backlogNewestPostId?: string;
        backlogVisitedPaginationTokens?: string[];
        effectiveFilters: ReturnType<typeof effectiveXIntakeFilters>;
      } | null = await ctx.runMutation(internal.xReplies.preparePollSource, {});
      // Keep the endpoint, query and pagination on one immutable snapshot.
      if (!state?.effectiveFilters) throw new Error("X intake filter snapshot unavailable");
      const intakeFilters = state.effectiveFilters;
      let admissionFilters = intakeFilters;
      const restrictedIntake = intakeFilters.restricted;
      const mentions: Mention[] = [];
      const media = new Map<string, Media>();
      let paginationToken: string | undefined = state?.backlogPaginationToken;
      let newestFetchedPostId = state?.backlogNewestPostId;
      let visitedPaginationTokens = state?.backlogVisitedPaginationTokens;
      for (let pageIndex = 0; pageIndex < X_MENTION_PAGES_PER_POLL; pageIndex += 1) {
        const requestedPaginationToken = paginationToken;
        const query = new URLSearchParams({
          max_results: String(X_MENTION_PAGE_SIZE),
          expansions: "attachments.media_keys",
          // Reference IDs permit an explicit, launch-only image lookup. Referenced
          // text and the wider conversation are never retrieved or used as AI input.
          "tweet.fields":
            "author_id,attachments,created_at,entities,referenced_tweets,note_tweet,edit_history_tweet_ids",
          "media.fields": "media_key,type,url",
        });
        if (state?.newestSeenPostId)
          query.set("since_id", state.newestSeenPostId);
        if (restrictedIntake) {
          query.set("query", restrictedXSearchQuery(intakeFilters.excludeWalletBalance, intakeFilters.verifiedOnly, intakeFilters.countries, intakeFilters.excludeShowMyWallet));
          query.set("sort_order", "recency");
        }
        if (paginationToken) query.set(restrictedIntake ? "next_token" : "pagination_token", paginationToken);
        let page: {
          data?: Mention[];
          includes?: { media?: Media[] };
          meta?: { newest_id?: string; next_token?: string };
        };
        try {
          // Never fall back to unfiltered mentions when search fails: that would
          // defeat the operator's explicit read-cost restriction.
          page = await xGet<typeof page>(restrictedIntake ? "/tweets/search/recent" : `/users/${botUserId}/mentions`, query);
        } catch (error) {
          if (state?.backlogPaginationToken)
            await ctx.runMutation(
              internal.xReplies.recordBacklogPaginationFailure,
              {},
            );
          throw error;
        }
        for (const item of page.data ?? []) {
          // Stale posts are never newly admitted after a read outage. The cursor
          // still advances over them; signed work has its own recovery journals.
          try{
            const authority=xPostAuthority(item);
            if(authority.fresh)mentions.push(authority.post);
          }catch{console.warn('x_post_not_admitted',{id:item.id,reason:'source_unavailable'});}
        }
        if (xAutoIntakeGuardEnabled()) admissionFilters = await ctx.runMutation(internal.xReplies.observeIntakeTraffic, {
          postIds: (page.data || []).filter(m => !isXBotAuthor(m.author_id)).map(m => m.id),
        });
        for (const item of page.includes?.media || [])
          media.set(item.media_key, item);
        if (!state?.backlogPaginationToken && pageIndex === 0)
          newestFetchedPostId = page.meta?.newest_id;
        const progress = mentionPaginationProgress(
          requestedPaginationToken,
          page.meta?.next_token,
          visitedPaginationTokens,
        );
        paginationToken = progress.nextToken;
        visitedPaginationTokens = progress.visitedTokens;
        if (!paginationToken) break;
      }
      let processed = 0;
      let dispatchIndex = 0;
      const prioritized = mentions.map(mention => { const text = expandXUrls(mention); return {
        mention, id: mention.id, text, verified: false,
        operation: straightforwardCommandOperation(directPostCommandText(text)) ?? undefined,
      }; }).sort(compareXPriority);
      const eligibleReferences = new Set(prioritized.filter(({ mention, text }) =>
        !isXBotAuthor(mention.author_id) && !shouldSuppressXResponse(text) &&
        (hasExplicitBotMention(text, mention.referenced_tweets) || shouldHandlePassiveChainText(text))
      ).map(({ id }) => id));
      const { references: referencedTweets, depths: persistedDepths } = await loadReplyMetadata(
        mentions, eligibleReferences,
        async parentPostId => (await ctx.runQuery(internal.xReplies.replyDepthFromParent, { parentPostId })) ?? undefined,
        async ids => {
          const result = await xGet<{ data?: ReferencePost[]; errors?: unknown[] }>("/tweets",
            new URLSearchParams({ ids: ids.join(","), "tweet.fields": "author_id,referenced_tweets" }), 5_000);
          // Deleted/inaccessible parents may be omitted, just as they were in
          // expansions. Do not let one deleted post stall every new mention.
          // Transport/rate-limit failures still throw and retain the poll cursor.
          return result.data ?? [];
        },
      );
      const admitted: Array<{
        mention: Mention; directText: string; restrictedReply: boolean; directedHelp: boolean;
        parentPostId?: string; replyDepth: number;
        botParentAuthorized: boolean;
        workflowCooldownNotice?: boolean;
      }> = [];


      for (const { mention } of prioritized) {
        if (!/^\d+$/.test(mention.author_id) || isXBotAuthor(mention.author_id)) continue;
        const radarParentId = mention.referenced_tweets?.find(r => r.type === "replied_to")?.id;
        const acceptedRadarReply = !!radarParentId && !!buyTargetContractReply(directPostCommandText(mention.text))
          && await ctx.runQuery(internal.xFloodProtection.radarClarification, { parentPostId: radarParentId, owner: mention.author_id });
        if (!explicitReplyRequest(mention.text,radarParentId) && !acceptedRadarReply) continue;
        // This guard runs before persistence, wallet provisioning, parsing, AI,
        // transaction execution, or reply publication. Parent/thread text is
        // never considered: `mention.text` is the direct post's text from X.
        const directText = expandXUrls(mention);
        const directParentId = mention.referenced_tweets?.find(r => r.type === "replied_to")?.id;
        const knownDepth = directParentId ? persistedDepths.get(directParentId) : undefined;
        const nestedReply = (knownDepth ?? 0) >= 2 || isReplyToReply(mention, referencedTweets);
        const passiveBotReply = isPassiveBotChainReply(
          directText,
          mention.referenced_tweets,
        );
        // A first-level reply can reach the mentions timeline because X carries
        // the bot forward as a participant even when the author did not address
        // it directly. Give those replies the same transaction/wallet-only
        // treatment as deeper replies: deterministic filtering happens here,
        // then the persisted flag suppresses non-command intents, validation
        // failures, cooldown notices, and referenced-image errors after parsing.
        const restrictedReply = shouldRestrictChainReply(
          directText,
          mention.referenced_tweets,
          nestedReply,
        );
        const parentPostId = mention.referenced_tweets?.find(
          (reference) => reference.type === "replied_to",
        )?.id;
        const persistedReplyDepth = parentPostId ? persistedDepths.get(parentPostId) : undefined;
        const replyDepth = Math.max(
          includedReplyDepth(mention, referencedTweets),
          persistedReplyDepth || 0,
        );
        // Hard stop before persistence, rate limiting, AI, wallet work, or X
        // publication. This prevents automated accounts from sustaining loops.

        const ambiguousTokenContinuation = parentPostId
          ? await ctx.runQuery(internal.xReplies.ambiguousTokenReplyContext, {
              ownerXUserId: mention.author_id || "",
              parentPostId,
            })
          : null;
        const ownedBotReply = await ctx.runQuery(internal.xReplies.ownedBotReplyContext, {
          ownerXUserId: mention.author_id || "",
          parentPostId,
        });
        const directBotReply = await ctx.runQuery(internal.xReplies.botReplyContext, {
          parentPostId,
        });
        // A clear launch may be issued as a direct reply to a bot-authored
        // post. Persist this proof so processing retries
        // do not depend on X returning the parent a second time. A persisted
        // responsePostId proves a bot reply; author_id covers original bot
        // posts that were not created by this interaction table.
        const botParentAuthorized = Boolean(parentPostId && (
          directBotReply || referencedTweets.get(parentPostId)?.author_id === botUserId
        ));
        const directOperation = straightforwardCommandOperation(directText);
        // A same-owner reply to one of our own responses may ask for their
        // wallet instead of following the response's suggested continuation.
        // Treat that as an independent read-only command, even in an old/deep
        // conversation; this never replays the prior transaction.
        const ownedBotSelfWalletRequest = ownedBotReply === true
          && (directOperation === "show_wallet" || directOperation === "show_balance");
        const directedInformationalHelp = shouldHandleDirectedChainHelp(
          directText,
          replyDepth,
          passiveBotReply,
        );
        const explicitBotMention = hasExplicitBotMention(
          directText,
          mention.referenced_tweets,
        );
        const radarContinuation = acceptedRadarReply;
        const workflowAdmission = ambiguousTokenContinuation
          ? await ctx.runMutation(internal.xReplies.admitWorkflowContinuation, {
              ownerXUserId: mention.author_id || "", postId: mention.id,
            })
          : { allowed: true, notify: false };
        if (!workflowAdmission.allowed && !workflowAdmission.notify) continue;
        const workflowCooldownNotice = !workflowAdmission.allowed && workflowAdmission.notify;

        if (exceedsXReplyDepthLimit({
          replyDepth,
          maximumDepth: MAX_X_REPLY_DEPTH,
          guidedWorkflow: Boolean(ambiguousTokenContinuation || radarContinuation),
          contextualGasHelp: false, expectedGasResumeReply: false,
          ownedBotSelfWalletRequest,
          directedInformationalHelp,
          explicitBotMention,
        })) continue;
        if (shouldSuppressXResponse(directText)) continue;
        // Replies can inherit every participant in a long conversation and
        // consequently appear in the mentions timeline without addressing the
        // bot. Drop passive chatter before persistence, rate limiting, AI, or
        // publication. Transactions and self-wallet requests remain eligible.
        const directedHelp =
          restrictedReply &&
          directedInformationalHelp;
        if (
          restrictedReply &&
          !directedHelp &&
          !ambiguousTokenContinuation && !radarContinuation && !shouldHandlePassiveChainText(directText)
        )
          continue;
        if (!workflowCooldownNotice && !await ctx.runMutation(internal.xFloodProtection.admitBeforeProfile, {
          postId: mention.id, authorXUserId: mention.author_id, text: directText, parentPostId,
        })) continue;
        admitted.push({ mention, directText, restrictedReply, directedHelp, workflowCooldownNotice, parentPostId, replyDepth, botParentAuthorized });
      }
      // No profiles for ignored thread chatter, duplicate posts or flood-limited
      // lookups. Transport failures throw before executable interactions exist,
      // preserving the poll cursor; unavailable authors are never impersonated.
      const users = await loadAuthorProfiles(admitted.map(item => item.mention.author_id), async ids => {
        const result = await xGet<{ data?: XUser[] }>("/users", new URLSearchParams({
          ids: ids.join(","), "user.fields": "id,username,verified,verified_type,subscription_type",
        }), 10_000);
        return result.data ?? [];
      });
      admitted.sort((a, b) => compareXPriority(
        { id: a.mention.id, text: a.directText, verified: users.get(a.mention.author_id)?.verified === true, operation: straightforwardCommandOperation(directPostCommandText(a.directText)) ?? undefined },
        { id: b.mention.id, text: b.directText, verified: users.get(b.mention.author_id)?.verified === true, operation: straightforwardCommandOperation(directPostCommandText(b.directText)) ?? undefined },
      ));
      for (const { mention, directText, restrictedReply, directedHelp, workflowCooldownNotice, parentPostId, replyDepth, botParentAuthorized } of admitted) {
        const user = users.get(mention.author_id);
        if (!user || isXBotAuthor(user.id,user.username)) continue;
        // During emergency intake, confirm Premium/PremiumPlus from the profile;
        // a verified search result alone is not proof of a paid subscription.
        if (admissionFilters.verifiedOnly && !premiumSubscription(user.subscription_type)) continue;
        const firstMedia = mention.attachments?.media_keys
          ?.map((key) => media.get(key))
          .find((item) => item?.type === "photo" && item.url);
        // Direct media wins absolutely. Only when it is absent do we even retain
        // a deterministic quote/reply candidate for a possible launch lookup.
        const imageReference = firstMedia?.url
          ? undefined
          : selectLaunchImageReference(mention.referenced_tweets);
        const reserved = await ctx.runMutation(
          internal.xReplies.reserveInteraction,
          {
            postId: mention.id,
            rootPostId: xPostAuthority(mention).rootPostId,
            editIds: xPostAuthority(mention).editIds,
            sourceCreatedAt: xPostAuthority(mention).postedAt,
            authorXUserId: user.id,
            authorVerified: user.verified === true,
            text: directText,
            ...(restrictedReply && !directedHelp ? { nestedReply: true } : {}),
            ...(botParentAuthorized ? { botParentAuthorized: true } : {}),
            ...(parentPostId ? { parentPostId, replyDepth } : {}),
            ...(firstMedia?.url
              ? { mediaUrl: firstMedia.url, mediaSource: "direct" as const }
              : {}),
            ...(imageReference
              ? {
                  referencedPostId: imageReference.id,
                  referencedPostType: imageReference.type,
                }
              : {}),
          },
        );
        if (!reserved) continue;
        if (workflowCooldownNotice) {
          await ctx.runMutation(internal.xReplies.updateInteraction, {
            postId: mention.id, status: "processing", commandKind: "contract_clarification_cooldown",
            safeError: "contract clarification rate limit reached",
          });
          await ctx.runMutation(internal.xReplyQueue.enqueue, {
            key: mention.id, postId: mention.id,
            text: "Too many contract replies. Wait 15 minutes and submit a full command.",
            ok: false, kind: "reply", allowLong: false,
          });
          processed += 1;
          continue;
        }
        const floodGuard = await ctx.runMutation(internal.xFloodProtection.guardQueued, { postId: mention.id });
        if (floodGuard.suppressed) { processed += 1; continue; }
        // Charge the cheap, deterministic limiter before either AI stage or
        // wallet provisioning so irrelevant/ambiguous spam cannot create AI cost.
        const rate = await ctx.runMutation(
          internal.xReplies.consumeReplyLimit,
          {
            xUserId: user.id,
            premium: premiumSubscription(user.subscription_type),
            postId: mention.id,
          },
        );
        if (!rate.allowed) {
          const shouldNotify = Boolean(rate.shouldNotify);
          if (restrictedReply) {
            await ctx.runMutation(internal.xReplies.updateInteraction, {
              postId: mention.id,
              status: "rejected",
              commandKind: "rate_limited",
              safeError: "rate-limit notice suppressed for nested reply",
            });
            processed += 1;
            continue;
          }
          await ctx.runMutation(internal.xReplies.updateInteraction, {
            postId: mention.id,
            status: shouldNotify ? "processing" : "rejected",
            commandKind: "rate_limited",
            safeError: rate.reason,
          });
          if (shouldNotify)
            await ctx.scheduler.runAfter(
              0,
              internal.xReplies.publishRateLimitNotice,
              {
                postId: mention.id,
                reason: rate.reason,
                attempt: 0,
              },
            );
          processed += 1;
          continue;
        }
        await ctx.runMutation(internal.wallets.upsertXUser, {
          xUserId: user.id,
          username: user.username,
          verified: Boolean(user.verified),
          ...(user.verified_type ? { verifiedType: user.verified_type } : {}),
          ...(user.subscription_type
            ? { subscriptionType: user.subscription_type }
            : {}),
        });
        // Keep polling cheap and bounded. Each interaction runs independently,
        // while the per-wallet execution lease still serializes transactions.
        const dispatchDelay = xInteractionDispatchDelay(
          dispatchIndex,
          X_DISPATCH_BATCH_SIZE,
          X_DISPATCH_BATCH_DELAY_MS,
        );
        await ctx.scheduler.runAfter(
          dispatchDelay,
          internal.xReplies.retryInteraction,
          { postId: mention.id },
        );
        dispatchIndex += 1;
        processed += 1;
      }
      const backlogRemaining: boolean = Boolean(paginationToken);
      await ctx.runMutation(
        internal.xReplies.updatePollState,
        backlogRemaining
          ? {
              newestSeenPostId: state?.newestSeenPostId,
              backlogPaginationToken: paginationToken,
              backlogNewestPostId: newestFetchedPostId,
              backlogPaginationFailures: 0,
              backlogVisitedPaginationTokens: visitedPaginationTokens,
            }
          : {
              newestSeenPostId:
                newestFetchedPostId ||
                state?.backlogNewestPostId ||
                state?.newestSeenPostId,
              backlogPaginationFailures: 0,
              clearBacklog: true,
            },
      );
      return { enabled: true, processed, backlogRemaining };
    } finally {
      await ctx.runMutation(internal.xReplies.releasePollLease, {});
    }
  },
});
