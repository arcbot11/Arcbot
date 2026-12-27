import { launchQuote, assertLaunchQuote, type LaunchQuote } from "./quote";
import { PORTAL8, preparePortal8 } from './portal8';
import {PORTAL9,preparePortal9,type Portal9Terms} from './portal9';
import type {LaunchFunding} from './funding';
import { launchReadCache } from "./read-cache";
import { tradeSimulationFailure } from "../arc/trade-errors";
import { verifyLaunchHookStore } from "./hook-review";
import type { LaunchImageEvidence } from "./image-preflight";
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, getCreate2Address,
  keccak256, parseAbiParameters, parseUnits, toHex, type Abi, type Address, type Hex } from "viem";
import { type ArcConfig } from "../arc/config";
import { checkArcRpc, type ArcRpc, type ArcCall } from "../arc/rpc";
import { LaunchError, LAUNCH_PREVIEW_MS, LAUNCH_MAX_GAS, LAUNCH_TOTAL_GAS_WEI } from "./policy";
import { parseStoredLaunchInput, launchFingerprint, type LaunchIdentity, type LaunchInput } from "./input";
import { approvalAbi, configAbi, LAUNCH_DEFAULTS, LAUNCH_REGISTRY, LAUNCH_REWARD_CONFIG, portalAbi, LAUNCH_PORTAL, LAUNCH_PORTAL_CODE_HASH, reviewedImplementations } from "./contracts";

// Deliberately lacks a broadcast or signing capability.
export type LaunchReadRpc = Omit<ArcRpc, "broadcast" | "receipt">;
export type LaunchStep = { kind: "rewards" | "approval" | "launch"; call: ArcCall; estimatedGas?: string; gas: string | null; gasWei: string | null };
export type LaunchPreview = {
  funding?:LaunchFunding;
  portal9?:Portal9Terms;
  portalEconomics?: {start:string;bond:string;minSeedPpm:number};
  quote?: LaunchQuote; image?: LaunchImageEvidence;
  version: 1; executionEnabled: false; fingerprint: Hex; creator: Address; portal: Address;
  tokenSalt: Hex; hookSalt: Hex; predictedToken: Address; predictedHook: Address; predictedSplitter: Address;
  hookInitCodeHash: Hex; rewardConfig: Address; block: string; blockHash: Hex; nonce: number;
  createdAt: number; expiresAt: number; status: "simulated" | "needs_setup";
  steps: LaunchStep[]; devBuyWei: string; gasWei: string | null; requiredWei: string | null;
  setupFundingWei?: string;
  availableWei: string; maxFeePerGas: string; maxPriorityFeePerGas: string;
};
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const hash = /^0x[0-9a-fA-F]{64}$/;
export function encodeLaunch(input: LaunchInput, tokenSalt: Hex, hookSalt: Hex, quote?: LaunchQuote): Hex {
  const p = parseStoredLaunchInput(input);
  if(p.portalVersion===9||p.devLock)throw new LaunchError('PORTAL_CHANGED','Portal 9 inputs cannot use a legacy portal.');
  if(p.feeDestination)throw new LaunchError('FEE_RECIPIENT','Legacy launches cannot redirect fees.');
  if (quote) assertLaunchQuote(p.pairToken, parseUnits(p.devBuyUSDC, 6), quote);
  if (p.pairToken !== "USDC" && (!quote || quote.symbol !== p.pairToken)) throw new LaunchError("PAIRED_PREPARATION", "Prepare the paired asset amount first.");
  return encodeFunctionData({ abi: portalAbi, functionName: "launch", args: [{
    name: p.name, symbol: p.symbol, ...LAUNCH_DEFAULTS, buyTaxBps: p.buyTaxBps, sellTaxBps: p.sellTaxBps,
    creatorBps: p.creatorBps, burnBps: p.burnBps, dividendBps: p.dividendBps, liquidityBps: p.liquidityBps,
    expectConvert: 1, // Pin payout to the reviewed quote currency; never accept either silently.
    devBuyQuote: quote ? BigInt(quote.devBuy) : parseUnits(p.devBuyUSDC, 6),
    ...(quote ? { quoteAsset: quote.address, startFdvUsdc6: BigInt(quote.start), bondFdvUsdc6: BigInt(quote.bond) } : {}),
  }, { imageURI: p.imageURI, description: p.description, website: p.website, twitter: p.twitter, telegram: p.telegram }, tokenSalt, hookSalt] });
}
export function rewardTarget(input: LaunchInput) {
  return { mode: input.dividendBps ? 1 : 0, minimumShareBalance: input.dividendBps ? parseUnits(input.dividendMinimumTokens, 18) : 0n };
}

/** Bounded local mining; confirm the salt derivation against the Portal first. */
export async function mineHook(creator: Address, initCodeHash: Hex, sampleSalt: Hex, sampleDerived: Hex, yieldWork = () => new Promise<void>(resolve => setTimeout(resolve, 0))) {
  const abiSalt = (salt: Hex) => keccak256(encodeAbiParameters(parseAbiParameters("address, bytes32"), [creator, salt]));
  const packedSalt = (salt: Hex) => keccak256(encodePacked(["address", "bytes32"], [creator, salt]));
  const derive = same(abiSalt(sampleSalt), sampleDerived) ? abiSalt : same(packedSalt(sampleSalt), sampleDerived) ? packedSalt : null;
  if (!derive) throw new LaunchError("PORTAL_CHANGED", "Portal salt derivation needs review.");
  const start = BigInt(sampleSalt);
  for (let i = 0; i < 262_144; i++) {
    const salt = toHex((start + BigInt(i)) % (1n << 256n), { size: 32 });
    const address = getCreate2Address({ from: LAUNCH_PORTAL, salt: derive(salt), bytecodeHash: initCodeHash });
    if ((BigInt(address) & 0x3fffn) === 0x2044n) return { salt, address };
    if (i && i % 1024 === 0) await yieldWork();
  }
  throw new LaunchError("MINING_LIMIT", "Hook preparation reached its work limit.");
}

/** Read-only preparation. Missing prerequisites are reported, never submitted. */
export async function prepareLaunch(options: {
  portal?: Address;
  identity: LaunchIdentity; input: LaunchInput; tokenSalt: Hex; rpc: LaunchReadRpc; config: ArcConfig;
  reservedWei: bigint; activeTransaction: boolean; now?: number; image?: LaunchImageEvidence; frozenQuote?: LaunchQuote;
  preferUsdcAuthorization?:boolean;usdcAuthorization?:Hex;authorizationDeadline?:number;
  verifiedHook?: Pick<LaunchPreview, "creator" | "tokenSalt" | "hookSalt" | "hookInitCodeHash" | "predictedHook" | "portalEconomics" | "portal9">;
}): Promise<LaunchPreview> {
  if(options.portal?.toLowerCase()===PORTAL9.toLowerCase()||!options.portal&&options.input.portalVersion===9)return preparePortal9(options);
  if(!options.portal || options.portal.toLowerCase()===PORTAL8.toLowerCase())return preparePortal8(options);
  if(options.portal.toLowerCase()!==LAUNCH_PORTAL.toLowerCase())throw new LaunchError('PORTAL_CHANGED','Unknown launch portal.');
  const { identity, config, tokenSalt } = options, input = parseStoredLaunchInput(options.input);
  const rpc=launchReadCache(options.rpc);
  if (!hash.test(tokenSalt) || options.reservedWei < 0n) throw new LaunchError("INVALID_DRAFT", "Invalid launch draft.");
  if (options.activeTransaction) throw new LaunchError("WALLET_BUSY", "A wallet transaction is pending.");

  let head = await checkArcRpc(rpc, config, options.now);
  let quote = options.frozenQuote ?? await launchQuote(input.pairToken, parseUnits(input.devBuyUSDC,6), rpc, head.number);
  assertLaunchQuote(input.pairToken, parseUnits(input.devBuyUSDC, 6), quote);
  const read = async <T>(address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []): Promise<T> => {
    const data = encodeFunctionData({ abi, functionName, args });
    const raw = await rpc.call({ from: identity.address, to: address, value: 0n, data }, head.number);
    return decodeFunctionResult({ abi, functionName, data: raw }) as T;
  };
  const code = await rpc.code(LAUNCH_PORTAL, head.number);
  if (!code || !same(keccak256(code), LAUNCH_PORTAL_CODE_HASH)) throw new LaunchError("PORTAL_CHANGED", "Launch contract needs review.");
  const reviewedHookStore = await verifyLaunchHookStore(rpc,head.number);
  const registry = await read<Address>(LAUNCH_PORTAL,portalAbi,'registry');
  if(!same(registry,LAUNCH_REGISTRY))throw new LaunchError('PORTAL_CHANGED','Launch payout registry changed.');
  const checkPayout = async () => {
    const payout = await read<Address>(registry,portalAbi,'payoutAssetFor',[quote.address]);
    if(!same(payout,quote.address))throw new LaunchError('PAYOUT_CHANGED','This paired asset now converts rewards to another currency. Prepare only supported quote-currency payouts.');
  };
  await checkPayout();
  const [words, quoteApproved, balance, nonce, pendingNonce, fees, impls] = await Promise.all([
    read<bigint>(LAUNCH_PORTAL, portalAbi, "LAUNCH_STRUCT_WORDS"), read<boolean>(LAUNCH_PORTAL, portalAbi, "quoteApproved", [quote.address]),
    rpc.balance(identity.address, head.number), rpc.nonce(identity.address, false), rpc.nonce(identity.address, true), rpc.fees(),
    Promise.all(Object.entries(reviewedImplementations).map(async ([name, expected]) => {
      const address = await read<Address>(LAUNCH_PORTAL, portalAbi, name);
      if (!same(address, expected)) throw new LaunchError("POINTER_CHANGED", "Launch implementation changed. Review is required.");
      return address;
    })),
  ]);
  if (words !== 11n || !quoteApproved) throw new LaunchError("PORTAL_CHANGED", "Launch contract or quote asset changed.");
  if (nonce !== pendingNonce) throw new LaunchError("WALLET_BUSY", "A wallet transaction is pending.");
  if (fees.maxFeePerGas <= 0n || fees.maxFeePerGas > config.maxFeePerGas || fees.maxPriorityFeePerGas < 0n || fees.maxPriorityFeePerGas > fees.maxFeePerGas)
    throw new LaunchError("GAS_LIMIT", "Launch gas estimate exceeds the configured limit.");
  let available = balance - options.reservedWei, devBuy = BigInt(quote.devBuy), devBuyWei = input.pairToken === "USDC" ? devBuy * 10n ** 12n : 0n;
  if (available <= devBuyWei) throw new LaunchError("BALANCE", "Not enough USDC for the dev buy and gas.");
  if (input.pairToken !== "USDC" && await rpc.tokenBalance(quote.address, identity.address, head.number) < devBuy)
    throw new LaunchError("BALANCE", `Not enough ${input.pairToken} for the creator buy. Fund this wallet with the paired asset first.`);
  const rewardConfig = await read<Address>(impls[0], configAbi, "launchConfig");
  if (!same(rewardConfig, LAUNCH_REWARD_CONFIG)) throw new LaunchError("PORTAL_CHANGED", "Reward configuration needs review.");
  const [initialReward, initialAllowance, predictedSplitter] = await Promise.all([
    read<readonly [number, bigint]>(rewardConfig, configAbi, "configFor", [identity.address]),
    read<bigint>(quote.address, approvalAbi, "allowance", [identity.address, LAUNCH_PORTAL]),
    read<Address>(LAUNCH_PORTAL, portalAbi, "predictSplitter", [identity.address, tokenSalt]),
  ]);
  let currentReward=initialReward,allowance=initialAllowance;
  if (currentReward[0] !== 0 && currentReward[0] !== 1) throw new LaunchError("REWARD_MODE", "Creator reward mode needs review.");
  const hookInitCodeHash = await read<Hex>(LAUNCH_PORTAL, portalAbi, "hookInitCodeHash", [predictedSplitter, input.buyTaxBps, input.sellTaxBps, quote.address]);
  const saltSample = await read<Hex>(LAUNCH_PORTAL, portalAbi, "hookCreate2Salt", [identity.address, tokenSalt]);
  const saved = options.verifiedHook;
  // Reuse only the salt; live Portal prediction and code checks below remain mandatory.
  const mined = saved && same(saved.creator, identity.address) && same(saved.tokenSalt, tokenSalt) && same(saved.hookInitCodeHash, hookInitCodeHash)
    ? { salt: saved.hookSalt, address: saved.predictedHook }
    : await mineHook(identity.address, hookInitCodeHash, tokenSalt, saltSample);
  const [predictedHook, mask, valid] = await read<readonly [Address, bigint, boolean]>(LAUNCH_PORTAL, portalAbi, "predictHook", [identity.address, tokenSalt, mined.salt, input.buyTaxBps, input.sellTaxBps, quote.address]);
  if (!valid || mask !== 0x2044n || !same(predictedHook, mined.address)) throw new LaunchError("PREDICTION", "Hook prediction could not be verified.");
  const predictedToken = await read<Address>(LAUNCH_PORTAL, portalAbi, "predictToken", [identity.address, tokenSalt, predictedHook, quote.address]);
  for (const address of [predictedToken, predictedHook, predictedSplitter]) {
    const deployed = await rpc.code(address, head.number);
    if (deployed && deployed !== "0x") throw new LaunchError("ALREADY_DEPLOYED", "This draft already has deployed contracts. Reconcile its launch first.");
  }
  // Mining and remote discovery can be slow. Refresh prices, balances and setup
  // at a new block before producing the calls that the user actually reviews.
  if(options.now===undefined){
    head=await checkArcRpc(rpc,config);
    if(!same(await verifyLaunchHookStore(rpc,head.number),reviewedHookStore))throw new LaunchError("HOOK_CHANGED","Launch hook changed during preparation.");
    for(const [name,expected] of Object.entries(reviewedImplementations))if(!same(await read<Address>(LAUNCH_PORTAL,portalAbi,name),expected))
      throw new LaunchError("POINTER_CHANGED","Launch implementation changed during preparation.");
    quote=options.frozenQuote??await launchQuote(input.pairToken,parseUnits(input.devBuyUSDC,6),rpc,head.number);
    devBuy=BigInt(quote.devBuy);devBuyWei=input.pairToken==="USDC"?devBuy*10n**12n:0n;
    available=(await rpc.balance(identity.address,head.number))-options.reservedWei;
    [currentReward,allowance]=await Promise.all([read<readonly [number,bigint]>(rewardConfig,configAbi,"configFor",[identity.address]),read<bigint>(quote.address,approvalAbi,"allowance",[identity.address,LAUNCH_PORTAL])]);
    if(input.pairToken!=="USDC"&&await rpc.tokenBalance(quote.address,identity.address,head.number)<devBuy)throw new LaunchError("BALANCE", "Not enough paired tokens for the creator buy.");
    if(await rpc.nonce(identity.address,true)!==nonce)throw new LaunchError("WALLET_BUSY","Wallet nonce changed. Prepare again.");
    await checkPayout();
    if(!await read<boolean>(LAUNCH_PORTAL,portalAbi,"quoteApproved",[quote.address]))throw new LaunchError("QUOTE_ASSET","Paired asset is no longer approved.");
  }
  const target = rewardTarget(input), steps: LaunchStep[] = [];
  const add = (kind: LaunchStep["kind"], to: Address, data: Hex) => steps.push({ kind, call: { from: identity.address, to, data, value: 0n }, gas: null, gasWei: null });
  if (currentReward[0] !== target.mode || currentReward[1] !== target.minimumShareBalance)
    add("rewards", rewardConfig, encodeFunctionData({ abi: configAbi, functionName: "setConfig", args: [target] }));
  if (allowance < devBuy) add("approval", quote.address, encodeFunctionData({ abi: approvalAbi, functionName: "approve", args: [LAUNCH_PORTAL, devBuy] }));
  add("launch", LAUNCH_PORTAL, encodeLaunch(input, tokenSalt, mined.salt, quote));
  const setup = steps.length > 1;
  let gasWei = 0n;
  for (const step of steps) {
    if (step.kind === "launch" && setup) continue; // Never claim a simulation passed with unmet prerequisites.
    let raw: Hex, estimate: bigint;
    try {
      raw = await rpc.call(step.call, head.number);
      estimate = await rpc.estimateGas(step.call, head.number);
    } catch (error) {
      if (tradeSimulationFailure(error)) throw new LaunchError("SIMULATION_REVERTED", `${step.kind === "launch" ? "Launch" : step.kind === "approval" ? "Creator-buy approval" : "Reward setup"} simulation was rejected by the contract. Review a new draft before continuing.`);
      throw error; // Provider outages are retryable, not evidence of a contract rejection.
    }
    if (step.kind === "approval" && !decodeFunctionResult({ abi: approvalAbi, functionName: "approve", data: raw }))
      throw new LaunchError("APPROVAL", "USDC approval simulation failed.");
    if (step.kind === "launch" && !same(decodeFunctionResult({ abi: portalAbi, functionName: "launch", data: raw }), predictedToken))
      throw new LaunchError("PREDICTION", "Launch simulation returned a different token.");
    const gas = (estimate * 120n + 99n) / 100n;
    if (estimate <= 0n || gas > (step.kind === "launch" ? LAUNCH_MAX_GAS : config.maxGas)) throw new LaunchError("GAS_LIMIT", "Launch gas estimate exceeds the configured limit.");
    const cost = gas * fees.maxFeePerGas;
    step.estimatedGas = estimate.toString(); step.gas = gas.toString(); step.gasWei = cost.toString(); gasWei += cost;
  }
  if (gasWei > LAUNCH_TOTAL_GAS_WEI) throw new LaunchError("GAS_LIMIT", "Launch gas estimate exceeds 0.5 USDC.");
  // Before approvals/configuration, keep enough funding for deployment too.
  // Its gas cannot be measured until setup is present; use the deployment gas
  // ceiling at the checked fee, bounded by the authorized total allowance.
  const provisionalGas = gasWei + LAUNCH_MAX_GAS * fees.maxFeePerGas;
  const fundingGas = setup ? (provisionalGas < LAUNCH_TOTAL_GAS_WEI ? provisionalGas : LAUNCH_TOTAL_GAS_WEI) : gasWei;
  if (available < devBuyWei + fundingGas) throw new LaunchError("BALANCE", setup
    ? "Not enough USDC for the creator buy, setup and launch gas buffer. Add funds before starting setup."
    : "Not enough USDC for the dev buy and gas.");
  if (!same((await rpc.block(head.number)).hash, head.hash)) throw new LaunchError("BLOCK_CHANGED", "Arc block changed. Prepare again.");
  if(options.now===undefined && Date.now()-Number(head.timestamp)*1000>config.maxHeadAgeSeconds*1000)throw new LaunchError("STALE_SIMULATION","Network checks took too long. Prepare again for a fresh simulation.");
  const createdAt = options.now ?? Date.now();
  return { version: 1, executionEnabled: false, fingerprint: launchFingerprint(identity, input), creator: getAddress(identity.address), portal: LAUNCH_PORTAL,
    tokenSalt, hookSalt: mined.salt, predictedToken, predictedHook, predictedSplitter, hookInitCodeHash, rewardConfig,
    block: head.number.toString(), blockHash: head.hash, nonce, createdAt, expiresAt: createdAt + LAUNCH_PREVIEW_MS, quote, ...(options.image ? {image: options.image} : {}),
    status: setup ? "needs_setup" : "simulated", steps, devBuyWei: devBuyWei.toString(), availableWei: available.toString(),
    ...(setup ? {setupFundingWei:(devBuyWei+fundingGas).toString()} : {}),
    gasWei: setup ? null : gasWei.toString(), requiredWei: setup ? null : (devBuyWei + gasWei).toString(),
    maxFeePerGas: fees.maxFeePerGas.toString(), maxPriorityFeePerGas: fees.maxPriorityFeePerGas.toString() };
}
