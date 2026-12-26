# X launch workflow fixes — 26 December 2026

This release addresses the comprehensive X launch audit. It introduces no new token launch or operator financial transaction. Public X intake still depends on the operator restoring X API credits; the release does not buy credits or publish an X post.

## Changes

* Ordinary opening-buy amounts now come from deterministic parsing of the original post. Model omissions, tax numbers, ambiguous duplicate buys, arithmetic/ranges and quoted descriptions cannot supply an unintended purchase amount.
* Intake requests and uses full long-post text and its matching URL entities. Incomplete source data is not admitted. Old posts cannot gain a fresh execution window when an outage ends.
* Edited versions share one original post identity and creation time. Atomic reservation also checks historical post IDs for pre-existing interactions, preventing an edit from creating another launch request.
* Original post time is preserved into wallet authorization and launch acceptance. Existing accepted/signed transactions retain their independent journal recovery; no uncertain attempt is recreated.
* Portal 9 fee reports use its verified escrow, quote accessor, single-wallet payout configuration and ERC-6909 claim inventory. Trade taxes are indexed from the bound hook's fee event, excluding the separate opening surcharge and avoiding double-counting claims and balances.
* The active social fee route now serves read-only reports and creator claims from the authenticated user's wallet. Claims use that wallet's network gas. Previously saved sponsored work remains recoverable; the separately gated paid and sponsored service is not enabled by this release.
* Confirmed launches expose separate pending, published and failed metadata status. An authenticated metadata-only retry cannot reset financial steps or create another token. Tracking continues while metadata is pending; replies link to the saved launch status.
* The web wallet provides developer lock discovery and explicit release of currently vested tokens. The beneficiary, pinned vault, exact call, pre-signing state and receipt are verified. Retries recover the same saved transaction. Future installments cannot be released early; the wallet pays gas.
* The integration canary is permanently excluded from public discovery. A narrowly scoped cleanup removes its website/index records while retaining its financial launch and transaction history. No on-chain contract or lock is removed.
* Launch help, Telegram fee instructions and the website explain the current features, supported pairs, funding, locks/vesting, claim gas and metadata repair. Operator credentials, billing details and recovery internals are not included in product copy.

## Feature boundaries

New launches remain X-only. Creator payouts remain assigned to the initiating Argos Bot wallet. External or multiwallet creator payouts, independent website/Telegram launch creation, automatic basket funding, gasless launches and takeover administration remain outside the authorized launch scope. Mature developer tokens can be released through the web wallet; this release does not introduce an automatic release scheduler or an X lock-release command.

## Verification

Validation uses local mocked tests, TypeScript checks, a production build and read-only chain/backend checks. No fresh financial or outbound X canary is performed. The pre-existing Portal 9 canary was used only as a read-only fee-report fixture before its discovery removal.

The new fee adapter successfully identified Portal 9 and read a receipt-independent current creator entitlement at a pinned observation block. This is evidence of a working read path, not a claim transaction or a guarantee of future fee amounts.

The focused release tests cover source funding, post age/edit identity, metadata retry, Portal 9 reports and claim calls, vesting beneficiary/call/receipt validation, durable release recovery and scoped canary index removal. The broader comparison retains the recorded legacy parser/publication fixture failures; they are not represented as new financial regressions or as a completely green repository.

Deployment and cleanup receipts are retained separately with the local validation results. The production application and backend are deployed together with new launch admission paused during the transition, then admission is restored after verification. X polling cannot complete until API credits are restored; its cursor and original-post freshness checks prevent stale posts from becoming new financial instructions.
