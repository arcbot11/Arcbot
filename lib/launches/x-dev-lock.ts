import {LaunchError} from './policy';
import {launchOperativeText,withoutLaunchIdentifiers,maskLaunchSpan,maskLaunchClause} from './x-source';
import {launchAdvancedFunding,launchSnipeSettings,launchMoney} from './x-settings';
const amount='(?:[0-9][0-9,]*(?:\\.[0-9]{1,6})?|\\.[0-9]{1,6})';
/** Only direct operative text can authorize a purchase or an irreversible lock. */
export function launchBuyAndLock(text:string){
 const advanced=launchAdvancedFunding(launchSnipeSettings(text).source);
 if(advanced)return advanced.devLock?{...advanced,devLock:advanced.devLock}:null;
 const source=withoutLaunchIdentifiers(text);
 const markers=[...source.matchAll(/\bbuy\s+and\s+lock\b/gi)];
 if(!markers.length){if(/\block\s+(?:for|all|it|them|these|the\b|my\b|forever|permanent|\$|\d)|\b(?:vesting|vest)\b/i.test(source))throw new LaunchError('DEV_LOCK','Use “buy and lock $100 for 30 days” to lock your launch purchase.');return null;}
 if(markers.length!==1||/\b(?:not|never|dont|don't|without|instead|unless|if)\b/i.test(source.slice(Math.max(0,markers[0].index!-35),markers[0].index!)))throw new LaunchError('DEV_LOCK','State one explicit buy-and-lock instruction.');
 const pattern=new RegExp('\\bbuy\\s+and\\s+lock\\s+(?:\\$('+amount+')|('+amount+')\\s+USDC)\\s+for\\s+(\\d+)\\s+(days?|weeks?|months?|years?)\\b','i');
 const m=pattern.exec(source);
 if(!m||m.index!==markers[0].index)throw new LaunchError('DEV_LOCK','Specify an amount and duration, for example: buy and lock $100 for 30 days.');
 const value=launchMoney(m[1]??m[2]);
 const unit=m[4].toLowerCase(),days=Number(m[3])*(unit.startsWith('week')?7:unit.startsWith('month')?30:unit.startsWith('year')?365:1);
 if(!Number.isSafeInteger(days)||days<7||days>1825||!/^\d+(?:\.\d{1,6})?$/.test(value)||Number(value)<=0)throw new LaunchError('DEV_LOCK','Lock a positive purchase for 7 to 1,825 days. Months mean 30 days; years mean 365 days.');
 const remainder=source.slice(m.index+m[0].length);
 const other=source.slice(0,m.index)+remainder;
 if(/\b(?:make\s+(?:that|it)|actually|correction|change|replace|rather|instead|except)\b|\b(?:days?|weeks?|months?|years?)\b/i.test(remainder)
   || /\b\d+(?:\.\d+)?\s*(?:days?|weeks?|months?|years?)\b|\$\s*\d|\b\d+(?:\.\d+)?\s+USDC\b/i.test(other))throw new LaunchError('DEV_LOCK','Specify one purchase amount and one lock duration, without corrections or alternatives.');
 if(/\b(?:dev(?:eloper)?\s*buy|initial\s+buy|opening\s+buy|buy\s+\$)\b/i.test(other))throw new LaunchError('DEV_BUY','Specify one opening purchase, using the buy-and-lock amount.');
 if(/\b(?:lock|vesting|vest|unlock|permanent|forever|if|unless|provided|maybe|beneficiary|recipient)\b|\b(?:to|for)\s+(?:@|0x)|\b(?:or|instead)\b/i.test(remainder))throw new LaunchError('DEV_LOCK','Use one fixed lock duration with your own wallet as beneficiary.');
 return {amount:value,devLock:{lockBps:10000,firstUnlockAfter:days*86400,interval:0,count:1},index:m.index,end:m.index+m[0].length};
}
export function launchTaxesFromX(text:string){
 const source=launchOperativeText(text);
 const rates=(side:string)=>[...source.matchAll(new RegExp('\\b'+side+'\\s+tax\\s*(?::|=|is)?\\s*(\\d+(?:\\.\\d{1,2})?)\\s*%','gi'))];
 const result:{buyTaxBps:number;sellTaxBps:number}={buyTaxBps:100,sellTaxBps:100};
 for(const side of ['buy','sell'] as const){const m=rates(side);if(m.length>1||new RegExp('\\b'+side+'\\s+tax\\b','i').test(source)&&m.length!==1)throw new LaunchError('TAX','Specify one percentage tax rate per side.');if(m[0]){const n=Math.round(Number(m[0][1])*100);if(n<100||n>1000)throw new LaunchError('TAX','Buy and sell taxes must be between 1% and 10%.');result[side==='buy'?'buyTaxBps':'sellTaxBps']=n;}}
 return result;
}
/** Mask only validated funding/tax clauses, retaining original source offsets. */
export function withoutLaunchFundingSettings(text:string){
 const snipe=launchSnipeSettings(text);text=snipe.source;
 const lock=launchAdvancedFunding(text)??launchBuyAndLock(text),source=launchOperativeText(text);
 launchTaxesFromX(text);
 const prefix=lock?/\b(?:dev(?:eloper)?|initial|opening)\s+$/i.exec(source.slice(0,lock.index)):null;
 let result=lock?maskLaunchSpan(text,prefix?.index??lock.index,lock.end):text;
 for(const rate of source.matchAll(/\b(?:buy|sell)\s+tax\s*(?::|=|is)?\s*\d+(?:\.\d{1,2})?\s*%/gi))result=maskLaunchClause(result,rate.index!,rate.index!+rate[0].length);
 return result;
}
