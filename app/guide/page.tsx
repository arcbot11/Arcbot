import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("/guide", "Argos Bot examples for buying, selling, swapping, and sending Arc tokens.");
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { OpenWalletLink } from "@/components/OpenWalletLink";
import Link from 'next/link';

const examples = [
  ["Buy", "Buy $25 of TOKEN", "Buy 25 USDC of TOKEN", "Specify the USDC budget or an explicit amount of the spending asset."],
  ["Sell", "Sell $25 of TOKEN", "Sell 50 TOKEN", "Sell tokens back to their pool’s paired asset."],
  ["Swap", "Swap $25 of TOKEN_A for TOKEN_B", "Swap 50 TOKEN_A for TOKEN_B", "Choose the input token, amount, and output token."],
  ["Send", "Send $25 of TOKEN to 0x…", "Send 50 TOKEN to 0x…", "Check the destination and amount."],
  ["Burn", "Burn $25 of TOKEN", "Burn 50 TOKEN", "Send tokens to the dead address. This cannot be undone."],
];

export default function Guide() {
  return <main><SiteHeader /><section className="arc-container arc-guide">
    <p className="arc-kicker">THE FIELD GUIDE</p>
    <h1>Your Arc Chain Toolkit</h1>
    <p className="arc-intro">Buy, sell, swap and send Arc tokens through X, our Telegram bot or your web wallet. Use a ticker or contract address. New token launches start on X.</p>
    <div className="arc-command-list">{examples.map(([name, dollars, tokens, description], i) =>
      <article key={name}><span>0{i + 1}</span><h2>{name}</h2><div>
        <dl className="arc-command-examples"><dt>Dollar value</dt><dd><code>{dollars}</code></dd><dt>Token amount</dt><dd><code>{tokens}</code></dd></dl>
        <p>{description}</p>
      </div></article>
    )}</div>
    <h2>Launch on X</h2><p>Attach a static logo and post your complete request with @TheArgosBot. For example:</p>
    <p><code>@TheArgosBot launch Example ticker EX; buy and lock $25 for 30 days</code></p>
    <p>Opening purchases are optional. You can choose your trading pair, separate buy and sell taxes, reward split, full or partial developer lock, or installment vesting. Creator rewards pay your launching Argos Bot wallet. A complete command starts the launch immediately.</p>
    <p><Link href="/how-to-launch">Read the launch guide for all options and examples.</Link></p>
    <h2>Token fees</h2><p><code>@TheArgosBot check fees for TICKER</code> shows available fee information. <code>@TheArgosBot claim fees for TICKER</code> claims creator fees using your linked wallet and its network gas. Include the contract address when more than one token uses the same ticker.</p>
    <OpenWalletLink className="arc-button" />
  </section><SiteFooter /></main>;
}
