import {getAddress,parseUnits,zeroAddress,type Address} from 'viem';
import {LaunchError} from './policy';
import {launchOperativeText,withoutLaunchIdentifiers,maskLaunchSpan} from './x-source';
export const LAUNCH_SETTINGS_ERROR='Use one explicit launch purchase and vesting schedule; percentage buys require a maximum dollar spend.';
const amount='(?:[0-9][0-9,]*(?:\\.[0-9]{1,6})?|\\.[0-9]{1,6})';
const duration='(\\d+)\\s+(days?|weeks?|months?|years?)';
const percent='(\\d+(?:\\.\\d{1,2})?)\\s*%';
export function launchMoney(value:string){
 if(!/^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d{1,6})?$|^\.\d{1,6}$/.test(value))throw new LaunchError('DEV_BUY',LAUNCH_SETTINGS_ERROR);
 const v=value.replaceAll(',','').replace(/^\./,'0.').replace(/^0+(?=\d)/,'');
 if(!/[1-9]/.test(v))throw new LaunchError('DEV_BUY',LAUNCH_SETTINGS_ERROR);return v;
}
const days=(value:string,unit:string)=>{const n=Number(value)*(/week/i.test(unit)?7:/month/i.test(unit)?30:/year/i.test(unit)?365:1);if(!Number.isSafeInteger(n))throw new LaunchError('DEV_LOCK',LAUNCH_SETTINGS_ERROR);return n;};
const bps=(value:string,max=10000)=>{const n=Number(parseUnits(value,2));if(!Number.isSafeInteger(n)||n<1||n>max)throw new LaunchError('DEV_BUY',LAUNCH_SETTINGS_ERROR);return n;};
export type LaunchFunding={amount:string;supplyBuyBps?:number;devLock?:{lockBps:number;firstUnlockAfter:number;interval:number;count:number};index:number;end:number};
/** Financial clauses are grounded in source spans, never model fields. */
export function launchAdvancedFunding(text:string):LaunchFunding|null{
 const source=withoutLaunchIdentifiers(text);
 const pct=new RegExp('\\bbuy\\s+'+percent+'\\s+of\\s+(?:the\\s+)?supply\\s+(?:max(?:imum)?|up\\s+to)\\s+\\$('+amount+')(?![\\w.,])','i').exec(source);
 const money=new RegExp('\\bbuy\\s+(?:\\$('+amount+')|('+amount+')\\s+USDC)\\s+and\\s+(?:lock|vest)\\b','i').exec(source);
 if(!pct&&!money){
  if(/\bbuy\s+[^;\r\n]{0,50}%\s+of\s+(?:the\s+)?supply\b/i.test(source))throw new LaunchError('DEV_BUY',LAUNCH_SETTINGS_ERROR);
  return null;
 }
 if(pct&&money)throw new LaunchError('DEV_BUY',LAUNCH_SETTINGS_ERROR);
 const m=pct??money!,start=m.index;
 if(/\b(?:not|never|dont|don't|without|instead|unless|if)\b/i.test(source.slice(Math.max(0,start-35),start)))throw new LaunchError('DEV_BUY',LAUNCH_SETTINGS_ERROR);
 const result:LaunchFunding={amount:launchMoney(pct?m[2]:m[1]??m[2]),...(pct?{supplyBuyBps:bps(m[1],1000)}:{}),index:start,end:start+m[0].length};
 let tail=source.slice(result.end);
 // Money's initial match consumed the lock keyword; parse it with the rest.
 if(money){result.end=source.slice(0,result.end).search(/\s+and\s+(?:lock|vest)\s*$/i);tail=source.slice(result.end);}
 const once=new RegExp('^\\s+and\\s+(?:lock|vest)\\s+'+percent+'\\s+for\\s+'+duration+'\\b','i').exec(tail);
 const tranches=new RegExp('^\\s+and\\s+vest\\s+'+percent+'\\s+in\\s+(\\d+)\\s+releases\\s+every\\s+'+duration+'\\s+starting\\s+after\\s+'+duration+'\\b','i').exec(tail);
 if(once){result.devLock={lockBps:bps(once[1]),firstUnlockAfter:days(once[2],once[3])*86400,interval:0,count:1};result.end+=once[0].length;}
 else if(tranches){result.devLock={lockBps:bps(tranches[1]),firstUnlockAfter:days(tranches[5],tranches[6])*86400,interval:days(tranches[3],tranches[4])*86400,count:Number(tranches[2])};result.end+=tranches[0].length;}
 else if(money||/^\s+and\s+(?:lock|vest)\b/i.test(tail))throw new LaunchError('DEV_LOCK',LAUNCH_SETTINGS_ERROR);
 if(result.devLock){const l=result.devLock,end=l.firstUnlockAfter+l.interval*(l.count-1);if(l.firstUnlockAfter<86400||l.count<1||l.count>260||end<604800||end>157680000||(l.count===1?l.interval!==0:l.interval<86400||l.interval>31536000))throw new LaunchError('DEV_LOCK',LAUNCH_SETTINGS_ERROR);}
 const rest=maskLaunchSpan(source,result.index,result.end);
 if(/\b(?:make\s+(?:that|it)|actually|correction|change|replace|rather|instead|except|lock|vest|vesting|unlock|forever|permanent|if|unless|provided|maybe|beneficiary|recipient)\b|\$\s*\d|\b\d+(?:\.\d+)?\s*(?:USDC|days?|weeks?|months?|years?)\b|\bbuy\s+\d+(?:\.\d+)?\s*%|\b(?:to|for)\s+(?:@|0x)/i.test(rest))throw new LaunchError('DEV_BUY',LAUNCH_SETTINGS_ERROR);
 return result;
}
/** Semicolon/newline delimit the address list so a later command cannot join it. */
export function launchSnipeSettings(text:string){
 const source=launchOperativeText(text),markers=[...source.matchAll(/\bsnipe\s+(?:exempt|allowlist)\s*:\s*/gi)];
 if(!markers.length){if(/\bsnipe\s+(?:exempt|allowlist)\b/i.test(source))throw new LaunchError('SNIPE_LIST','Use snipe exempt: 0x...; with up to 25 distinct wallet addresses.');return {addresses:[] as Address[],source:text};}
 if(markers.length!==1||/\b(?:not|no|without|never)\s*$/i.test(source.slice(0,markers[0].index)))throw new LaunchError('SNIPE_LIST','Specify one positive snipe exemption list.');
 const m=markers[0],start=m.index!,endStart=start+m[0].length,tail=source.slice(endStart),stop=tail.search(/[;\r\n]/),end=stop<0?source.length:endStart+stop;
 const parts=source.slice(endStart,end).trim().split(/[\s,]+/).filter(Boolean);
 if(!parts.length||parts.length>25)throw new LaunchError('SNIPE_LIST','Use 1 to 25 distinct wallet addresses for snipe exemptions.');
 let addresses:Address[];try{addresses=parts.map(x=>getAddress(x));}catch{throw new LaunchError('SNIPE_LIST','Snipe exemptions require valid wallet addresses, not handles or names.');}
 if(addresses.some(x=>x===zeroAddress)||new Set(addresses.map(x=>x.toLowerCase())).size!==addresses.length)throw new LaunchError('SNIPE_LIST','Snipe exemption addresses must be nonzero and distinct.');
 return {addresses,source:maskLaunchSpan(text,start,end)};
}
