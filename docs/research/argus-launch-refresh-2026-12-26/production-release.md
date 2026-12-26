# Portal 9 production release — 26 December 2026

The release supports the current Argus Portal 9 launch contract, creator fees paid to the initiating Argos Bot wallet, developer buys and full or installment vesting, admitted quote pairs, and source-grounded X command extraction. Existing accepted older launches retain their recovery path.

Artwork is checked against the accepted image hash, pinned to IPFS and checked again before financial execution. Confirmed launches publish their description and social links to Argus, verify readback, and retry metadata separately from financial transactions. Wallet identity, funding authorizations, durable transaction IDs, wallet leases, simulation, receipt verification and finality remain enforced. Replies include the verified token link and developer lock schedule.

Validation: 332 focused tests passed. The wider regression run passed 865 tests, skipped seven and retained 115 pre-existing failures; it introduced no additional failures. Five virtual launch scenarios passed in the preceding review. The final production build and type checks passed with the source fingerprint unchanged. Live checks verified the bot's X identity, four real model extraction cases, wallet ownership, Argus sign-in, image pinning and exact pinned-image bytes. No operator X post was published.

Rollout: temporarily pause new launch admission with no active launches, deploy Convex schema/functions, push the reviewed application source, verify the production deployment, then restore admission. A single durable operator canary exercises a 0.01 USDC opening buy and partial developer vesting, with a 0.5 USDC gas cap and bounded seed. Its receipt, metadata readback and response evidence are recorded separately after deployment. A failed or uncertain transaction must be reconciled using the same request and journal, never repeated under a new ID.

This release supersedes the earlier local review's outstanding metadata and deployment items. Production deployment IDs and the final canary outcome belong to the local release journal and subsequent live verification report.
