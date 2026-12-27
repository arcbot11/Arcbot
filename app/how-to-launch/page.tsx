import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { pageMetadata } from "@/lib/site-metadata";
import Link from "next/link";

export const metadata = {
  ...pageMetadata("/how-to-launch", "Launch an Arc token from X with Argus Portal 9. Choose your pair, rewards, opening buy and developer lock or vesting schedule."),
};

const parameters = [
  ["Name and ticker", "Choose a short name and a ticker of up to 16 letters or numbers. Tickers appear in uppercase. USDC cannot be used as a ticker.", "Name: Example Token · Ticker: EXAMPLE"],
  ["Image", "Attach your logo to the launch post, or include a direct X image link or an IPFS image link. We check that the image loads.", "Use a square logo that remains clear at small sizes."],
  ["Description and links", "Add a description of up to 280 characters. You can also include your website, X profile and Telegram link. These are optional; use full links starting with https://.", "Description: A community token on Arc."],
  ["Buy and sell tax", "Portal 9 defaults to 1% buy and sell tax. You can explicitly request 1% to 10% per side; there is no additional base trading fee. You cannot change the tax rates or reward split after launch.", "Buy tax: 1% · Sell tax: 1%"],
  ["Share your rewards", "Keep rewards as the creator, use them to buy and burn tokens, share them with holders, or add them to the trading pool. If you do not choose a split, your share goes to you. Any percentage you leave out also goes to you.", "50% creator, 25% dividends, 25% liquidity"],
  ["Dividends", "If you include dividends, eligible circulating holders accrue rewards under the portal rules. Dividend amounts depend on the rewards available.", "Rewards accrue to eligible holders"],
  ["Developer buy", "Opening buys are optional and default to zero. Specify a USDC amount or a dollar value in the chosen paired asset. Every launch additionally funds a roughly $0.01 seed buy and burn. Hold enough of the paired asset and Arc USDC for any launch fee and gas.", "Dev buy $25 · Buy and lock $100 for 30 days"],
  ["Supply and initial market", "Each launch creates 1 billion tokens. The starting value of the full supply is set at $2,500, with a $45,000 graduation target. Market value changes as people trade.", "Supply: 1,000,000,000 · Pair: Arc USDC"],
  ["Paired asset", "Your token trades against USDC by default. You can instead choose ARGUS, EURC, cirBTC, XAUM, bUSDC-EURC or bUSDC-ARGUS. This is what people spend to buy your token and receive when selling it. Pair admission and prices are checked on chain. Hold enough of this asset for the seed and optional opening buy.", "Pair with ARGUS · Pair with EURC · Pair with cirBTC · Pair with XAUM · Pair with bUSDC-EURC"],
  ["Creator wallet", "The wallet you launch from receives your creator rewards. Check that you are using the right wallet. Creator fees pay your Argos Bot wallet in the paired asset. External creator recipients and multiwallet payouts are not supported.", "Use the X account linked to the wallet you want to receive creator rewards."],
];
const allocations = [
  ["All to creator", "Creator 100%"],
  ["Half creator, half dividends", "Creator 50% · Dividends 50%"],
  ["Spread evenly between creator, burn, dividends and liquidity", "25% to each"],
  ["20% burn, 30% dividends", "Creator 50% · Burn 20% · Dividends 30%"],
];

export default function HowToLaunch(){
  return <main><SiteHeader/><section className="arc-container arc-guide">
    <p className="arc-kicker">Launch guide</p><h1>How to Launch</h1>
    <p className="arc-intro">Create your token on Arc. Choose a name, add your logo and decide how to share rewards.</p>
    <div className="arc-actions"><Link className="arc-text-link" href="/tokens">Explore tokens</Link></div>
    <h2>Launch on X</h2><p>Tag @TheArgosBot with your token name, ticker and logo. Add an optional opening purchase, and choose how to share rewards. Posting a complete command starts the launch from your X-linked wallet.</p>
    <p><strong>Example:</strong> @TheArgosBot launch Example Token ticker EXAMPLE. Description: A community token on Arc. Dev buy 25 USDC. Allocation: half creator, half dividends.</p>
    <p>Fund your Argos Bot wallet before posting. Have USDC ready for gas, plus the paired asset for the seed and any opening purchase. Argos Bot simulates your launch and any required approvals to calculate the total funding needed, including a gas buffer. If your balance is too low, the reply shows the required total and the amount to add. Fund the wallet and post a new launch command. Argos Bot replies with your token link after confirmation.</p>
    <p>Put all instructions in one post and attach a static logo. Use a single explicit purchase amount, or write “no dev buy”. A complete post authorizes the launch immediately. Make a new post to change a rejected request; editing an existing post does not authorize a second launch. Check your wallet activity before reposting a request that is still processing.</p>
    <div className="arc-command-list">{parameters.map(([name,description,example],i)=><article key={name}><span>{String(i+1).padStart(2,"0")}</span><h2>{name}</h2><div><p>{description}</p><p><strong>Example:</strong> {example}</p></div></article>)}</div>
    <h2>Ways to share rewards</h2>
    <p>Argus Pad takes its share first. You choose how to divide the remaining rewards. This does not add another trading tax. Use percentages or phrases such as “half” and “spread evenly.”</p>
    <div className="arc-command-list">{allocations.map(([input,result],i)=><article key={input}><span>{i+1}</span><h2>{input}</h2><div><p>{result}</p></div></article>)}</div>
    <h2>A complete example</h2>
    <p>Name: Example Token. Ticker: EXAMPLE. Image: your token logo. Description: A community token on Arc. Dev buy: 25 USDC. Allocation: half creator, half dividends.</p>
    <p>You buy 25 USDC of your new token at launch, with network fees paid separately. Buys and sells each have a 1% tax. Your reward share is split equally between you and eligible circulating holders.</p>
    <h2>Buy and lock at launch</h2><p>Example: @TheArgosBot launch Example Token ticker EXAMPLE, buy and lock $100 for 30 days. Attach your logo. All tokens received from that $100 opening purchase are locked during the launch transaction. Your Argos Bot wallet is the fixed beneficiary. Locked tokens earn no dividends, and schedules cannot be changed or cancelled.</p><p>For a partial lock, use “buy $100 and lock 50% for 30 days”. For installments, use “buy $100 and vest 50% in 6 releases every 30 days starting after 30 days”. The remaining purchase stays in your wallet. Releases must finish between 7 and 1,825 days after launch, with at most 260 releases and intervals of 1 to 365 days. The first release must be at least one day away. Months mean 30 days and years mean 365 days. There is no default lock or extra purchase.</p>
    <h2>Buy a share of the supply</h2><p>On a USDC pair, use “buy 2% of supply max $100”. You must give a maximum spend. The quoted purchase must deliver at least your requested percentage of the billion-token supply after buy tax, within that cap; otherwise the launch is refused. The cap covers the opening purchase only; the seed, any launch fee and gas are additional. Supported targets are 0.01% through 10%. You can append an explicit lock or vesting schedule to this purchase. For other paired assets, use an explicit opening-buy amount; their USD prices can change.</p>
    <h2>Snipe exemptions</h2><p>Optionally add “snipe exempt: 0xYourWalletAddress;” using complete wallet addresses, separated by commas. At most 25 distinct wallets can skip the opening surcharge; they still pay the token’s normal buy and sell taxes. Protocol contracts and zero addresses are refused. End the list with a semicolon before adding other settings.</p>
    <h2>After your launch</h2><p>Argos Bot replies with the confirmed token link and any lock details. Your token also appears on our Tokens page. Artwork, descriptions and social links are published to Argus after confirmation. If those details are still syncing, the token remains confirmed and Argos Bot retries the details separately. Your saved launch page shows the update status and lets you retry an unsuccessful artwork and links update without creating another token.</p>
    <p>As your developer tokens unlock, sign in to <Link href="/wallet#developer-locks">your wallet’s Developer locks section</Link>, choose “View my locks”, then “Release unlocked tokens”. Only vested tokens are released, always to the fixed beneficiary wallet. Your wallet pays network gas. This does not change the lock or release future installments early.</p>
    <p>To view fees, tag @TheArgosBot with “check fees for TICKER” or the token contract. “Claim fees for TICKER” claims creator fees from your linked wallet, which pays network gas. The contract pays only its registered recipients. Fee reports show token units and their observation block, not a guaranteed dollar value.</p>
  </section><SiteFooter/></main>;
}
