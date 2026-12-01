import { internalAction } from "./_generated/server";
import { encodeFunctionData, parseAbi } from "viem";
import { arcConfigFromEnv } from '../lib/arc/config';
import { createArcRpc, checkArcRpc } from '../lib/arc/rpc';
import { publicArcRpcProvider, quickNodeEndpoint } from '../lib/arc/rpc-providers';

// Admin-only deployment smoke test. Exercises the real public-provider limiter
// and production transport without accessing signing credentials or submitting.
export const probePublicPool = internalAction({ args: {}, handler: async () => {
  const config = arcConfigFromEnv();
  const rpc = createArcRpc(config);
  const head = await checkArcRpc(rpc, config);
  const token = '0x3600000000000000000000000000000000000000';
  const owner = '0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4';
  const [decimals, balance, fees] = await Promise.all([
    rpc.decimals(token, head.number), rpc.balance(owner, head.number), rpc.fees(),
  ]);
  const all = [config.rpcUrl, ...config.rpcFallbackUrls, ...config.readOnlyRpcUrls];
  return { checkedAt: new Date().toISOString(), chainId: 5042,
    block: head.number.toString(), blockHash: head.hash,
    primary: publicArcRpcProvider(config.rpcUrl) ?? 'custom',
    writeFallbacks: config.rpcFallbackUrls.map(url => publicArcRpcProvider(url) ?? 'custom'),
    readOnlyFallbacks: config.readOnlyRpcUrls.map(url => publicArcRpcProvider(url) ?? 'custom'),
    quickNodeConfigured: all.some(quickNodeEndpoint), usdcDecimals: decimals,
    balanceRead: balance >= 0n, feeRead: fees.maxFeePerGas > 0n,
  };
}});

// Admin-only, fixed destinations and methods. Never signs or submits a valid transaction.
export const probe = internalAction({
  args: {},
  handler: async () => {
    const rows = [];
    const from = "0x96145386E08123F311EBe5c3548EBe706f0d85Dc";
    const to = "0x7d381D70e3Cc6532Fd5546e5439bC3D5CeCD28DC";
    const usdc = "0x3600000000000000000000000000000000000000";
    const abi = parseAbi(["function transfer(address,uint256) returns(bool)", "function approve(address,uint256) returns(bool)"]);
    const native = { from, to, value: "0xde0b6b3a7640000" }; // $1, simulation only.
    const erc20 = { from, to: usdc, data: encodeFunctionData({ abi, functionName: "transfer", args: [to, 1000000n] }) };
    for (const endpoint of ["https://rpc.arc-scan.org", "https://arguspad.io/api/rpc", ...(process.env.ARC_INFURA_RPC_URL ? [process.env.ARC_INFURA_RPC_URL] : [])]) {
      const endpointLabel = endpoint.includes("infura.io") ? "Infura Arc mainnet (key redacted)" : endpoint;
      for (const [method, params] of [
        ["eth_chainId", []],
        ["eth_getBlockByNumber", ["latest", false]],
        ["eth_getBalance", ["0x96145386E08123F311EBe5c3548EBe706f0d85Dc", "latest"]],
        ["eth_getBlockByNumber", ["finalized", false]],
        ["eth_getBlockByNumber", ["0x1199e0e", false]],
        ["eth_getTransactionCount", [from, "pending"]],
        ["eth_gasPrice", []],
        ["eth_maxPriorityFeePerGas", []],
        ["eth_feeHistory", ["0x2", "latest", [50]]],
        ["eth_call", [native, "latest"]],
        ["eth_estimateGas", [native]],
        ["eth_call", [erc20, "latest"]],
        ["eth_estimateGas", [erc20]],
        ["eth_call", [{ from, to: usdc, data: encodeFunctionData({ abi, functionName: "approve", args: [to, 1000000n] }) }, "latest"]],
        ["debug_traceCall", [native, "latest", { tracer: "prestateTracer", tracerConfig: { diffMode: true } }]],
        ["eth_sendRawTransaction", ["0x"]],
      ] as const) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const response = await fetch(endpoint, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: controller.signal,
          });
          const body = await response.json();
          rows.push({ endpoint: endpointLabel, method, params, http: response.status, ...body.error ? { error: { code: body.error.code, message: endpoint.includes("infura.io") ? "Provider rejected request (details suppressed)" : body.error.message } } : {
            result: method === "eth_getBlockByNumber" && body.result ? {
              number: body.result.number, hash: body.result.hash, timestamp: body.result.timestamp,
              ageSeconds: Math.floor(Date.now() / 1000) - Number(body.result.timestamp),
            } : body.result ?? null,
          } });
        } catch (error) {
          rows.push({ endpoint: endpointLabel, method, error: "RPC connection unavailable" });
        } finally { clearTimeout(timer); }
      }
    }
    return { checkedAt: new Date().toISOString(), location: "Convex", rows };
  },
});
