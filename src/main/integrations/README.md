# `src/main/integrations/`: this profile's registry of integrations, on disk and in memory

**What lives here.** The registry of one profile as the main process holds it: the rows of the built-ins and of the
integrations the person installed, the record of what they accepted for each installed one, and the one service that
checks, keeps and announces every change. The model, the changes and the record's type are in
[`src/integrations/`](../../integrations/); this directory adds the disk and the process.

| File | What it is |
|---|---|
| `stored-file.ts`, `entry-codec.ts`, `registry-store.ts`, `registry-assembly.ts`, `integrations-service.ts`, `same-rows.ts` | reading, writing and assembling the registry's files, and `IntegrationsService` over them |
| `unread-problems.ts`, `unread-rows.ts`, `kept-list.ts`, `kept-stores.ts`, `unread-grants.ts`, `held-principal.ts`, `blocked-lists.ts`, `set-aside-list.ts`, `new-list-desk.ts` | what a file holds that this build cannot read: kept, told, or set aside for a new list |
| `grant-store.ts`, `principal-manifest.ts`, `principal-grants.ts` | the record of what the person accepted, and an integration's principal in the grant ledger |
| `page-rows.ts`, `row-decorators.ts`, `found-rows.ts`, `found-commands.ts`, `pending-rows.ts`, `address-badges.ts`, `account-words.ts`, `integration-marks.ts`, `integration-verdicts.ts`, `start-integration-verdicts.ts` | the rows, badges, words, marks and verdicts Settings and the History page show |
| `integrations-domain.ts`, `request-fields.ts`, `payment-rules-reply.ts`, `link-choice-commands.ts` | what the Settings page may ask, and the checks of each request |
| `uses-facts.ts`, `entry-detail.ts`, `entry-commands.ts`, `use-groups.ts`, `detail-facts.ts`, `detail-deps.ts` | the page of one integration: its facts, uses, groups and changes |
| `endings-switch.ts` | one state for several endings of a name resolver, in one saved change: the switch of a resolver that serves many |
| `integrations-subsystem.ts`, `builtins/`, `seed-builtins.ts`, `built-in-carry.ts`, `builtin-health.ts`, `own-conditions.ts`, `row-actions.ts`, `migrate-score-provider.ts`, `migrate-load-order.ts` | the subsystem, the rows this build ships, their health and the migration of old settings |
| `declared-sockets.ts`, `hid-grant.ts`, `camera-grant.ts`, `private-follow.ts`, `link-scheme-rows.ts`, `integration-problems.ts`, `turned-off.ts` | what a declaration opens, private-window following, scheme rows, failures and turned-off rows |
| `agent-switch.ts`, `agent-replace.ts`, `protocol-replace.ts`, `scheme-holder.ts`, `replace-offer.ts`, `replace-uses.ts`, `replace-uses-wiring.ts` | the AI agents switch, and choosing an AI agent, protocol, tunnel or Crypto row in another's place |
| `install-plan.ts`, `install-refusals.ts`, `install-prompt.ts`, `install-runner.ts`, `run-refusals.ts`, `install-entry-points.ts`, `item-checks.ts`, `carried-checks.ts`, `library-items.ts`, `uses-beside.ts` | an install: where it starts, the plan and its refusals, the one question, and the run that can be undone |
| `payment-checks.ts`, `account-checks.ts`, `wallet-code-checks.ts`, `crypto-nodes.ts`, `door-reads.ts`, `door-words.ts`, `name-call-claims.ts`, `name-call-words.ts` | the install rules of payments, Accounts, Cryptos, Address lists and name resolvers |
| `planned-uses.ts`, `reach-checks.ts`, `reach-tables.ts`, `left-off-uses.ts`, `code-governance.ts`, `browser-calls.ts`, `cycle-check.ts`, `rules-at-start.ts`, `rules-at-write.ts`, `code-grant-plan.ts`, `item-run-checks.ts`, `restore-standards.ts` | which codes a declaration uses or defines, the reach refusals, and code grants and standards at start |
| `conformance-at-install.ts`, `provider-checks.ts`, `scheme-conformance.ts`, `component-checks.ts`, `node-hosting.ts` | what an install runs and hosts to test a declaration |
| `packages.ts`, `package-mark.ts`, `package-commands.ts`, `package-gui-domain.ts`, `package-names.ts`, `package-plan.ts`, `carried-extensions.ts`, `carried-offers.ts` | packages, their names and marks, and the extensions a site carries |
| `kept-words.ts`, `kept-bundle.ts`, `kept-rows.ts`, `kept-service.ts`, `kept-grants.ts`, `kept-commands.ts`, `kept-set-aside.ts`, `kept-set-aside-deps.ts`, `kept-files.ts` | what is kept for sites whose records this build cannot read |
| `integration-bundles.ts`, `bundle-folder.ts`, `bundle-retention.ts`, `icon-vetting.ts`, `installed-icons.ts`, `builtins/mark-digests.ts` | the bundles integrations run from, and their icons |
| `remove-integration.ts`, `principal-wallet.ts`, `releases-owed.ts` | removal, what the wallet forgets with it, and releases still owed |
| `update-plan.ts`, `key-files.ts`, `update-prompt.ts`, `unproven-update.ts`, `update-apply.ts`, `update-record.ts`, `update-words.ts`, `update-pin.ts`, `update-kept.ts`, `update-put-back.ts`, `integration-updates.ts`, `publisher-reader.ts`, `publisher-names.ts`, `publisher-notice.ts`, `replaced-version.ts`, `kept-keys.ts`, `take-back.ts`, `page-install.ts`, `page-stage.ts`, `early-pin.ts`, `turns.ts`, `integration-install.ts` | updates and page installs: what changed, the question, the swap and its way back, one at a time |
| `revocation-feed.ts`, `revocation-store.ts`, `bundled-revocations.ts`, `revocation-subsystem.ts`, `revocation-test-seam.ts`, `revoked-standards.ts`, `third-party-tunnel-subsystem.ts` | the revocation list, and the registry's side of the third-party tunnel |
| `catalogue-feed-url.ts`, `catalogue-feeds.ts`, `catalogue-service.ts`, `catalogue-sheet-source.ts`, `find-source-sheet.ts`, `catalogue-subsystem.ts`, `catalogue-test-hook.ts` | the catalogue: its feeds, who provides a need, and the sheets that offer them |
| `on-the-fly.ts`, `on-the-fly-choices.ts`, `on-the-fly-sheet-source.ts`, `on-the-fly-subsystem.ts`, `protocol-on-the-fly.ts`, `protocol-scope-wiring.ts`, `wallet-code-checks.ts` (`onTheFlyWalletRefusals`), `on-the-fly.ts` (`runningOf`) | integrations a site marks `onTheFly` and runs for itself alone, a site's protocol among them |

**Tied to Electron?** Only `integrations-subsystem.ts`, `catalogue-subsystem.ts`, `on-the-fly-subsystem.ts`, `protocol-scope-wiring.ts` (the events of the tabs it watches) and `kept-set-aside-deps.ts`, which publish into or read off the subsystem context (the second also hands `net.fetch` to the feeds), and
`revocation-subsystem.ts`, which starts the fetch and reads the list through `netFetchJson`, the route Orivon's own requests take.
The rest is plain TypeScript over `node:fs` and runs under plain vitest; `integrations-domain.ts` takes the page bridge's types from
[`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) and nothing else of Electron.

**What it depends on.** [`src/integrations/`](../../integrations/) (the model, the changes, the record),
[`src/contracts/`](../../contracts/), [`src/broker/policy/`](../../broker/policy/) (principals, origins, the standard-code rules),
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), the type of the payment rules settings in [`../payments/payment-rules-settings.ts`](../payments/payment-rules-settings.ts), and
[`src/loader/manifest/integrations.ts`](../../loader/manifest/integrations.ts) (the reader of a pinned declaration and its hash),
[`../browsing/favicon-format.ts`](../browsing/favicon-format.ts) (the sniff of an image's type and the `data:` URL of its bytes, which `icon-vetting.ts` shares with the tab strip's icons),
[`src/protocols/resolution/confusables.ts`](../../protocols/resolution/confusables.ts) (the skeleton an integration's name is compared by),
[`src/standards/official/`](../../standards/official/) (the modules a row is registered for), [`src/standards/record-types/`](../../standards/record-types/) (the record types Loading lists even when no source gathers one), [`src/standards/link-schemes/`](../../standards/link-schemes/) (the schemes that get rows, and their words) and
[`src/protocols/resolution/load-order.ts`](../../protocols/resolution/load-order.ts) (the sources of the load order) with [`record-type-words.ts`](../../protocols/resolution/record-type-words.ts) beside it (the name of a record type), [`src/protocols/address.ts`](../../protocols/address.ts) (the address a content identifier is served at) and [`verifier-host/typed-address.ts`](../../protocols/verifier-host/typed-address.ts) (typed addresses). It reads the
types of the nodes, the light client and Nym from [`../verifier/`](../verifier/), [`../route/`](../route/) and
[`../../protocols/local-node/`](../../protocols/local-node/), and nothing else of them; the built-in Crypto rows from [`../wallet/`](../wallet/) (`builtins.ts`). An install tests a Crypto and an Address list through the wallet's proxy, so `wallet-code-checks.ts` also reads `../wallet/integration-crypto.ts` and `integration-address-list.ts`, and `../wallet/account-key-pins.ts` for whether an Account changed a key, and, from [`src/wallet/`](../../wallet/), `key-list.ts`, `compatibility.ts`, `address-list.ts` and `sign-payloads/by-code.ts`; nothing else of it. The install plan reads the types of
[`src/loader/`](../../loader/) (the first-visit read of a manifest), [`wasi-p2/`](https://github.com/OrivonBrowser/orivon-shim/tree/main/src/shim/wasi-p2/) of `orivon-shim` (`jco-output.ts` only: the glue's checks), the modules and the risk table of [`src/standards/`](../../standards/),
and the type of the score lookup in [`../consent/score-softening.ts`](../consent/score-softening.ts) and of the providers in
[`../standards/standard-router.ts`](../standards/standard-router.ts). An install also runs the loader (`fetchForInstall`, `installFetched`, over a store of its own),
the live registry in [`../standards/live-registry.ts`](../standards/live-registry.ts), the decoder runner in [`../standards/`](../standards/) and the two doors of
the broker that take an integration's principal; the question is asked through a function it is handed.
A protocol run for the pages its site opens reads the scope table in [`../verifier/protocol-scopes-store.ts`](../verifier/protocol-scopes-store.ts), puts its sheet in the tab through [`../shell/question/`](../shell/question/) and opens a tab beside another through [`../shell/scoped-links.ts`](../shell/scoped-links.ts) and the gate's `configureProtocolOffer` in [`../sessions/permission-gate.ts`](../sessions/permission-gate.ts).
The catalogue reads the verifier's fetch through [`../browsing/score-provider-client.ts`](../browsing/score-provider-client.ts) (`netFetchJson`, in `catalogue-subsystem.ts` only), the Web3 Score through `ctx.websiteScore`, and the sheet through [`../consent/missing-provider-wiring.ts`](../consent/missing-provider-wiring.ts).

**What it must never import.** `electron`, and anything that opens a connection or a window; `catalogue-subsystem.ts` is handed the fetch for the feeds and passes it down. `protocol-scope-wiring.ts` is the one other file here that reads `electron`, for the tabs' events, and asks its sheet through `../shell/question/`; the rest of the protocol offer is plain functions it is handed.

**Owner stream.** `shell`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
