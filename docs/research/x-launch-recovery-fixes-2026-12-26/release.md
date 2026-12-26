# X launch wording and vesting recovery fixes — 26 December 2026

The user restored X API credits and requested the three remaining review findings be fixed and taken live. Scheduled polling was checked through existing production logs and the saved cursor, without invoking the polling action manually. The captured 34 completed polls had no errors, and the saved completion cursor was less than 30 seconds old at the initial check. The earlier credit failure is resolved for the observed reads; this does not constitute a new outbound publication test.

## Launch wording

Opening-purchase validation now excludes explicit token identifiers and allocation spans that pass the same allocation parser used for execution. Valid buyback-and-burn allocations and action-word tickers such as BUY no longer become purchase instructions. Operation classification uses the same identifier masking, so the ticker does not become a second wallet command after funding validation succeeds. A bounded plain name before an explicit ticker label is masked only when it contains no numeric or explicit purchase instruction; quoted metadata and URLs retain their existing protections.

The original post still supplies the financial amount. The fix does not accept a model-supplied purchase amount, omit numeric clauses, accept duplicate buys or relax range/alternative/correction rejection. The allocation parser also recognizes an explicit no-opening-buy instruction as the boundary after an allocation. The purchase clarification now gives both supported dollar and USDC examples and explains the zero-purchase form.

## Saved release recovery

The lock API has a session/CSRF-protected status-resolution action. It cannot sign or broadcast a transaction. A single atomic backend mutation either returns the existing exact owner/wallet/lock transaction or records a fence preventing that request ID from preparing later. Transaction preparation checks that fence before reserving funds. This closes the race between an HTTP failure and a late request preparing a transaction.

The wallet UI clears its saved attempt only after a terminal transaction result or this atomic proof of non-preparation. Signed/submitted/ambiguous-signing attempts keep their original request and recovery path. A separate Check saved release button permits status resolution without advancing a transaction. Genuine pre-preparation rejection messages now use the API error field consumed by the client. Wallet switches and component lifetimes invalidate old async UI callbacks. Refreshing availability and selecting another lock are available again after safe resolution.

## Delayed receipt reconciliation

A canonical successful release no longer has to be the first release since the pre-signing snapshot. Receipt reconciliation verifies the pinned vault code at the receipt block, the exact call/lock/beneficiary, one matching Released event, monotonic cumulative accounting, the receipt-block lock identity and release bounds, and the actual ERC-20 payment from the vault to the beneficiary. Later releases in the same block may increase the block-end total without changing this transaction's measured payment.

The runtime awaits this verifier before final settlement. Existing canonical-transaction matching, finality and gas-reservation settlement remain in place. Pre-signing entitlement checks remain strict; only already-signed receipt recovery uses the receipt-time evidence.

## Validation and deployment boundaries

Local tests cover the reported parser examples, model amount substitution, conflicting amounts, pre-journal API errors, absent-request fencing versus concurrent preparation, exact identity binding, preservation of ambiguous signatures, payment/state rejection, delayed release receipts and the actual runtime settlement adapter. The broader launch/X regression comparison has no new failures; its 108 recorded failures remain and are not presented as a fully green repository.

The release is built/typechecked before deployment. The backend is deployed before the new UI so the atomic resolver exists when the wallet starts using it. The launch gate, intake cursor and existing stopped operator rotations are not changed by deployment. Financial histories and the removed canary's permanent index exclusion remain intact.

No new token, operator transaction, paid X test or X publication is used for this release. Runtime feature readiness is supported by mocked tests, build checks and read-only production observations, not by a new mainnet launch or lock-release canary.
