// Public RPC capability checks only. No credentials, signing or valid broadcasts.
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodeFunctionData, parseAbi } from 'viem';

const providers = [
  ['circle', 'https://rpc.mainnet.arc.io'],
  ['drpc', 'https://rpc.drpc.mainnet.arc.io'],
  ['blockdaemon', 'https://rpc.blockdaemon.mainnet.arc.io'],
];
const checkpoint = { number: '0x' + (21065497n).toString(16), hash: '0xdba68d53cfd9677309247a79359fe7d01599447d69f84f69a958bc179a6cdf07' };
const owner = '0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4';
const token = '0xece5ca8bf9220718e5727754026757512212cb3c';
const usdc = '0x3600000000000000000000000000000000000000';
const abi = parseAbi(['function balanceOf(address) view returns(uint256)', 'function approve(address,uint256) returns(bool)']);
const call = { from: owner, to: usdc, data: encodeFunctionData({ abi, functionName: 'approve', args: ['0x1111111111111111111111111111111111111111', 1n] }) };
const tx = '0x82b50bc21d0981095b46a912fb549293c8cab1713b76b7621dfe46a6a45f3ba6';
const results = await Promise.all(providers.map(async ([provider, url]) => {
  let id = 0;
  const rows = [];
  let block;
  async function probe(label, method, params, expected) {
    const start = Date.now();
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(12000) });
      const body = await response.json();
      const ok = response.ok && (expected ? expected(body) : !body.error && body.result !== null && body.result !== undefined);
      rows.push({ label, method, http: response.status, ok, ms: Date.now() - start,
        ...(body.error ? { errorCode: body.error.code } : {}),
        ...(label === 'head' && body.result ? { block: body.result.number, hash: body.result.hash } : {}) });
      return body.result;
    } catch (error) { rows.push({ label, method, ok: false, ms: Date.now() - start, error: error.name }); }
  }
  await probe('chain', 'eth_chainId', [], b => b.result === '0x13b2');
  await probe('checkpoint', 'eth_getBlockByNumber', [checkpoint.number, false], b => b.result?.hash?.toLowerCase() === checkpoint.hash);
  block = await probe('head', 'eth_getBlockByNumber', ['latest', false]);
  if (block) {
    const at = block.number;
    for (const [label, method, params] of [
      ['balance', 'eth_getBalance', [owner, at]],
      ['nonce', 'eth_getTransactionCount', [owner, 'pending']],
      ['code', 'eth_getCode', [token, at]],
      ['token read', 'eth_call', [{ to: token, data: encodeFunctionData({ abi, functionName: 'balanceOf', args: [owner] }) }, at]],
      ['simulation', 'eth_call', [call, at]],
      ['estimate gas', 'eth_estimateGas', [call, at]],
      ['fees', 'eth_feeHistory', ['0x2', 'latest', [50]]],
      ['receipt', 'eth_getTransactionReceipt', [tx]],
      ['transaction', 'eth_getTransactionByHash', [tx]],
      ['logs', 'eth_getLogs', [{ fromBlock: at, toBlock: at, address: token }]],
      ['trace call', 'trace_call', [call, ['trace'], at]],
      ['debug trace', 'debug_traceCall', [call, at, { tracer: 'prestateTracer', tracerConfig: { diffMode: true } }]],
    ]) {
      await probe(label, method, params);
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  await probe('invalid broadcast rejected', 'eth_sendRawTransaction', ['0x'], b => !!b.error && [-32600, -32602, -32000].includes(b.error.code));
  return { provider, url, roles: provider === 'blockdaemon' ? ['read-only'] : ['read', 'broadcast', 'receipt'], rows };
}));
const report = { checkedAt: new Date().toISOString(), readOnly: true, checkpoint, results };
mkdirSync('docs/arc', { recursive: true });
writeFileSync('docs/arc/free-rpc-capabilities-2026-12-01.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (results.some(x => x.rows.some(r => !r.ok && !['trace call', 'debug trace', ...(x.provider === 'blockdaemon' ? ['receipt', 'transaction'] : [])].includes(r.label)))) process.exitCode = 1;
