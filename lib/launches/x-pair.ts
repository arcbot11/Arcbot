import { LaunchError } from "./policy";
import {launchOperativeText} from './x-source';
export const LAUNCH_PAIRS = {
  'BUSDC-EURC':{address:'0x3eeb213bf2258dffa7e9ba4d8f65238efd777fc3',decimals:18},
  'BUSDC-ARGUS':{address:'0x80731d1f2933469016ddf8d61af15d49e3cd2f93',decimals:18},
  USDC: { address: "0x3600000000000000000000000000000000000000", decimals: 6 },
  ARGUS: { address: "0xece5ca8bf9220718e5727754026757512212cb3c", decimals: 18 },
  ARCASH: { address: "0x0bffa97f774824e9da843699aedd2835cb1b8022", decimals: 18 },
  EURC: { address: "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", decimals: 6 },
  CIRBTC: { address: "0x171a4217b86a807a64eb94757db6849fb4bdbaa0", decimals: 8 },
  WETH: { address: "0x128cc466b61f542da60c70e3aa11c10e19b84edb", decimals: 18 },
  XAUM: { address: "0x178b01f61cbea1d2a5581fe1621be607835ec349", decimals: 18 },
} as const;
export const LAUNCH_PAIR_SYMBOLS = ["USDC", "ARGUS", "ARCASH", "EURC", "CIRBTC", "WETH", "XAUM",'BUSDC-EURC','BUSDC-ARGUS'] as const;
export type LaunchPair = keyof typeof LAUNCH_PAIRS;
export function launchPair(value: string): LaunchPair {
  const symbol = value.trim().replace(/^\$/, "").toUpperCase();
  const pair = Object.entries(LAUNCH_PAIRS).find(([key, item]) => key === symbol || item.address === value.toLowerCase());
  if (!pair) throw new LaunchError("QUOTE_ASSET", "Paired asset not supported");
  return pair[0] as LaunchPair;
}
/** Pair instructions must come from the post, not model output or quoted metadata. */
export function launchPairFromXText(text: string): LaunchPair {
  const source=launchOperativeText(text);
  const matches = [...source.matchAll(/\b(?:pair(?:ed|ing)?(?:\s+(?:it|the\s+token))?(?:\s+(?:with|against|to))?|quote\s+(?:asset|token))\s*(?::|=|is\b)?\s*\$?([A-Za-z0-9_-]+)\b|\b(?:with|against)\s+\$?([A-Za-z0-9_-]+)\s+(?:as\s+(?:the\s+)?)?pair\b/gi)];
  const pairs = matches.map(m => launchPair(m[1] ?? m[2]));
  if (new Set(pairs).size > 1 || (matches.length && /\b(?:not|never|don't|dont|instead|or)\b/i.test(source)))
    throw new LaunchError("QUOTE_ASSET", "Specify one paired asset: USDC, ARGUS, EURC, cirBTC, XAUM, bUSDC-EURC or bUSDC-ARGUS.");
  if (!matches.length && /\b(?:pair(?:ed|ing)?|quote\s+(?:asset|token))\b/i.test(source))
    throw new LaunchError("QUOTE_ASSET", "Paired asset not supported");
  return pairs[0] ?? "USDC";
}
