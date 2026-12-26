import { launchImageURI } from "./image";
import { LAUNCH_PAIR_SYMBOLS } from "./x-pair";
import { z } from "zod";
import { formatUnits, getAddress, keccak256, parseUnits, toHex, type Address } from "viem";
import { LaunchError, LAUNCH_TAX_BPS, LAUNCH_DIVIDEND_MINIMUM_TOKENS, LAUNCH_MIN_DEV_BUY_USDC } from "./policy";
import { ALLOCATION_KEYS, completeAllocation, parseAllocation, type Allocation } from "./allocation";

const cleanText = (limit: number) => z.string().transform(s => s.trim().normalize("NFC"))
  .refine(s => s.length <= limit && !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s), "Invalid text or length.");
const bps = z.number().int().min(0).max(10_000);
const decimal = (places: number) => z.string().max(80).regex(new RegExp(`^(0|[1-9][0-9]*)(\\.[0-9]{1,${places}})?$`));
const link = cleanText(100).refine(s => {
  if (!s) return true;
  try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password && !/\s/.test(s); }
  catch { return false; }
}, "Use an HTTPS link.").default("");
// Pure validation only. Preparation verifies the remote image separately.
const imageURI = z.string().transform((value, ctx) => {
  try { return launchImageURI(value); } catch { ctx.addIssue({ code: "custom", message: "Attach your logo on X, or use a direct X image link or an IPFS image link." }); return z.NEVER; }
});
const baseSchema = z.object({
  name: cleanText(32).refine(s => s.length > 0 && !/[\r\n\t]/.test(s) && new TextEncoder().encode(s).length <= 32, "Use a shorter token name. Emoji and some characters take extra space."),
  symbol: z.string().transform(s => s.trim().toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{1,10}$/))
    .refine(s => s !== "USDC", "USDC is reserved for the chain currency."),
  pairToken: z.enum(LAUNCH_PAIR_SYMBOLS).default("USDC"),
  imageURI, description: cleanText(280).default(""), website: link, twitter: link, telegram: link,
  buyTaxBps: z.literal(LAUNCH_TAX_BPS).default(LAUNCH_TAX_BPS), sellTaxBps: z.literal(LAUNCH_TAX_BPS).default(LAUNCH_TAX_BPS),
  creatorBps: bps, burnBps: bps, dividendBps: bps, liquidityBps: bps,
  devBuyUSDC: decimal(6).default("0"),
  feeDestination: z.object({
    platform: z.enum(['wallet','x','github']),
    address: z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((s,ctx) => { try { return getAddress(s); } catch { ctx.addIssue({code:'custom',message:'Invalid fee recipient address.'}); return z.NEVER; } }).refine(s => BigInt(s) !== 0n),
    userId: z.string().regex(/^[1-9][0-9]{0,76}$/).optional(),
    recipient: z.string().min(1).max(200),
  }).strict().superRefine((v,ctx) => {
    if(v.platform !== 'wallet' && !v.userId)ctx.addIssue({code:'custom',message:'Immutable fee recipient identity is required.'});
    if(v.userId && /^[1-9][0-9]{0,76}$/.test(v.userId) && BigInt(v.userId)>=2n**256n)ctx.addIssue({code:'custom',message:'Fee recipient ID exceeds the contract limit.'});
    if(v.platform==='wallet' && (v.userId || v.recipient.toLowerCase()!==v.address.toLowerCase()))ctx.addIssue({code:'custom',message:'Wallet fee recipient differs from the requested address.'});
    if(v.platform==='x' && !/^@[a-z0-9_]{1,15}$/i.test(v.recipient))ctx.addIssue({code:'custom',message:'Invalid X fee recipient.'});
    if(v.platform==='github' && !/^https:\/\/github\.com\/[a-z0-9-]+$/i.test(v.recipient))ctx.addIssue({code:'custom',message:'Invalid GitHub fee recipient.'});
  }).optional(),
  dividendMinimumTokens: z.literal(LAUNCH_DIVIDEND_MINIMUM_TOKENS,
    { errorMap: () => ({ message: "Dividend minimum is fixed at 100,000 tokens." }) }).default(LAUNCH_DIVIDEND_MINIMUM_TOKENS),
}).strict();
const schema = baseSchema.superRefine((v, ctx) => {
  if (v.creatorBps + v.burnBps + v.dividendBps + v.liquidityBps !== 10_000)
    ctx.addIssue({ code: "custom", message: "Reward allocations must total 100%." });
  const validDevBuy = /^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/.test(v.devBuyUSDC);
  if (validDevBuy && parseUnits(v.devBuyUSDC, 6) >= 2n ** 256n)
    ctx.addIssue({ code: "custom", message: "Dev buy exceeds the contract limit." });
});
const portal9Schema = baseSchema.extend({
  portalVersion: z.literal(9),
  name: cleanText(64).refine(s => s.length > 0 && !/[\r\n\t]/.test(s) && new TextEncoder().encode(s).length <= 64, 'Token names must fit 64 UTF-8 bytes.'),
  symbol: z.string().transform(s=>s.trim().toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{1,16}$/)),
  buyTaxBps: z.number().int().min(100).max(1000).default(100),
  sellTaxBps: z.number().int().min(100).max(1000).default(100),
  supplyBuyBps: z.number().int().min(1).max(1000).optional(),
  snipeList:z.array(z.string().transform((s,ctx)=>{try{return getAddress(s);}catch{ctx.addIssue({code:'custom',message:'Invalid snipe exemption address.'});return z.NEVER;}})).min(1).max(25).optional(),
  devLock: z.object({lockBps:z.number().int().min(1).max(10000),firstUnlockAfter:z.number().int().min(86400).max(157680000),interval:z.number().int().min(0).max(31536000),count:z.number().int().min(1).max(260)}).strict().optional(),
});
export type LaunchInput = Omit<z.infer<typeof schema>,'buyTaxBps'|'sellTaxBps'> & {buyTaxBps:number;sellTaxBps:number;portalVersion?:9;supplyBuyBps?:number;snipeList?:Address[];devLock?:{lockBps:number;firstUnlockAfter:number;interval:number;count:number}};
export type LaunchIdentity = { owner: string; address: Address };
/** Canonicalize immutable legacy terms without applying new admission policy. */
export function parseStoredLaunchInput(input: unknown): LaunchInput {
  let resolved = input;
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const source = input as Record<string, unknown>, { allocationText, ...rest } = source;
    if (source.portalVersion!==9 && [source.buyTaxBps, source.sellTaxBps].some(value => value !== undefined && value !== LAUNCH_TAX_BPS))
      throw new LaunchError("FIXED_TAX", "Buy and sell tax are fixed at 1% each.");
    const hasNumbers = ALLOCATION_KEYS.some(key => source[key] !== undefined);
    if (allocationText !== undefined && (typeof allocationText !== "string" || hasNumbers))
      throw new LaunchError("ALLOCATION", "Use allocation text or allocation percentages, not both.");
    const allocation = allocationText !== undefined ? parseAllocation(allocationText as string)
      : completeAllocation(Object.fromEntries(ALLOCATION_KEYS.filter(key => source[key] !== undefined).map(key => [key, source[key]])) as Partial<Allocation>);
    const { remainderToCreatorBps, ...shares } = allocation;
    void remainderToCreatorBps;
    resolved = { ...rest, ...shares };
  }
  const modern=!!resolved&&typeof resolved==='object'&&(resolved as Record<string,unknown>).portalVersion===9;
  const result = (modern?portal9Schema:schema).safeParse(resolved);
  if (!result.success) throw new LaunchError("INVALID_INPUT", result.error.issues[0]?.message ?? "Invalid launch settings.");
  const data=result.data as LaunchInput;
  if(modern){
    if(data.supplyBuyBps&&parseUnits(data.devBuyUSDC,6)===0n)throw new LaunchError('DEV_BUY','A percentage purchase requires an explicit positive maximum dollar spend.');
    if(data.supplyBuyBps&&data.pairToken!=='USDC')throw new LaunchError('DEV_BUY','Supply-percentage buys with a dollar cap require a USDC pair. Use an explicit opening-buy amount for other pairs.');
    if(data.snipeList&&(data.snipeList.some(a=>BigInt(a)===0n)||new Set(data.snipeList.map(a=>a.toLowerCase())).size!==data.snipeList.length))throw new LaunchError('SNIPE_LIST','Snipe exemption addresses must be nonzero and distinct.');
    if(parseUnits(data.devBuyUSDC,6)>=2n**256n)throw new LaunchError('DEV_BUY','Opening buy exceeds the contract limit.');
    if(data.feeDestination)throw new LaunchError('FEE_RECIPIENT','Portal 9 creator fees go only to your Argos Bot wallet. External recipients and split payouts are not supported.');
    if(data.creatorBps+data.burnBps+data.dividendBps+data.liquidityBps!==10000)throw new LaunchError('ALLOCATION','Reward allocations must total 100%.');
    if(data.devLock){const l=data.devLock,end=l.firstUnlockAfter+l.interval*(l.count-1);
      if(parseUnits(data.devBuyUSDC,6)===0n||end<604800||end>157680000||(l.count===1?l.interval!==0:l.interval<86400))throw new LaunchError('DEV_LOCK','Use a positive opening buy and a lock ending between 7 and 1,825 days.');
    }
  }
  return { ...data, devBuyUSDC: formatUnits(parseUnits(data.devBuyUSDC, 6), 6) };
}
/** New public requests explicitly carry a version; saved legacy inputs keep their original meaning. */
export function parseNewLaunchInput(input:unknown):LaunchInput {
  if(!input||typeof input!=='object'||Array.isArray(input))throw new LaunchError('INVALID_INPUT','Invalid launch settings.');
  const amount=(input as Record<string,unknown>).devBuyUSDC;
  return parseStoredLaunchInput({...input,portalVersion:9,devBuyUSDC:amount===undefined?'0':amount});
}
export function launchIdentity(owner: string, address: string): LaunchIdentity {
  if (!/^(tg:)?[0-9]{1,30}$/.test(owner)) throw new LaunchError("IDENTITY", "Wallet ownership could not be verified.");
  const normalized = getAddress(address);
  if (BigInt(normalized) === 0n) throw new LaunchError("IDENTITY", "Wallet ownership could not be verified.");
  return { owner, address: normalized };
}
/** New drafts only: omitted amounts default to the minimum; explicit lower amounts fail. */
export function parseLaunchInput(input: unknown): LaunchInput {
  const source = input && typeof input === "object" && !Array.isArray(input)
    ? { ...input, devBuyUSDC: (input as Record<string, unknown>).devBuyUSDC === undefined ? LAUNCH_MIN_DEV_BUY_USDC : (input as Record<string, unknown>).devBuyUSDC } : input;
  const parsed = parseStoredLaunchInput(source);
  if (parseUnits(parsed.devBuyUSDC, 6) < parseUnits(LAUNCH_MIN_DEV_BUY_USDC, 6))
    throw new LaunchError("DEV_BUY", "Dev buy must be at least 4.50 USDC. This is included in your dev buy, not added to it.");
  return parsed;
}
export function launchFingerprint(identity: LaunchIdentity, input: LaunchInput) {
  return keccak256(toHex(JSON.stringify({ version: 1, owner: identity.owner, creator: identity.address.toLowerCase(), input: parseStoredLaunchInput(input) })));
}
