// Anonymous Arc mainnet endpoints published in Arc's official RPC reference.
export const ARC_PUBLIC_RPC_URLS = [
  'https://rpc.mainnet.arc.io',
  'https://rpc.drpc.mainnet.arc.io',
  'https://rpc.blockdaemon.mainnet.arc.io',
] as const;
export type ArcPublicRpcProvider = 'circle' | 'drpc' | 'blockdaemon';
export const ARC_PUBLIC_RPC_SPACING_MS = 200;
export const ARC_PUBLIC_RPC_BATCH_SIZE = 4;

export function publicArcRpcProvider(url: string): ArcPublicRpcProvider | undefined {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.port) return;
  if (parsed.pathname !== '/' && parsed.pathname !== '') return;
  switch (parsed.hostname) {
    case 'rpc.mainnet.arc.io': return 'circle';
    case 'rpc.drpc.mainnet.arc.io': return 'drpc';
    case 'rpc.blockdaemon.mainnet.arc.io': return 'blockdaemon';
  }
}

export function quickNodeEndpoint(url: string): boolean {
  const host = new URL(url).hostname.toLowerCase();
  return host === 'quiknode.pro' || host.endsWith('.quiknode.pro') ||
    host === 'quicknode.com' || host.endsWith('.quicknode.com') ||
    host === 'rpc.quicknode.mainnet.arc.io' || host === 'rpc.quicknode.testnet.arc.io';
}
