/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentBridge from "../agentBridge.js";
import type * as agentBridgeWorker from "../agentBridgeWorker.js";
import type * as arcPermits from "../arcPermits.js";
import type * as arcRpcDiagnostics from "../arcRpcDiagnostics.js";
import type * as arcTokenCatalog from "../arcTokenCatalog.js";
import type * as arcTransferTest from "../arcTransferTest.js";
import type * as automatedFeeClaimInfo from "../automatedFeeClaimInfo.js";
import type * as automatedFeeEngine from "../automatedFeeEngine.js";
import type * as automatedFeeOutcomes from "../automatedFeeOutcomes.js";
import type * as automatedFeeQueue from "../automatedFeeQueue.js";
import type * as bridgeApi from "../bridgeApi.js";
import type * as burnedLookups from "../burnedLookups.js";
import type * as creatorBurnEngine from "../creatorBurnEngine.js";
import type * as creatorBurnEnrollment from "../creatorBurnEnrollment.js";
import type * as creatorFeeHistory from "../creatorFeeHistory.js";
import type * as crons from "../crons.js";
import type * as feePrompts from "../feePrompts.js";
import type * as feeWorker from "../feeWorker.js";
import type * as freeLaunches from "../freeLaunches.js";
import type * as graduationAnnouncements from "../graduationAnnouncements.js";
import type * as integrationCanary from "../integrationCanary.js";
import type * as launchDrafts from "../launchDrafts.js";
import type * as launchExecution from "../launchExecution.js";
import type * as launchOps from "../launchOps.js";
import type * as legacyClaims from "../legacyClaims.js";
import type * as legacyLaunch from "../legacyLaunch.js";
import type * as lib_agentBridgeSchema from "../lib/agentBridgeSchema.js";
import type * as lib_bridgeApiSchema from "../lib/bridgeApiSchema.js";
import type * as lib_feeCommands from "../lib/feeCommands.js";
import type * as lib_feeHistoryCommands from "../lib/feeHistoryCommands.js";
import type * as lib_listingTotals from "../lib/listingTotals.js";
import type * as lib_telegramUnlink from "../lib/telegramUnlink.js";
import type * as lib_terminalFeeReceipts from "../lib/terminalFeeReceipts.js";
import type * as lib_tokenInventory from "../lib/tokenInventory.js";
import type * as lib_walletExportGuard from "../lib/walletExportGuard.js";
import type * as lib_walletExportIndexes from "../lib/walletExportIndexes.js";
import type * as lib_xReplyQueueSchema from "../lib/xReplyQueueSchema.js";
import type * as lib_xUnverifiedReplyLimit from "../lib/xUnverifiedReplyLimit.js";
import type * as lifetimeVolume from "../lifetimeVolume.js";
import type * as llm from "../llm.js";
import type * as marketData from "../marketData.js";
import type * as operationDiagnostics from "../operationDiagnostics.js";
import type * as otc from "../otc.js";
import type * as registry from "../registry.js";
import type * as retiredTokenCleanup from "../retiredTokenCleanup.js";
import type * as rpcCapacity from "../rpcCapacity.js";
import type * as site from "../site.js";
import type * as telegram from "../telegram.js";
import type * as telegramDeliveries from "../telegramDeliveries.js";
import type * as telegramWallets from "../telegramWallets.js";
import type * as telegramWebAuth from "../telegramWebAuth.js";
import type * as walletCommands from "../walletCommands.js";
import type * as walletContinuations from "../walletContinuations.js";
import type * as walletData from "../walletData.js";
import type * as walletExportEnrollment from "../walletExportEnrollment.js";
import type * as walletExportMaintenance from "../walletExportMaintenance.js";
import type * as walletExports from "../walletExports.js";
import type * as walletInventory from "../walletInventory.js";
import type * as wallets from "../wallets.js";
import type * as webAuth from "../webAuth.js";
import type * as xFloodProtection from "../xFloodProtection.js";
import type * as xOperations from "../xOperations.js";
import type * as xPublicationBudget from "../xPublicationBudget.js";
import type * as xReplies from "../xReplies.js";
import type * as xReplyPolicy from "../xReplyPolicy.js";
import type * as xReplyQueue from "../xReplyQueue.js";
import type * as xText from "../xText.js";
import type * as xWalletAiSchemas from "../xWalletAiSchemas.js";
import type * as xWalletIntent from "../xWalletIntent.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentBridge: typeof agentBridge;
  agentBridgeWorker: typeof agentBridgeWorker;
  arcPermits: typeof arcPermits;
  arcRpcDiagnostics: typeof arcRpcDiagnostics;
  arcTokenCatalog: typeof arcTokenCatalog;
  arcTransferTest: typeof arcTransferTest;
  automatedFeeClaimInfo: typeof automatedFeeClaimInfo;
  automatedFeeEngine: typeof automatedFeeEngine;
  automatedFeeOutcomes: typeof automatedFeeOutcomes;
  automatedFeeQueue: typeof automatedFeeQueue;
  bridgeApi: typeof bridgeApi;
  burnedLookups: typeof burnedLookups;
  creatorBurnEngine: typeof creatorBurnEngine;
  creatorBurnEnrollment: typeof creatorBurnEnrollment;
  creatorFeeHistory: typeof creatorFeeHistory;
  crons: typeof crons;
  feePrompts: typeof feePrompts;
  feeWorker: typeof feeWorker;
  freeLaunches: typeof freeLaunches;
  graduationAnnouncements: typeof graduationAnnouncements;
  integrationCanary: typeof integrationCanary;
  launchDrafts: typeof launchDrafts;
  launchExecution: typeof launchExecution;
  launchOps: typeof launchOps;
  legacyClaims: typeof legacyClaims;
  legacyLaunch: typeof legacyLaunch;
  "lib/agentBridgeSchema": typeof lib_agentBridgeSchema;
  "lib/bridgeApiSchema": typeof lib_bridgeApiSchema;
  "lib/feeCommands": typeof lib_feeCommands;
  "lib/feeHistoryCommands": typeof lib_feeHistoryCommands;
  "lib/listingTotals": typeof lib_listingTotals;
  "lib/telegramUnlink": typeof lib_telegramUnlink;
  "lib/terminalFeeReceipts": typeof lib_terminalFeeReceipts;
  "lib/tokenInventory": typeof lib_tokenInventory;
  "lib/walletExportGuard": typeof lib_walletExportGuard;
  "lib/walletExportIndexes": typeof lib_walletExportIndexes;
  "lib/xReplyQueueSchema": typeof lib_xReplyQueueSchema;
  "lib/xUnverifiedReplyLimit": typeof lib_xUnverifiedReplyLimit;
  lifetimeVolume: typeof lifetimeVolume;
  llm: typeof llm;
  marketData: typeof marketData;
  operationDiagnostics: typeof operationDiagnostics;
  otc: typeof otc;
  registry: typeof registry;
  retiredTokenCleanup: typeof retiredTokenCleanup;
  rpcCapacity: typeof rpcCapacity;
  site: typeof site;
  telegram: typeof telegram;
  telegramDeliveries: typeof telegramDeliveries;
  telegramWallets: typeof telegramWallets;
  telegramWebAuth: typeof telegramWebAuth;
  walletCommands: typeof walletCommands;
  walletContinuations: typeof walletContinuations;
  walletData: typeof walletData;
  walletExportEnrollment: typeof walletExportEnrollment;
  walletExportMaintenance: typeof walletExportMaintenance;
  walletExports: typeof walletExports;
  walletInventory: typeof walletInventory;
  wallets: typeof wallets;
  webAuth: typeof webAuth;
  xFloodProtection: typeof xFloodProtection;
  xOperations: typeof xOperations;
  xPublicationBudget: typeof xPublicationBudget;
  xReplies: typeof xReplies;
  xReplyPolicy: typeof xReplyPolicy;
  xReplyQueue: typeof xReplyQueue;
  xText: typeof xText;
  xWalletAiSchemas: typeof xWalletAiSchemas;
  xWalletIntent: typeof xWalletIntent;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
