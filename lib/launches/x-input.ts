import { launchPairFromXText } from "./x-pair";
import type { WalletCommand } from "../../convex/walletCommands";
import { launchAllocationFromXText } from "./x-allocation";
import { parseNewLaunchInput as parseLaunchInput } from "./input";
import {launchBuyAndLock,launchTaxesFromX} from './x-dev-lock';
import { LaunchError } from "./policy";
import {launchOperativeText} from './x-source';
import {launchAdvancedFunding,launchSnipeSettings} from './x-settings';
import { launchFeeRecipientFromXText, withoutLaunchFeeAssignment } from "./x-fee-recipient";
import { launchFundingFromX } from './x-funding';

/** Converts already-grounded X launch metadata to the shared draft/encoding schema.
 * This function grants no execution authority and never signs or submits a launch. */
export function launchInputFromXCommand(command: Extract<WalletCommand, { kind: "launch" }>, text: string, imageURI: string) {
  const snipe=launchSnipeSettings(text),funding=launchAdvancedFunding(snipe.source),purchase=launchFundingFromX(text);
  const operative=launchOperativeText(snipe.source);
  const lock=launchBuyAndLock(text),noBuy=/\b(?:no|zero|without(?:\s+an?)?)\s+(?:dev(?:eloper)?|initial|opening)\s+buy\b/i.test(operative);
  if(noBuy&&(funding||lock||command.devBuy&&Number(command.devBuy.amount)!==0))throw new LaunchError('DEV_BUY','Opening buy instructions conflict.');
  const recipient = launchFeeRecipientFromXText(text);
  if(recipient||command.feeDestination)throw new LaunchError('FEE_RECIPIENT','Creator fees go to your own Argos Bot wallet. External recipients and multiwallet payouts are not supported for new launches.');
  const pairToken = launchPairFromXText(text);
  if (command.devBuy && command.devBuy.unit !== "usd" && !(command.devBuy.unit === "pair" && command.pairToken?.toUpperCase() === "USDC"))
    throw new LaunchError("DEV_BUY", "Specify the developer buy in USDC or dollars.");
  return parseLaunchInput({ pairToken, name: command.name, symbol: command.symbol, imageURI,
    description: command.description, website: command.website, twitter: command.twitter, telegram: command.telegram,
    devBuyUSDC:purchase.amount,...(funding?.supplyBuyBps?{supplyBuyBps:funding.supplyBuyBps}:{}),...(lock?{devLock:lock.devLock}:{}),...(snipe.addresses.length?{snipeList:snipe.addresses}:{}),...launchTaxesFromX(text), ...launchAllocationFromXText(withoutLaunchFeeAssignment(text)) });
}
