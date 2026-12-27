import { LaunchError } from './policy';
import { withoutLaunchIdentifiers, maskLaunchSpan, maskLaunchClause } from './x-source';
import { withoutLaunchAllocation } from './x-allocation';
import { launchAdvancedFunding, launchMoney, launchSnipeSettings } from './x-settings';
import { launchBuyAndLock } from './x-dev-lock';

export const LAUNCH_BUY_ERROR='Use one opening purchase amount, such as “dev buy $25” or “buy 25 USDC”. For no purchase, use “no dev buy”.';
const invalid = () => new LaunchError('DEV_BUY', LAUNCH_BUY_ERROR);
const number = '(?:(?:[1-9][0-9]{0,2}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]{1,6})?|\\.[0-9]{1,6})';

/** The original post, never a model field, supplies purchase authority. */
export function launchFundingFromX(text: string) {
  const { source: cleaned } = launchSnipeSettings(text);
  const advanced = launchAdvancedFunding(cleaned) ?? launchBuyAndLock(cleaned);
  if (advanced) {
    if (/\b(?:no|zero|without(?:\s+an?)?)\s+(?:dev(?:eloper)?|initial|opening)\s+(?:buy|purchase)\b/i.test(withoutLaunchIdentifiers(cleaned))) throw invalid();
    return advanced;
  }
  let source = withoutLaunchIdentifiers(withoutLaunchAllocation(cleaned));
  const none = [...source.matchAll(/\b(?:no|zero|without(?:\s+an?)?)\s+(?:dev(?:eloper)?|initial|opening)\s+(?:buy|purchase)\b/gi)];
  for (const m of none) source = maskLaunchSpan(source, m.index!, m.index! + m[0].length);
  // Mask only complete tax declarations. A malformed declaration still fails
  // tax validation; its percentage can never become a purchase amount.
  for(const rate of [...source.matchAll(/\b(?:buy|sell)\s+tax\s*(?::|=|is)?\s*\d+(?:\.\d{1,2})?\s*%/gi)])
    source=maskLaunchClause(source,rate.index!,rate.index!+rate[0].length);
  const markers = [...source.matchAll(/\b(?:(?:dev(?:eloper)?|initial|opening)\s+(?:buy|purchase)|buy(?:\s*back)?|purchase)\b/gi)];
  if (none.length > 1 || markers.length > 1 || none.length && markers.length) throw invalid();
  if (!markers.length) return { amount: '0', index: -1, end: -1 };
  const marker = markers[0];
  const before = source.slice(Math.max(0, marker.index! - 40), marker.index!);
  if (/\b(?:not|never|dont|don't|without|instead|unless|if|maybe)\b/i.test(before)) throw invalid();
  const pattern = new RegExp('^' + marker[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(?::|=|of|is)?\\s*(?:\\$\\s*(' + number + ')(?:\\s+USDC)?|(' + number + ')\\s+USDC)(?!\\w|\\.[0-9]|,\\s*\\d)', 'i');
  const match = pattern.exec(source.slice(marker.index!));
  if (!match) throw invalid();
  const raw = match[1] ?? match[2];
  const amount = /^0+(?:\.0+)?$/.test(raw) ? '0' : launchMoney(raw);
  const end = marker.index! + match[0].length;
  const tail = source.slice(end);
  // Only a purchase of this new token belongs to the launch. A separate trade
  // such as "buy $25 of ARGOS" must never be masked as an opening purchase.
  const afterPurchase = tail.replace(/^\s+(?:worth\s+)?of\s+(?:it|this\s+token|the\s+new\s+token)\b/i, '')
    .replace(/^\s+please\b/i, '');
  if (!/^[\s.!?,;|]*(?:@TheArgosBot\b[\s.!?,;|]*)?$/i.test(afterPurchase)
    && !/^[\s.!?,;|]*(?:(?:and|with)\s+)?(?:description|desc|website|site|twitter|telegram|image|logo|pair(?:ed|ing)?|quote\s+(?:asset|token)|x\s+@)\b/i.test(afterPurchase)) throw invalid();
  if (/^\s*(?:%|ETH\b|ARGUS\b|or\b|to\s+\$?\d|instead\b)/i.test(tail)
    || /^\s*(?:[-–—/+*]|plus\b|minus\b)\s*\$?\s*\d/i.test(tail)
    || /\b(?:actually|correction|make\s+(?:that|it)|instead|rather|unless|provided|if)\b/i.test(tail)
    || /\$\s*\d|\b\d+(?:\.\d+)?\s+USDC\b/i.test(maskLaunchSpan(source,marker.index!,end))) throw invalid();
  return { amount, index: marker.index!, end };
}
