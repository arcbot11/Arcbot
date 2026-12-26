import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import { xReplyQueueTables } from "./lib/xReplyQueueSchema";
import { bridgeApiTables } from "./lib/bridgeApiSchema";
import { agentBridgeTables } from "./lib/agentBridgeSchema";

const intakeFilterGuardState = v.object({
  recentPosts: v.array(v.object({ id: v.string(), at: v.number() })),
  ownedUntil: v.optional(v.number()),
  activatedAt: v.optional(v.number()),
  lastReleasedAt: v.optional(v.number()),
  triggerCount: v.optional(v.number()),
});

export default defineSchema({
  telegramFeePrompts: defineTable({user:v.string(),chat:v.string(),name:v.string(),updateId:v.string(),expiresAt:v.number()}).index("by_user_chat",["user","chat"]),
  ...bridgeApiTables,
  ...agentBridgeTables,
  rpcCapacity: defineTable({key:v.string(),nextAt:v.number()}).index('by_key',['key']),
  // Execution stays gated in code; accepted terms and recovery are durable.
  launchRuns: defineTable({requestId:v.string(),owner:v.string(),address:v.string(),status:v.string(),json:v.string(),updatedAt:v.number(),recoveryUntil:v.optional(v.number()),recoveryLease:v.optional(v.string()),metadataDueAt:v.optional(v.number()),metadataLease:v.optional(v.string()),metadataUntil:v.optional(v.number())})
    .index('by_metadata_due',['metadataDueAt'])
    .index("by_owner_request",["owner","requestId"]).index("by_address_status",["address","status"]).index("by_status_updated",["status","updatedAt"]),
  verifiedBotLaunches: defineTable({address:v.string(),creator:v.string(),symbol:v.string(),json:v.string(),createdAt:v.number()})
    .index("by_address",["address"]).index("by_creator",["creator"]),
  launchDrafts: defineTable({
    requestId: v.string(), owner: v.string(), address: v.string(), inputJson: v.string(),
    fingerprint: v.string(), tokenSalt: v.string(), revision: v.number(),
    status: v.union(v.literal("draft"), v.literal("prepared"), v.literal("executing"), v.literal("completed"), v.literal("cancelled")),
    previewJson: v.optional(v.string()), prepareToken: v.optional(v.string()), preparingUntil: v.optional(v.number()),
    nextPreviewAt: v.optional(v.number()), createdAt: v.number(), updatedAt: v.number(), expiresAt: v.number(),
  }).index("by_owner_request", ["owner", "requestId"]).index("by_owner", ["owner"]).index("by_expiry", ["expiresAt"]),
  walletExportMigration: defineTable({key:v.string(),table:v.union(v.literal("cryptoWallets"),v.literal("telegramNativeWallets"),v.literal("otcRecords")),cursor:v.union(v.string(),v.null()),ready:v.boolean()}).index("by_key",["key"]),
  walletExportAttempts: defineTable({ticketHash:v.string(),expiresAt:v.number()}).index("by_ticket",["ticketHash"]).index("by_expiry",["expiresAt"]),
  walletExportConfirmations: defineTable({
    userId:v.string(), accountId:v.id("walletExportAccounts"), revision:v.number(), selectionAt:v.number(),
    code:v.string(), updateId:v.string(), createdAt:v.number(), expiresAt:v.number(), consumedAt:v.optional(v.number()),
    deliveryDueAt:v.optional(v.number()), deliveryAttempt:v.optional(v.string()), deliveryLeaseUntil:v.optional(v.number()), deliveredAt:v.optional(v.number()),
  }).index("by_user",["userId"]).index("by_expiry",["expiresAt"]).index("by_delivery",["deliveryDueAt"]),
  walletExportAccounts: defineTable({
    address: v.string(), provider: v.union(v.literal("x"),v.literal("telegram")), userId: v.string(),
    bindingId: v.string(), projectId: v.string(), cdpAccountName:v.string(), approved: v.boolean(), revision: v.number(),
    fenceGrant: v.optional(v.string()), fenceUntil: v.optional(v.number()), externalControlPossibleAt: v.optional(v.number()),
  }).index("by_address",["address"]).index("by_owner",["provider","userId"]),
  walletExportGrants: defineTable({
    ticketHash:v.string(), accountId:v.id("walletExportAccounts"), revision:v.number(), provider:v.union(v.literal("x"),v.literal("telegram")), userId:v.string(),
    sessionHash:v.optional(v.string()), browserFamily:v.optional(v.string()), generation:v.optional(v.number()), selectionAt:v.optional(v.number()),
    browserHash:v.optional(v.string()), state:v.union(v.literal("pending"),v.literal("authenticated"),v.literal("approved"),v.literal("exporting"),v.literal("relayed"),v.literal("revoked")),
    createdAt:v.number(), expiresAt:v.number(), authenticatedAt:v.optional(v.number()), publicKey:v.optional(v.string()), keyHash:v.optional(v.string()), approvedAt:v.optional(v.number()),
    oauthCodeHash:v.optional(v.string()),
    telegramDeliveryDueAt:v.optional(v.number()), telegramUpdateId:v.optional(v.string()), telegramConfirmationHash:v.optional(v.string()), telegramDeliveredAt:v.optional(v.number()), telegramDeliveryAttempt:v.optional(v.string()), telegramDeliveryLeaseUntil:v.optional(v.number()),
    oauthState:v.optional(v.string()), oauthVerifier:v.optional(v.string()), oauthUsedAt:v.optional(v.number()), oauthToken:v.optional(v.string()), oauthAttempt:v.optional(v.string()), oauthLeaseUntil:v.optional(v.number()),
    exportId:v.optional(v.string()), exportingAt:v.optional(v.number()), relayedAt:v.optional(v.number()), acknowledgedAt:v.optional(v.number()),
  }).index("by_telegram_delivery",["telegramDeliveryDueAt"]).index("by_telegram_update",["telegramUpdateId"]).index("by_ticket",["ticketHash"]).index("by_oauth",["oauthState"]).index("by_expiry",["expiresAt"]),
  walletExportProofs: defineTable({hash:v.string(),grantId:v.id("walletExportGrants"),expiresAt:v.number()}).index("by_hash",["hash"]).index("by_expiry",["expiresAt"]),
  walletExportLimits: defineTable({key:v.string(),count:v.number(),resetAt:v.number()}).index("by_key",["key"]).index("by_expiry",["resetAt"]),
  walletExportAudit: defineTable({accountId:v.id("walletExportAccounts"),grantId:v.optional(v.id("walletExportGrants")),event:v.string(),at:v.number()}).index("by_account",["accountId","at"]).index("by_time",["at"]),
  telegramNativeWallets: defineTable({
    // Operator-only display metadata; ownership remains keyed by Telegram user ID.
    telegramUsername: v.optional(v.string()), telegramUsernameUpdatedAt: v.optional(v.number()),
    telegramUserId: v.string(), telegramChatId: v.string(), address: v.string(), normalizedAddress:v.optional(v.string()), signerWalletRef: v.string(),
    createdAt: v.number(),
  }).index("by_user", ["telegramUserId"]).index("by_normalized_address",["normalizedAddress"]),
  telegramWalletSelections: defineTable({
    pendingUpdateId: v.optional(v.string()),
    telegramUserId: v.string(), selected: v.union(v.literal("tg"), v.literal("x")), updatedAt: v.number(),
  }).index("by_user", ["telegramUserId"]),
  telegramNativeRequests: defineTable({
    diagnosticCode: v.optional(v.string()), attempts: v.optional(v.number()),
    requestId: v.string(), updateId: v.string(), walletId: v.id("telegramNativeWallets"),
    telegramUserId: v.string(), telegramChatId: v.string(), command: v.string(),
    status: v.union(v.literal("pending"), v.literal("complete")), result: v.optional(v.string()), delivered: v.boolean(),
    lease: v.optional(v.string()), leaseUntil: v.optional(v.number()), nextAttemptAt: v.number(), createdAt: v.number(),
  }).index("by_request", ["requestId"]).index("by_due", ["delivered", "nextAttemptAt"]),
  otcSales: defineTable({orderId:v.string(),amount:v.string()}).index("by_order",["orderId"]),
  transactionRecovery: defineTable({key:v.string(),attempt:v.number(),lease:v.optional(v.string()),leaseUntil:v.optional(v.number()),dueAt:v.number()}).index('by_key',['key']),
  tokenInventory: defineTable({chainId:v.number(),wallet:v.string(),token:v.string(),symbol:v.optional(v.string()),name:v.optional(v.string()),balance:v.optional(v.string()),block:v.optional(v.string()),observedAt:v.optional(v.number())}).index('by_wallet',['chainId','wallet']).index('by_token',['chainId','wallet','token']),
  tokenScanCursors: defineTable({chainId:v.number(),wallet:v.string(),block:v.string(),hash:v.string(),oldest:v.optional(v.string())}).index('by_wallet',['chainId','wallet']),
  walletDataMigration: defineTable({key:v.string(),ready:v.boolean()}).index('by_key',['key']),
  operationDiagnostics: defineTable({requestId:v.string(),channel:v.string(),stage:v.string(),category:v.string(),durationMs:v.number(),createdAt:v.number()}).index('by_time',['createdAt']).index('by_request',['requestId']),
  arcPermitIntents: defineTable({key:v.string(),wallet:v.string(),token:v.string(),amount:v.string(),nonce:v.number(),expiresAt:v.number(),signature:v.optional(v.string())}).index('by_key',['key']).index('by_wallet_expiry',['wallet','expiresAt']),
  otcListingTotals: defineTable({listingId:v.string(),sold:v.string(),deliveredPending:v.string(),receivedEthWei:v.string(),receivedUsdcUnits:v.string()}).index('by_listing',['listingId']),
  otcOrderTotals: defineTable({orderId:v.string(),listingId:v.string(),sold:v.string(),deliveredPending:v.string(),receivedEthWei:v.string(),receivedUsdcUnits:v.string()}).index('by_order',['orderId']),
  otcMarketStats: defineTable({key:v.string(),soldUsdc:v.string(),ready:v.boolean()}).index("by_key",["key"]),
  otcRecords: defineTable({ key: v.string(), kind: v.string(), owner: v.string(), counterparty: v.optional(v.string()), status: v.string(), updatedAt: v.number(), json: v.string(), normalizedWallet:v.optional(v.string()), escrowAddress:v.optional(v.string()) })
    .index("by_key", ["key"]).index("by_kind_status", ["kind", "status", "updatedAt"]).index("by_owner", ["owner", "kind"]).index('by_owner_status',['owner','kind','status','updatedAt']).index("by_counterparty", ["counterparty", "kind"]).index("by_wallet_status",["normalizedWallet","kind","status"]).index("by_escrow",["escrowAddress"]),

  walletContinuations: defineTable({
    owner: v.string(), source: v.union(v.literal("terminal"), v.literal("telegram")), scope: v.string(),
    requestId: v.string(), kind: v.union(v.literal("gas"), v.literal("contract")), commandJson: v.string(), sourceText: v.string(),
    field: v.optional(v.string()), ticker: v.optional(v.string()), consumedBy: v.optional(v.string()),
    expiresAt: v.number(), updatedAt: v.number(),
  }).index("by_scope", ["owner", "source", "scope"]),
  telegramWalletDeliveries: defineTable({
    requestId: v.string(), ownerXUserId: v.string(), telegramUserId: v.string(), telegramChatId: v.string(), telegramUpdateId: v.string(),
    status: v.union(v.literal("pending"), v.literal("delivered"), v.literal("cancelled")),
    text: v.optional(v.string()), nextAttemptAt: v.number(), leaseToken: v.optional(v.string()), leaseUntil: v.optional(v.number()),
    attempts: v.number(), createdAt: v.number(), updatedAt: v.number(),
  }).index("by_request", ["requestId"]).index("by_due", ["status", "nextAttemptAt"]),
  burnedLookupContinuations: defineTable({ owner: v.string(), source: v.string(), scope: v.optional(v.string()), ticker: v.optional(v.string()), expiresAt: v.number() }).index("by_owner_source", ["owner", "source"]),

  ...xReplyQueueTables,
  xUnverifiedReplyDays: defineTable({
    xUserId: v.string(), day: v.string(), count: v.number(),
    continuationPostId: v.optional(v.string()),
    continuationUntil: v.optional(v.number()),
    continuationConsumer: v.optional(v.string()),
  }).index("by_user_day", ["xUserId", "day"]),
  xReplyUsers: defineTable({
    xUserId: v.string(),
    username: v.string(),
    verified: v.boolean(),
    verifiedType: v.optional(v.string()),
    subscriptionType: v.optional(v.string()),
    hasSuccessfulLaunch: v.optional(v.boolean()),
    firstSuccessfulLaunchAt: v.optional(v.number()),
    walletId: v.optional(v.id("cryptoWallets")),
    walletStatus: v.union(
      v.literal("none"),
      v.literal("provisioning"),
      v.literal("active"),
      v.literal("frozen"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_x_user_id", ["xUserId"]),

  xReplyInteractions: defineTable({
    postId: v.string(),
    rootPostId: v.optional(v.string()),
    sourceCreatedAt: v.optional(v.number()),
    authorXUserId: v.string(),
    authorVerified: v.optional(v.boolean()),
    walletLookupSuppressed: v.optional(v.boolean()),
    replySuppressedReason: v.optional(v.string()),
    walletLookupAdmittedAt: v.optional(v.number()),
    text: v.string(),
    mediaUrl: v.optional(v.string()),
    mediaSource: v.optional(
      v.union(
        v.literal("direct"),
        v.literal("quoted"),
        v.literal("replied_to"),
      ),
    ),
    referencedPostId: v.optional(v.string()),
    referencedPostType: v.optional(
      v.union(v.literal("quoted"), v.literal("replied_to")),
    ),
    nestedReply: v.optional(v.boolean()),
    botParentAuthorized: v.optional(v.boolean()),
    radarContinuationAuthorized: v.optional(v.boolean()),
    parentPostId: v.optional(v.string()),
    replyDepth: v.optional(v.number()),
    recipientXUserId: v.optional(v.string()),
    recipientAddress: v.optional(v.string()),
    launchFeeDestinationJson: v.optional(v.string()),
    status: v.union(
      v.literal("received"),
      v.literal("processing"),
      v.literal("publishing"),
      v.literal("completed"),
      v.literal("rejected"),
      v.literal("failed"),
    ),
    commandKind: v.optional(v.string()),
    parsedIntentJson: v.optional(v.string()),
    guidedHelpStateJson: v.optional(v.string()),
    guidedHelpConsumedByPostId: v.optional(v.string()),
    gasResumeConsumedByPostId: v.optional(v.string()),
    responsePostId: v.optional(v.string()),
    safeError: v.optional(v.string()),
    publicationAttempted: v.optional(v.boolean()),
    publicationQueued: v.optional(v.boolean()),
    publicationStatus: v.optional(
      v.union(
        v.literal("queued"),
        v.literal("published"),
        v.literal("suppressed"),
        v.literal("blocked"),
        v.literal("uncertain"),
        v.literal("failed"),
      ),
    ),
    retryCount: v.optional(v.number()),
    nextRetryAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_post_id", ["postId"])
    .index("by_root_post_id", ["rootPostId"])
    .index("by_response_post_id", ["responsePostId"])
    .index("by_status", ["status"])
    .index("by_status_updated_at", ["status", "updatedAt"])
    .index("by_status_next_retry", ["status", "nextRetryAt"]),

  xRadarScans: defineTable({
    postId: v.string(), owner: v.string(), attempts: v.number(),
    leaseUntil: v.number(), result: v.optional(v.string()), updatedAt: v.number(),
  }).index("by_post_id", ["postId"]),

  xWalletLookupBudgets: defineTable({
    key: v.string(),
    slots: v.array(v.object({ postId: v.string(), owner: v.string(), at: v.number() })),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  xWorkflowReplyLimits: defineTable({
    ownerXUserId: v.string(),
    slots: v.array(v.object({ postId: v.string(), at: v.number() })),
    cooldownUntil: v.optional(v.number()),
    noticePostId: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_owner", ["ownerXUserId"]),

  xReplyState: defineTable({
    key: v.string(),
    intakeSpikeGuard: v.optional(v.object({
      excludeWalletBalance: v.optional(intakeFilterGuardState),
      verifiedOnly: v.optional(intakeFilterGuardState),
      recentPosts: v.array(v.object({ id: v.string(), at: v.number() })),
      activationCount: v.number(),
      activeUntil: v.optional(v.number()),
      activatedAt: v.optional(v.number()),
      lastReleasedAt: v.optional(v.number()),
      triggerCount: v.optional(v.number()),
    })),
    intakeSource: v.optional(v.string()),
    newestSeenPostId: v.optional(v.string()),
    lastPolledAt: v.optional(v.number()),
    backlogPaginationToken: v.optional(v.string()),
    backlogNewestPostId: v.optional(v.string()),
    backlogVisitedPaginationTokens: v.optional(v.array(v.string())),
    backlogPaginationFailures: v.optional(v.number()),
    leaseUntil: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  xReplyRateLimits: defineTable({
    key: v.string(),
    utcDay: v.string(),
    dailyCount: v.number(),
    windowStartedAt: v.number(),
    windowCount: v.number(),
    lastAcceptedAt: v.number(),
    lastCooldownNoticeAt: v.optional(v.number()),
    lastDailyNoticeAt: v.optional(v.number()),
    lastBurstNoticeAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  cryptoWallets: defineTable({
    ownerXUserId: v.string(),
    xUsername: v.optional(v.string()),
    address: v.string(),
    normalizedAddress: v.optional(v.string()),
    signerWalletRef: v.string(),
    chainId: v.number(),
    status: v.union(v.literal("active"), v.literal("frozen")),
    launchEnabled: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_x_user_id", ["ownerXUserId"])
    .index("by_address", ["address"])
    .index("by_normalized_address", ["normalizedAddress"]),

  freeLaunchCampaigns: defineTable({
    key: v.string(),
    enabled: v.boolean(),
    totalSlots: v.number(),
    reservedSlots: v.number(),
    issuedSlots: v.number(),
    completedLaunches: v.number(),
    grantWei: v.string(),
    fundingLeaseToken: v.optional(v.string()),
    fundingLeaseUntil: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  freeLaunchRedemptions: defineTable({
    ownerXUserId: v.string(),
    walletId: v.id("cryptoWallets"),
    recipientAddress: v.string(),
    requestId: v.string(),
    status: v.union(
      v.literal("reserved"),
      v.literal("funding"),
      v.literal("funded"),
      v.literal("completed"),
      v.literal("manual_review"),
      v.literal("failed_before_funding"),
    ),
    grantWei: v.string(),
    launchFeeWei: v.optional(v.string()),
    estimatedGas: v.optional(v.string()),
    bufferedGasCostWei: v.optional(v.string()),
    sponsorTransactionHash: v.optional(v.string()),
    fundingBroadcastAt: v.optional(v.number()),
    fundingNotFoundChecks: v.optional(v.number()),
    fundingLastCheckedAt: v.optional(v.number()),
    launchTransactionHash: v.optional(v.string()),
    diagnosticCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_x_user_id", ["ownerXUserId"])
    .index("by_request_id", ["requestId"])
    .index("by_status", ["status"]),

  automatedFeeEngineState: defineTable({
    key: v.string(),
    leaseId: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
    keeperLeaseId: v.optional(v.string()),
    keeperLeaseUntil: v.optional(v.number()),
    keeperRunId: v.optional(v.id("automatedFeeRuns")),
    keeperControllerRequestId: v.optional(v.string()),
    adminLeaseId: v.optional(v.string()),
    adminLeaseUntil: v.optional(v.number()),
    adminProgramId: v.optional(v.id("automatedFeePrograms")),
    // Outlives a worker lease until an operator deployment has reconciled all
    // signed envelopes. Prevents normal enrollments racing an uncertain nonce.
    adminExternalDeploymentId: v.optional(v.string()),
    lastStartedAt: v.optional(v.number()),
    lastCompletedAt: v.optional(v.number()),
    lastStatus: v.optional(
      v.union(
        v.literal("disabled"),
        v.literal("not_ready"),
        v.literal("idle"),
        v.literal("completed"),
        v.literal("failed"),
      ),
    ),
    lastDiagnosticCode: v.optional(v.string()),
    lifetimeGrossClaimed: v.optional(v.string()),
    lifetimeBeneficiaryDelivered: v.optional(v.string()),
    lifetimeBuybackSpent: v.optional(v.string()),
    lifetimeArcBotBurned: v.optional(v.string()),
    // ARCBOT burned by its own optional creator-percentage layer. This is
    // distinct from the base 5% accumulator, then combined for public stats.
    lifetimeCreatorSelfArcBotBurned: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  automatedFeeAssetTotals: defineTable({
    normalizedAssetAddress: v.string(),
    assetAddress: v.string(),
    lifetimeGrossClaimed: v.string(),
    lifetimeBeneficiaryDelivered: v.string(),
    lifetimeBuybackSpent: v.string(),
    updatedAt: v.number(),
  }).index("by_asset", ["normalizedAssetAddress"]),

  creatorBurnRequests: defineTable({
    requestId:v.string(),programId:v.id("automatedFeePrograms"),ownerXUserId:v.string(),ownerAddress:v.string(),bps:v.number(),executionBps:v.optional(v.number()),
    status:v.union(v.literal("pending"),v.literal("confirmed"),v.literal("manual_review")),
    nextAttemptAt:v.number(),leaseUntil:v.optional(v.number()),leaseId:v.optional(v.string()),
    deploymentHash:v.optional(v.string()),deploymentSigned:v.optional(v.string()),deploymentIdentity:v.optional(v.string()),
    deploymentSettled:v.optional(v.boolean()),layerAddress:v.optional(v.string()),transactionHash:v.optional(v.string()),
    attempts:v.number(),diagnostic:v.optional(v.string()),createdAt:v.number(),
  }).index("by_request",["requestId"]).index("by_program_status",["programId","status"]).index("by_due",["status","nextAttemptAt"]),
  creatorBurnLayers: defineTable({
    historyNextBlock:v.optional(v.string()),
    manualReview:v.optional(v.boolean()),
    programId: v.id("automatedFeePrograms"), layerAddress: v.string(), ownerAddress: v.string(),
    bps: v.number(), active: v.boolean(), nextCheckAt: v.number(), updatedAt: v.number(),
    leaseId: v.optional(v.string()), leaseUntil: v.optional(v.number()),
    pending: v.optional(v.object({ key: v.string(), stage: v.union(v.literal("collect"),v.literal("payout"),v.literal("burn")),
      beneficiary: v.string(), createdAt: v.number(), transactionHash: v.optional(v.string()), signedTransaction: v.optional(v.string()),previousHashes:v.optional(v.array(v.string())),replacementAt:v.optional(v.number()) })),
    failures: v.number(), burnRetryAt: v.number(), hasPending:v.boolean(), ownerCursor: v.optional(v.string()), diagnostic: v.optional(v.string()),
  }).index("by_layer", ["layerAddress"]).index("by_program", ["programId"]).index("by_due", ["nextCheckAt"]).index("by_pending",["hasPending"]),
  creatorBurnOwners: defineTable({ layerId: v.id("creatorBurnLayers"), ownerAddress: v.string(),burnRetryAt:v.optional(v.number()) })
    .index("by_layer", ["layerId"]).index("by_identity", ["layerId", "ownerAddress"]),
  creatorBurnTransactionJournal:defineTable({layerId:v.id("creatorBurnLayers"),transactionHash:v.string(),signedTransaction:v.string(),createdAt:v.number()}).index("by_hash",["transactionHash"]),
  creatorBurnEvents: defineTable({
    key: v.string(), layerId: v.id("creatorBurnLayers"), programId: v.id("automatedFeePrograms"),
    transactionHash: v.string(), blockNumber: v.string(), owner: v.string(),
    kind: v.string(), received: v.string(), cashAllocated: v.string(), reserveAllocated: v.string(),
    cashDebited: v.string(), cashReceived: v.string(), reserveSpent: v.string(), reserveReleased: v.optional(v.string()), tokensBurned: v.string(), createdAt: v.number(),
  }).index("by_key", ["key"]).index("by_owner_created", ["owner", "createdAt"]).index("by_layer", ["layerId"]),

  automatedFeePrograms: defineTable({
    creatorBurnLayerAddress: v.optional(v.string()),
    creatorBurnBps: v.optional(v.number()),
    creatorBurnVerifiedAt: v.optional(v.number()),
    creatorBurnOwnerAddress: v.optional(v.string()),
    creatorBurnLayerSalt: v.optional(v.string()),
    creatorBurnLayerDeploymentTransactionHash: v.optional(v.string()),
    creatorBurnLayerDeploymentSignedTransaction: v.optional(v.string()),
    creatorBurnLayerDeploymentTransactionNonce: v.optional(v.number()),
    creatorBurnLayerDeploymentBroadcastAt: v.optional(v.number()),
    creatorBurnLayerDeploymentConfirmedAt: v.optional(v.number()),
    tokenAddress: v.string(),
    normalizedTokenAddress: v.string(),
    launchId: v.optional(v.id("tokenLaunches")),
    // Operator-only integration tests have no public launch/catalog entry.
    privateTest: v.optional(v.boolean()),
    vaultAddress: v.string(),
    normalizedVaultAddress: v.string(),
    controllerAddress: v.string(),
    normalizedControllerAddress: v.string(),
    beneficiaryAddress: v.string(),
    normalizedBeneficiaryAddress: v.string(),
    pairTokenAddress: v.string(),
    normalizedPairTokenAddress: v.string(),
    distributionMode: v.union(
      v.literal("wallet"),
      v.literal("holders"),
    ),
    enrollmentSource: v.union(v.literal("new_launch"), v.literal("upgrade")),
    enrollmentRequestId: v.optional(v.string()),
    programVersion: v.number(),
    buybackBps: v.number(),
    status: v.union(
      v.literal("prepared"),
      v.literal("enrolled"),
      v.literal("paused"),
      v.literal("exited"),
      v.literal("manual_review"),
    ),
    deploymentSalt: v.string(),
    deploymentTransactionHash: v.optional(v.string()),
    deploymentSignedTransaction: v.optional(v.string()),
    deploymentTransactionNonce: v.optional(v.number()),
    deploymentPreparedAt: v.optional(v.number()),
    deploymentBroadcastAt: v.optional(v.number()),
    deploymentConfirmedAt: v.optional(v.number()),
    deploymentSettledAt: v.optional(v.number()),
    enrollmentTransactionHash: v.optional(v.string()),
    enrollmentAttempts: v.optional(v.number()),
    enrollmentVerificationAttempts: v.optional(v.number()),
    nextEnrollmentAttemptAt: v.optional(v.number()),
    enrollmentDiagnosticCode: v.optional(v.string()),
    enrollmentDiagnosticDetail: v.optional(v.string()),
    flywheelExemptionReason: v.optional(v.literal("holder_fee_sharing")),
    exemptedAt: v.optional(v.number()),
    enrolledAt: v.optional(v.number()),
    scheduleAnchorAt: v.optional(v.number()),
    launchCreatedAt: v.optional(v.number()),
    lastCheckedAt: v.optional(v.number()),
    lastCheckLatenessMs: v.optional(v.number()),
    lastPaidAt: v.optional(v.number()),
    availableCreatorFeesEthWei: v.optional(v.string()),
    availableCreatorFees: v.optional(v.string()),
    accumulationThresholdWei: v.optional(v.string()),
    processingDiagnosticCode: v.optional(v.string()),
    processingDiagnosticDetail: v.optional(v.string()),
    workState: v.optional(v.union(v.literal("idle"), v.literal("waiting"), v.literal("running"))),
    workDueAt: v.optional(v.number()),
    workLeaseId: v.optional(v.string()),
    workGeneration: v.optional(v.number()),
    workLeaseUntil: v.optional(v.number()),
    workRunId: v.optional(v.id("automatedFeeRuns")),
    workAttempts: v.optional(v.number()),
    nextProcessAt: v.optional(v.number()),
    // A controller/creator-layer change owns the program while it is being
    // finalized. Leaving nextProcessAt unset is the scheduling barrier; this
    // identity makes that barrier durable and prevents unrelated work from
    // accidentally releasing it.
    configurationChangeRequestId: v.optional(v.string()),
    lastProcessAt: v.optional(v.number()),
    lastProcessedBlock: v.optional(v.string()),
    lastControllerChangeTransactionHash: v.optional(v.string()),
    lifetimeGrossClaimed: v.string(),
    lifetimeBeneficiaryAllocated: v.string(),
    lifetimeBuybackSpent: v.string(),
    lifetimeArcBotBurned: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token", ["normalizedTokenAddress"])
    .index("by_vault", ["normalizedVaultAddress"])
    .index("by_controller", ["normalizedControllerAddress"])
    .index("by_beneficiary", ["normalizedBeneficiaryAddress"])
    .index("by_status_next_enrollment", ["status", "nextEnrollmentAttemptAt"])
    .index("by_work_due", ["workState", "workDueAt"])
    .index("by_work_lease", ["workState", "workLeaseUntil"])
    .index("by_status_next_process", ["status", "nextProcessAt"]),

  automatedFeeEnrollmentReservations: defineTable({
    requestId: v.string(),
    predictedTokenAddress: v.string(),
    normalizedPredictedTokenAddress: v.string(),
    predictedVaultAddress: v.string(),
    normalizedPredictedVaultAddress: v.string(),
    predictedCreatorLayerAddress: v.optional(v.string()),
    normalizedPredictedCreatorLayerAddress: v.optional(v.string()),
    creatorBurnOwnerAddress: v.optional(v.string()),
    normalizedCreatorBurnOwnerAddress: v.optional(v.string()),
    creatorBurnBps: v.optional(v.number()),
    creatorBurnLayerSalt: v.optional(v.string()),
    controllerAddress: v.string(),
    normalizedControllerAddress: v.string(),
    beneficiaryAddress: v.string(),
    normalizedBeneficiaryAddress: v.string(),
    pairTokenAddress: v.string(),
    normalizedPairTokenAddress: v.string(),
    distributionMode: v.union(v.literal("wallet"), v.literal("holders")),
    deploymentSalt: v.string(),
    status: v.union(v.literal("reserved"), v.literal("bound"), v.literal("cancelled"), v.literal("expired")),
    expiresAt: v.number(),
    boundProgramId: v.optional(v.id("automatedFeePrograms")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_request_id", ["requestId"])
    .index("by_predicted_token", ["normalizedPredictedTokenAddress"])
    .index("by_predicted_vault", ["normalizedPredictedVaultAddress"])
    .index("by_status_expires", ["status", "expiresAt"])
    .index("by_status_updated", ["status", "updatedAt"]),

  automatedFeeControllerChanges: defineTable({
    enrollmentLayer: v.optional(v.string()),
    selfBurnBps:v.optional(v.number()),
    requestId: v.string(),
    parentRequestId: v.optional(v.string()),
    programId: v.id("automatedFeePrograms"),
    operation: v.union(v.literal("reassign"), v.literal("holders")),
    previousControllerAddress: v.string(),
    newControllerAddress: v.optional(v.string()),
    newBeneficiaryAddress: v.optional(v.string()),
    exitRecipientAddress: v.optional(v.string()),
    ownerXUserId: v.optional(v.string()),
    walletRef: v.optional(v.string()),
    vaultAddress: v.optional(v.string()),
    pairTokenAddress: v.optional(v.string()),
    previousBeneficiaryAddress: v.optional(v.string()),
    transactionHash: v.optional(v.string()),
    signedTransaction: v.optional(v.string()),
    transactionNonce: v.optional(v.number()),
    transactionBroadcastAt: v.optional(v.number()),
    operationJson: v.optional(v.string()),
    deliveryAmount: v.optional(v.string()),
    transactionSettledAt: v.optional(v.number()),
    executionLeaseId: v.optional(v.string()),
    executionLeaseUntil: v.optional(v.number()),
    pendingStatusChecks: v.optional(v.number()),
    workflowCompletedAt: v.optional(v.number()),
    workflowRoot: v.optional(v.boolean()),
    status: v.union(v.literal("reserved"), v.literal("prepared"), v.literal("broadcast"), v.literal("confirmed"), v.literal("failed"), v.literal("manual_review")),
    diagnosticCode: v.optional(v.string()),
    diagnosticDetail: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_request_id", ["requestId"])
    .index("by_program_status", ["programId", "status"])
    .index("by_owner_status", ["ownerXUserId", "status"])
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_status_workflow_completed_updated", ["status", "workflowCompletedAt", "updatedAt"])
    .index("by_status_workflow_root_updated", ["status", "workflowRoot", "updatedAt"]),

  automatedFeeRuns: defineTable({
    creatorBurnLayerAddress: v.optional(v.string()),
    creatorCashDelivered: v.optional(v.string()),
    creatorReserveAllocated: v.optional(v.string()),
    programId: v.id("automatedFeePrograms"),
    requestedClaim: v.optional(v.boolean()),
    tokenAddress: v.string(),
    vaultAddress: v.string(),
    idempotencyKey: v.string(),
    status: v.union(
      v.literal("reserved"),
      v.literal("submitted"),
      v.literal("confirmed"),
      v.literal("reverted"),
      v.literal("uncertain"),
      v.literal("deferred"),
      v.literal("manual_review"),
    ),
    workflowStage: v.string(),
    pairTokenAddress: v.string(),
    controllerAddress: v.string(),
    beneficiaryAddress: v.string(),
    executionNonce: v.string(),
    phaseAtReservation: v.number(),
    grossClaimed: v.optional(v.string()),
    beneficiaryAllocated: v.optional(v.string()),
    buybackSpent: v.optional(v.string()),
    arcbotBurned: v.optional(v.string()),
    transactionHash: v.optional(v.string()),
    sweepTransactionHash: v.optional(v.string()),
    sweepSignedTransaction: v.optional(v.string()),
    sweepTransactionNonce: v.optional(v.number()),
    sweepPreparedAt: v.optional(v.number()),
    sweepBroadcastAt: v.optional(v.number()),
    processingTransactionHash: v.optional(v.string()),
    processingSignedTransaction: v.optional(v.string()),
    processingTransactionNonce: v.optional(v.number()),
    processingPreparedAt: v.optional(v.number()),
    processingBroadcastAt: v.optional(v.number()),
    revertedProcessingAttempts: v.optional(v.array(v.object({ transactionHash: v.string(), blockNumber: v.string(), reason: v.string() }))),
    deliveryTransactionHash: v.optional(v.string()),
    deliverySignedTransaction: v.optional(v.string()),
    deliveryTransactionNonce: v.optional(v.number()),
    deliveryPreparedAt: v.optional(v.number()),
    deliveryBroadcastAt: v.optional(v.number()),
    sweepBlockNumber: v.optional(v.string()),
    // Read-only observation, not a fabricated sweep receipt.
    graduatedEscrowReadyBlock: v.optional(v.string()),
    processingBlockNumber: v.optional(v.string()),
    deliveryBlockNumber: v.optional(v.string()),
    beneficiaryDelivered: v.optional(v.string()),
    blockNumber: v.optional(v.string()),
    leaseId: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
    retryCount: v.number(),
    pendingStatusChecks: v.optional(v.number()),
    recoveryCheckedAt: v.optional(v.number()),
    gasReceipts: v.optional(v.array(v.object({ transactionHash: v.string(), stage: v.string(), costWei: v.string() }))),
    pausedReceiptObservation: v.optional(v.string()),
    pausedReceiptObservedAt: v.optional(v.number()),
    keeperQueuedAt: v.optional(v.number()),
    sweepGasCostWei: v.optional(v.string()),
    processingGasCostWei: v.optional(v.string()),
    deliveryGasCostWei: v.optional(v.string()),
    nextRetryAt: v.optional(v.number()),
    diagnosticCode: v.optional(v.string()),
    diagnosticDetail: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_idempotency_key", ["idempotencyKey"])
    .index("by_program_created_at", ["programId", "createdAt"])
    .index("by_program_status", ["programId", "status"])
    .index("by_status_recovery", ["status", "recoveryCheckedAt"])
    .index("by_beneficiary_status_updated", ["beneficiaryAddress", "status", "updatedAt"])
    .index("by_status_next_retry", ["status", "nextRetryAt"]),

  // Explicit user claims join the normal keeper queue; never create a second
  // execution path or accept a caller-supplied payout destination.
  automatedFeeClaimRequests: defineTable({
    requestId: v.string(),
    programId: v.id("automatedFeePrograms"),
    walletId: v.id("cryptoWallets"),
    beneficiaryAddress: v.string(),
    tokenSymbol: v.string(),
    assetSymbol: v.string(),
    assetDecimals: v.number(),
    status: v.union(v.literal("queued"), v.literal("running"), v.literal("completed"), v.literal("no_fees"), v.literal("unavailable")),
    sharedCycle: v.optional(v.boolean()),
    runId: v.optional(v.id("automatedFeeRuns")),
    reason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_request", ["requestId"])
    .index("by_program_status", ["programId", "status"])
    .index("by_program_status_run", ["programId", "status", "runId"]),

  walletHoldingSnapshots: defineTable({
    walletAddress: v.string(),
    tokenAddress: v.optional(v.string()),
    name: v.string(),
    symbol: v.string(),
    displayBalance: v.string(),
    iconUrl: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_wallet_address", ["walletAddress"])
    .index("by_token_address", ["tokenAddress"]),

  walletRequests: defineTable({
    telegramUpdateId: v.optional(v.string()),
    requestId: v.string(),
    sourcePostId: v.string(),
    sourceCreatedAt: v.optional(v.number()),
    ownerXUserId: v.string(),
    walletId: v.id("cryptoWallets"),
    kind: v.string(),
    source: v.optional(v.union(v.literal("x"), v.literal("terminal"), v.literal("telegram"))),
    channel: v.optional(
      v.union(
        v.literal("x_reply"),
        v.literal("terminal_chat"),
        v.literal("terminal_form"),
        v.literal("telegram_chat"),
      ),
    ),
    status: v.union(
      v.literal("accepted"),
      v.literal("simulating"),
      v.literal("prepared"),
      v.literal("broadcast"),
      v.literal("confirmed"),
      v.literal("rejected"),
      v.literal("failed"),
      v.literal("skipped"),
    ),
    normalizedJson: v.string(),
    safeError: v.optional(v.string()),
    finalMessage: v.optional(v.string()),
    transactionHash: v.optional(v.string()),
    workflowStage: v.optional(v.string()),
    diagnosticCode: v.optional(v.string()),
    diagnosticDetail: v.optional(v.string()),
    preparedLaunchSalt: v.optional(v.string()),
    predictedTokenAddress: v.optional(v.string()),
    predictedCurveAddress: v.optional(v.string()),
    claimWorkflowJson: v.optional(v.string()),
    claimWorkflowCursor: v.optional(v.number()),
    claimWorkflowVersion: v.optional(v.number()),
    topFiveWorkflowJson: v.optional(v.string()),
    vaultClaimVersion: v.optional(v.number()),
    vaultClaimPreparedAt: v.optional(v.number()),
    vaultClaimOnlyV2: v.optional(v.boolean()),
    limitRefundedAt: v.optional(v.number()),
    reconciliationAttempts: v.optional(v.number()),
    topFiveBroadcastRetries: v.optional(v.number()),
    nextReconcileAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_request_id", ["requestId"])
    .index("by_source_post_id", ["sourcePostId"])
    .index("by_owner_created_at", ["ownerXUserId", "createdAt"])
    .index("by_owner_updated_at", ["ownerXUserId", "updatedAt"]),

  terminalMessages: defineTable({
    sessionId: v.string(),
    ownerXUserId: v.string(),
    role: v.union(v.literal("user"), v.literal("assistant")),
    messageType: v.union(
      v.literal("chat"),
      v.literal("action"),
      v.literal("result"),
    ),
    text: v.string(),
    requestId: v.optional(v.string()),
    resumeConsumedByRequestId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_owner_created_at", ["ownerXUserId", "createdAt"])
    .index("by_session_created_at", ["sessionId", "createdAt"])
    .index("by_session_request_role", ["sessionId", "requestId", "role"]),

  webWalletSessions: defineTable({
    sessionIdHash: v.string(),
    ownerXUserId: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_session_hash", ["sessionIdHash"])
    .index("by_owner", ["ownerXUserId"]),

  telegramWebLogins: defineTable({
    returnTo: v.optional(v.string()),
    browserFamily: v.optional(v.string()), generation: v.optional(v.number()),
    tokenHash: v.string(), browserHash: v.string(), code: v.string(), expiresAt: v.number(),
    walletId: v.optional(v.id("telegramNativeWallets")), approvedAt: v.optional(v.number()),
    sessionIdHash: v.optional(v.string()), revokedAt: v.optional(v.number()),
  }).index("by_token", ["tokenHash"]).index("by_session", ["sessionIdHash"]).index("by_expiry", ["expiresAt"]),

  webXOAuthAttempts: defineTable({
    stateHash: v.string(), encrypted: v.string(), expiresAt: v.number(),
    browserFamily: v.optional(v.string()), generation: v.optional(v.number()),
    lease: v.optional(v.string()), leaseUntil: v.optional(v.number()),
  }).index("by_state", ["stateHash"]).index("by_expiry", ["expiresAt"]),
  webAuthBrowsers: defineTable({
    browserHash: v.string(), generation: v.number(), activeSessionHash: v.optional(v.string()),
    activeExpiresAt: v.optional(v.number()), activeGeneration: v.optional(v.number()), previousSessionHash: v.optional(v.string()), expiresAt: v.number(),
  }).index("by_browser", ["browserHash"]).index("by_expiry", ["expiresAt"]),
  webAuthLimits: defineTable({ key: v.string(), count: v.number(), resetAt: v.number() })
    .index("by_key", ["key"]).index("by_expiry", ["resetAt"]),

  telegramAccountLinks: defineTable({
    telegramUserId: v.string(),
    telegramChatId: v.string(),
    telegramUsername: v.optional(v.string()),
    ownerXUserId: v.string(),
    linkedAt: v.number(),
    lastAuthenticatedAt: v.number(),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_telegram_user", ["telegramUserId"])
    .index("by_owner_x_user", ["ownerXUserId"]),

  telegramLinkNonces: defineTable({
    returnHash: v.optional(v.string()),
    pendingOwnerXUserId: v.optional(v.string()),
    nonceHash: v.string(),
    telegramUserId: v.string(),
    telegramChatId: v.string(),
    telegramUsername: v.optional(v.string()),
    expiresAt: v.number(),
    consumedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_nonce_hash", ["nonceHash"]).index("by_return_hash", ["returnHash"]),

  telegramUpdates: defineTable({
    feeInput: v.optional(v.object({name:v.string(),args:v.string()})),
    walletTransitionBlocked: v.optional(v.boolean()),
    unlinkBindingVersion: v.optional(v.number()), unlinkLinkId: v.optional(v.id("telegramAccountLinks")),
    boundTelegramWalletId: v.optional(v.id("telegramNativeWallets")),
    linkBindingVersion: v.optional(v.number()),
    boundLinkId: v.optional(v.id("telegramAccountLinks")),
    boundOwnerXUserId: v.optional(v.string()),
    updateId: v.string(),
    updateJson: v.optional(v.string()),
    telegramUserId: v.optional(v.string()),
    telegramChatId: v.optional(v.string()),
    status: v.union(
      v.literal("received"),
      v.literal("processing"),
      v.literal("completed"),
      v.literal("ignored"),
      v.literal("failed"),
    ),
    safeError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_update_id", ["updateId"]).index("by_status_updated", ["status","updatedAt"]),

  telegramMessages: defineTable({
    telegramUserId: v.string(),
    telegramChatId: v.string(),
    role: v.union(v.literal("user"), v.literal("assistant")),
    text: v.string(),
    updateId: v.optional(v.string()),
    requestId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user_created_at", ["telegramUserId", "createdAt"])
    .index("by_request", ["requestId"]),

  telegramConversations: defineTable({
    resumeText: v.optional(v.string()),
    resumeOwner: v.optional(v.string()),
    telegramUserId: v.string(),
    telegramChatId: v.string(),
    operation: v.string(),
    active: v.boolean(),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_user_active", ["telegramUserId", "active"]),

  terminalRateLimits: defineTable({
    key: v.string(),
    utcDay: v.string(),
    dailyCount: v.number(),
    windowStartedAt: v.number(),
    windowCount: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  xPublicationEvents: defineTable({
    postId: v.string(),
    replyCategory: v.optional(v.union(v.literal("wallet"), v.literal("balance"), v.literal("information"), v.literal("insufficient_eth"), v.literal("other"))),
    status: v.union(
      v.literal("reserved"),
      v.literal("published"),
      v.literal("rejected"),
      v.literal("uncertain"),
    ),
    responsePostId: v.optional(v.string()),
    httpStatus: v.optional(v.number()),
    error: v.optional(v.string()),
    rateLimit: v.optional(v.number()),
    rateLimitRemaining: v.optional(v.number()),
    rateLimitReset: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_created_at", ["createdAt"])
    .index("by_post_id", ["postId"]),

  walletTransactions: defineTable({
    requestId: v.string(),
    walletId: v.id("cryptoWallets"),
    chainId: v.number(),
    to: v.string(),
    valueWei: v.string(),
    callKind: v.string(),
    transactionHash: v.string(),
    signedTransaction: v.optional(v.string()),
    status: v.union(
      v.literal("prepared"),
      v.literal("broadcast"),
      v.literal("confirmed"),
      v.literal("reverted"),
      v.literal("invalid"),
    ),
    blockNumber: v.optional(v.string()),
    claimedDisplay: v.optional(v.string()),
    tradeOutputDisplay: v.optional(v.string()),
    tradeOutputTokenAddress: v.optional(v.string()),
    tradeOutputBalanceBefore: v.optional(v.string()),
    involvedPairTokenAddress: v.optional(v.string()),
    feeReassignmentTokenAddress: v.optional(v.string()),
    feeReassignmentRecipientAddress: v.optional(v.string()),
    feeReassignmentUpdatesLaunch: v.optional(v.boolean()),
    claimIncludesOtherLaunches: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_request_id", ["requestId"])
    .index("by_transaction_hash", ["transactionHash"])
    .index("by_status_created_at", ["status", "createdAt"]),

  tokenLaunches: defineTable({
    requestId: v.string(),
    sourcePostId: v.optional(v.string()),
    ownerXUserId: v.string(),
    launcherUsername: v.optional(v.string()),
    walletId: v.id("cryptoWallets"),
    launchMode: v.literal("argus"),
    name: v.string(),
    symbol: v.string(),
    imageUri: v.string(),
    description: v.optional(v.string()),
    website: v.optional(v.string()),
    twitter: v.optional(v.string()),
    telegram: v.optional(v.string()),
    pairToken: v.optional(v.string()),
    devBuyWei: v.string(),
    transactionHash: v.string(),
    tokenAddress: v.optional(v.string()),
    normalizedTokenAddress: v.optional(v.string()),
    poolAddress: v.optional(v.string()),
    positionId: v.optional(v.string()),
    devBuySucceeded: v.optional(v.boolean()),
    creatorFeeRecipient: v.optional(v.string()),
    normalizedCreatorFeeRecipient: v.optional(v.string()),
    feesReassignedAt: v.optional(v.number()),
    feeReassignmentTransactionHash: v.optional(v.string()),
    holderFeeSharing: v.optional(v.boolean()),
    holderFeeDistributor: v.optional(v.string()),
    holderFeeSharingStatus: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("enabled"),
        v.literal("retrying"),
        v.literal("failed"),
      ),
    ),
    holderFeeSharingAttempts: v.optional(v.number()),
    holderFeeSharingLastError: v.optional(v.string()),
    holderFeeSharingNextAttemptAt: v.optional(v.number()),
    creatorAddress: v.optional(v.string()),
    pairSymbol: v.optional(v.string()),
    publicPublished: v.optional(v.boolean()),
    publicMarketCapUsd: v.optional(v.number()),
    publicMarketCapUpdatedAt: v.optional(v.number()),
    publicVolume24hUsd: v.optional(v.number()),
    publicVolume24hUpdatedAt: v.optional(v.number()),
    publicLastBuyAt: v.optional(v.number()),
    publicGraduated: v.optional(v.boolean()),
    publicGraduationUpdatedAt: v.optional(v.number()),
    graduationAnnouncementStatus: v.optional(
      v.union(
        v.literal("monitoring"),
        v.literal("posting"),
        v.literal("posted"),
        v.literal("ignored"),
        v.literal("uncertain"),
      ),
    ),
    graduationAnnouncementAttemptedAt: v.optional(v.number()),
    graduationAnnouncementPostedAt: v.optional(v.number()),
    graduationAnnouncementPostId: v.optional(v.string()),
    graduationAnnouncementNextAttemptAt: v.optional(v.number()),
    graduationAnnouncementError: v.optional(v.string()),
    graduationMonitorCheckedAt: v.optional(v.number()),
    graduationMonitorNextCheckAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_request_id", ["requestId"])
    .index("by_owner_created_at", ["ownerXUserId", "createdAt"])
    .index("by_creator_fee_recipient", ["normalizedCreatorFeeRecipient"])
    .index("by_token_address", ["tokenAddress"])
    .index("by_normalized_token_address", ["normalizedTokenAddress"])
    .index("by_symbol", ["symbol"])
    .index("by_created_at", ["createdAt"])
    .index("by_public_created_at", ["publicPublished", "createdAt"])
    .index("by_public_market_cap", ["publicPublished", "publicMarketCapUsd"])
    .index("by_public_volume", ["publicPublished", "publicVolume24hUsd"])
    .index("by_public_last_buy", ["publicPublished", "publicLastBuyAt"])
    .index("by_graduation_due", [
      "graduationAnnouncementStatus",
      "graduationMonitorNextCheckAt",
    ])
    .searchIndex("search_public_name", {
      searchField: "name",
      filterFields: ["publicPublished"],
    })
    .searchIndex("search_public_symbol", {
      searchField: "symbol",
      filterFields: ["publicPublished"],
    }),

  tokenActivity: defineTable({
    tokenAddress: v.string(),
    normalizedTokenAddress: v.string(),
    transactionHash: v.string(),
    logIndex: v.number(),
    kind: v.union(v.literal("buy"), v.literal("sell"), v.literal("burn")),
    walletAddress: v.string(),
    tokenAmount: v.string(),
    marketCapUsd: v.optional(v.number()),
    usdAmount: v.optional(v.number()),
    volumeBucketed: v.optional(v.boolean()),
    blockNumber: v.string(),
    timestamp: v.number(),
    createdAt: v.number(),
  })
    .index("by_token_time", ["normalizedTokenAddress", "timestamp"])
    .index("by_token_bucketed_time", [
      "normalizedTokenAddress",
      "volumeBucketed",
      "timestamp",
    ])
    .index("by_transaction_log", ["transactionHash", "logIndex"]),

  tokenVolumeBuckets: defineTable({
    normalizedTokenAddress: v.string(),
    hourStartedAt: v.number(),
    volumeUsd: v.number(),
    updatedAt: v.number(),
  }).index("by_token_hour", ["normalizedTokenAddress", "hourStartedAt"]),

  lifetimeVolumeWorker: defineTable({
    key: v.string(),
    generation: v.number(),
    scheduledId: v.optional(v.id("_scheduled_functions")),
    scheduledAt: v.optional(v.number()),
    leaseToken: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
    blockedUntil: v.optional(v.number()),
    throttleCount: v.number(),
    discoveryAt: v.optional(v.number()),
    lastCompletedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    importManifestId: v.optional(v.string()),
    importCutoffHour: v.optional(v.number()),
    importExpectedSources: v.optional(v.number()),
    importCompletedSources: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  tokenLifetimeVolumes: defineTable({
    tokenAddress: v.string(),
    normalizedTokenAddress: v.string(),
    source: v.optional(
      v.union(v.literal("bonding_curve"), v.literal("v4_pool")),
    ),
    frozen: v.optional(v.boolean()),
    pairToken: v.optional(v.string()),
    enabled: v.optional(v.boolean()),
    graduationObservedAt: v.optional(v.number()),
    revision: v.optional(v.number()),
    volumeProvider: v.optional(v.union(v.literal("gecko"), v.literal("onchain"))),
    bucketedThroughAt: v.optional(v.number()),
    onchainTrackingStartedAt: v.optional(v.number()),
    bucketRecentJson: v.optional(v.string()),
    backfillManifestId: v.optional(v.string()),
    poolAddress: v.string(),
    normalizedPoolAddress: v.string(),
    launchCreatedAt: v.number(),
    confirmedVolumeUsd: v.number(),
    provisionalVolumeUsd: v.number(),
    recentHoursJson: v.string(),
    oldestBackfilledHour: v.optional(v.number()),
    latestCompletedHour: v.optional(v.number()),
    backfillBeforeTimestamp: v.optional(v.number()),
    backfillComplete: v.boolean(),
    nextCheckAt: v.number(),
    lastAttemptAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_pool", ["normalizedPoolAddress"])
    .index("by_token", ["normalizedTokenAddress"])
    .index("by_enabled_due", ["enabled", "nextCheckAt"])
    .index("by_due", ["nextCheckAt"]),

  tokenMarketState: defineTable({
    tokenAddress: v.string(),
    normalizedTokenAddress: v.string(),
    lastBuyAt: v.optional(v.number()),
    marketCapUsd: v.optional(v.number()),
    marketCapUpdatedAt: v.optional(v.number()),
    marketCapSource: v.optional(
      v.union(v.literal("gecko"), v.literal("onchain")),
    ),
    volume24hUsd: v.optional(v.number()),
    volume24hUpdatedAt: v.optional(v.number()),
    lastTradeAt: v.optional(v.number()),
    graduated: v.optional(v.boolean()),
    graduationUpdatedAt: v.optional(v.number()),
    poolFee: v.optional(v.number()),
    tickSpacing: v.optional(v.number()),
    graduationCheckedAt: v.optional(v.number()),
    activityBackfilledAt: v.optional(v.number()),
    volumeBucketsInitializedAt: v.optional(v.number()),
    recentEventKeys: v.optional(v.array(v.string())),
    indexedThroughBlock: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_normalized_token", ["normalizedTokenAddress"])
    .index("by_last_buy", ["lastBuyAt"]),

  websiteRefreshJobs: defineTable({
    token: v.string(), leaseId: v.string(), leaseUntil: v.number(), retryAt: v.number(),
  }).index("by_token", ["token"]),

  websiteReadCache: defineTable({
    key: v.string(), json: v.optional(v.string()), observedAt: v.optional(v.number()),
    expiresAt: v.number(), leaseId: v.optional(v.string()), leaseUntil: v.optional(v.number()),
    retryAt: v.optional(v.number()),
  }).index("by_key", ["key"]).index("by_expiry", ["expiresAt"]),

  // Display-only snapshots. Independent of trading, fee cycles and volume accounting.
  websiteActivitySnapshots: defineTable({
    token: v.string(), kind: v.union(v.literal("trades"), v.literal("holders")),
    json: v.optional(v.string()), stateJson: v.optional(v.string()), observedAt: v.optional(v.number()),
    leaseId: v.string(), leaseUntil: v.number(), retryAt: v.number(),
    diagnostic: v.optional(v.string()),
  }).index("by_token_kind", ["token", "kind"]),
  websiteHolderHistory: defineTable({
    token: v.string(), throughBlock: v.string(), blockHash: v.string(), updatedAt: v.number(),
  }).index("by_token", ["token"]),
  websiteHolderBalances: defineTable({
    token: v.string(), address: v.string(), raw: v.string(), rank: v.number(),
  }).index("by_token_address", ["token", "address"]).index("by_token_rank", ["token", "rank"]),

  websiteProviderBudget: defineTable({
    key: v.string(), attempts: v.array(v.number()), blockedUntil: v.optional(v.number()),
    interactiveUntil: v.optional(v.number()), periodKey: v.optional(v.string()), periodCount: v.optional(v.number()),
    officialPeriodCount: v.optional(v.number()), officialPeriodLimit: v.optional(v.number()),
    officialRemaining: v.optional(v.number()), officialRateLimit: v.optional(v.number()),
    officialPlan: v.optional(v.string()), officialSyncedAt: v.optional(v.number()),
  }).index("by_key", ["key"]),

  marketIndexState: defineTable({
    key: v.string(),
    indexedThroughBlock: v.optional(v.string()),
    leaseUntil: v.number(),
    leaseId: v.optional(v.string()),
    lastViewerAt: v.number(),
    lastRecordedAt: v.optional(v.number()),
    catalogRefreshedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  marketViewerRateLimits: defineTable({
    key: v.string(),
    windowStartedAt: v.number(),
    count: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  marketPriceCache: defineTable({
    key: v.string(),
    value: v.number(),
    sourceTimestamp: v.number(),
    expiresAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // Immutable five-minute ETH/USD opening prices, shared by every fee claim.
  historicalAssetFeePrices: defineTable({
    assetAddress: v.string(), bucketAt: v.number(), priceUsd: v.number(), source: v.string(), fetchedAt: v.number(),
  }).index("by_asset_bucket", ["assetAddress", "bucketAt"]),
  historicalEthPrices: defineTable({
    bucketAt: v.number(), priceUsd: v.number(), source: v.string(), fetchedAt: v.number(),
  }).index("by_bucket", ["bucketAt"]),
  creatorFeeClaims: defineTable({
    key: v.string(), transactionHash: v.string(), source: v.union(v.literal("legacy"), v.literal("vault")),
    assetSymbol: v.string(), assetAddress: v.optional(v.string()), amount: v.number(),
    rawAmount: v.optional(v.string()), blockNumber: v.optional(v.string()),
    recordedAt: v.number(), claimedAt: v.optional(v.number()),
    timestampSource: v.optional(v.union(v.literal("block"), v.literal("recorded_confirmation"))),
    status: v.union(v.literal("pending"), v.literal("priced"), v.literal("unsupported")),
    nextAttemptAt: v.number(), priceBucketAt: v.optional(v.number()), priceUsd: v.optional(v.number()),
    valueUsd: v.optional(v.number()), diagnosticCode: v.optional(v.string()), updatedAt: v.number(),
  }).index("by_key", ["key"]).index("by_status_due", ["status", "nextAttemptAt"]),
  creatorFeeStats: defineTable({
    key: v.string(), totalUsd: v.number(), claimCount: v.number(), pricedCount: v.number(),
    amountsJson: v.string(), updatedAt: v.number(),
  }).index("by_key", ["key"]),
  creatorFeeHistoryWorker: defineTable({
    key: v.string(), legacyCursor: v.optional(v.string()), legacyDone: v.boolean(),
    vaultCursor: v.optional(v.string()), vaultDone: v.boolean(),
    leaseToken: v.optional(v.string()), leaseUntil: v.optional(v.number()),
    nextRunAt: v.number(), lastError: v.optional(v.string()), updatedAt: v.number(),
  }).index("by_key", ["key"]),
  platformStatsCache: defineTable({
    key: v.string(),
    launches: v.number(),
    wallets: v.number(),
    volume24hUsd: v.number(),
    volumeCoverage: v.number(),
    lifetimeVolumeUsd: v.optional(v.number()),
    lifetimeVolumeCoverage: v.optional(v.number()),
    feesClaimedJson: v.string(),
    feesClaimedUsd: v.number(),
    feeValuationVersion: v.optional(v.number()),
    feeClaimsUnpriced: v.optional(v.number()),
    feeClaimTransactions: v.number(),
    marketUpdatedAt: v.number(),
    computedAt: v.number(),
  }).index("by_key", ["key"]),
  walletExecutionCache: defineTable({
    key: v.string(),
    kind: v.union(
      v.literal("v3_route"),
      v.literal("token_metadata"),
      v.literal("argus_pair"),
    ),
    valueJson: v.string(),
    expiresAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  walletRateLimits: defineTable({
    ownerXUserId: v.string(),
    day: v.string(),
    count: v.number(),
    updatedAt: v.number(),
  }).index("by_owner_x_user_id", ["ownerXUserId"]),

  walletExecutionLocks: defineTable({
    walletId: v.id("cryptoWallets"),
    requestId: v.string(),
    leaseToken: v.optional(v.string()),
    leaseUntil: v.number(),
    updatedAt: v.number(),
  }).index("by_wallet_id", ["walletId"]),

  protocolContracts: defineTable({
    key: v.string(),
    address: v.string(),
    normalizedAddress: v.string(),
    active: v.boolean(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  tokenRegistry: defineTable({
    chainId: v.optional(v.number()),
    address: v.string(),
    normalizedAddress: v.string(),
    symbol: v.string(),
    name: v.string(),
    decimals: v.number(),
    pairCandidate: v.boolean(),
    pairApproved: v.boolean(),
    active: v.boolean(),
    verifiedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_normalized_address", ["normalizedAddress"])
    .index("by_symbol", ["symbol"])
    .index("by_chain_active", ["chainId", "active"])
    .index("by_pair_candidate", ["pairCandidate"]),

  // Private resolution cache for launch-pair tickers that are not yet in the
  // curated Argos Bot catalog. Presence here never implies Argus approval; the
  // factory allowlist is checked separately before every launch attempt.
  legacyNetworkAssetCatalog: defineTable({
    address: v.string(),
    normalizedAddress: v.string(),
    symbol: v.string(),
    normalizedSymbol: v.string(),
    name: v.string(),
    decimals: v.number(),
    active: v.boolean(),
    syncedAt: v.number(),
  })
    .index("by_normalized_address", ["normalizedAddress"])
    .index("by_normalized_symbol", ["normalizedSymbol"]),

  legacyNetworkAssetCatalogState: defineTable({
    key: v.string(),
    syncedAt: v.number(),
    assetCount: v.number(),
  }).index("by_key", ["key"]),

  walletTokenIndex: defineTable({
    walletId: v.id("cryptoWallets"),
    tokenAddress: v.string(),
    normalizedTokenAddress: v.string(),
    symbol: v.string(),
    involvedByLaunch: v.boolean(),
    involvedByTransaction: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_wallet", ["walletId"])
    .index("by_token", ["normalizedTokenAddress"])
    .index("by_wallet_token", ["walletId", "normalizedTokenAddress"]),
});
