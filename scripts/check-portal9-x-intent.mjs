// Live model extraction only: no X publication, wallet signature or executor.
import fs from 'node:fs/promises';
import {parseXWalletIntent} from '../convex/xWalletIntent.ts';
import {launchInputFromXCommand} from '../lib/launches/x-input.ts';
const image='https://pbs.twimg.com/profile_images/2098226697560625155/V-fOj5yJ_400x400.jpg';
const cases=[
 {name:'minimal',text:'@TheArgosBot launch Argos Integration Check ticker ARGO9CHECK',expected:{devBuyUSDC:'0'}},
 {name:'vesting',text:'@TheArgosBot launch Argos Integration Check ticker ARGO9CHECK; description: "Argos Bot Portal 9 integration canary. Test token."; buy $0.01 and vest 50% in 6 releases every 30 days starting after 30 days; website https://argosbot.io; twitter https://x.com/TheArgosBot',expected:{devBuyUSDC:'0.01',devLock:{lockBps:5000,count:6}}},
 {name:'supply-cap',text:'@TheArgosBot launch Argos Integration Check ticker ARGO9CHECK; buy 2% of supply max $100',expected:{supplyBuyBps:200,devBuyUSDC:'100'}},
 {name:'missing-cap',text:'@TheArgosBot launch Argos Integration Check ticker ARGO9CHECK; buy 2% of supply',reject:true},
];
function matches(actual,expected){return Object.entries(expected).every(([k,v])=>v&&typeof v==='object'?matches(actual?.[k]??{},v):actual?.[k]===v);}
const results=[];
for(const c of cases){try{const intent=await parseXWalletIntent(c.text,true),accepted=intent.kind==='command'&&intent.command.kind==='launch',input=accepted?launchInputFromXCommand(intent.command,c.text,image):null;
 results.push({name:c.name,passed:c.reject?!accepted:!!input&&input.name==='Argos Integration Check'&&input.symbol==='ARGO9CHECK'&&matches(input,c.expected),accepted,input,reason:!accepted&&intent.kind==='command'?intent.command.reason:undefined});
}catch(e){results.push({name:c.name,passed:!!c.reject,error:e.code??e.name});}}
const result={checkedAt:new Date().toISOString(),mode:'live model extraction only; no X publication, signer or executor',cases:results};
await fs.writeFile('docs/research/argus-launch-refresh-2026-12-26/live-x-intent.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));if(results.some(r=>!r.passed))process.exitCode=1;
