# `src/main/consent/`: decide what to ask, say it, ask it

**What lives here.** Every grant decision, in three layers per feature:
`install-consent.ts` (`requestInstallConsent` says what it came to: granted, declined, not asked or left), `request-grant.ts` and `update-outcomes.ts` decide;
`grant-prompt-render.ts` (with `grant-prompt-capability.ts`, the one row per capability kind, `grant-prompt-connect.ts`, `grant-prompt-origin.ts`,
`install-consent-panel.ts`, `capability-row.ts`, `grant-prompt-extensions.ts` and `grant-prompt-disk.ts`) turns a decision into words; the three
`*-prompt.ts` files ask the person in the panel of the tab that asked
(`ask-caller.ts` is what they share). `account-specific-prompt.ts` is the question "Account (specific)" that a site's own integration puts before it may use an Account, one row at the table's broad risk with the accounts to pick from. When no Account answers, the wallet's notice (`../wallet/wallet-notice.ts`) is shown in its place. `orivon.use` has the same layers in four files: `code-grant-words.ts` is a row per group (a row of a metered group also carries the daily budget the holder starts from, `daily-budget.ts`: the default for each kind of holder, the words "Up to 200,000 tokens a day", and the check that the number an answer names is a budget; an integration starts from no limit, so its box is empty and says "tokens a day (empty means no limit)", and an empty box is read as no limit only for a row asked that way; a site's row of a group that is not metered but is answered by an installed integration that spends a metered group carries a box of its own, "Up to 100,000 tokens a day through <the integration's name>", starting from what a site not asked is held to, and its number is the answer's `through`, a figure for what the site may use through that integration, never the row's budget; `code-grant-facts.ts` finds the integration from the first provider that answers the group and the metered groups it holds, and for a code keyed by namespace every provider that answers it with the endings it serves), the riskiest first by the table's level, so the broadest is never below the list's fold, `code-grant-prompt.ts` the question, and `code-grant-follow.ts` changes it while it is open (for a wallet code it first asks `../wallet/connect-hook.ts` whether the rule answers without a question, and otherwise adds the address, the switch for an address of its own and the lists; it also asks whether what the person switched off for the site is known, and when it is not the question has no Allow on this site, every answer holds for this time only and says why and where to look (Wallet > Connections), whether or not the offer arrived), `code-grant-request.ts` the asker (one question per site at a time, looked at again at its
turn, ended when its page leaves) and `code-grant-subsystem.ts` the wiring that publishes it as `ctx.askCodeGrant`; a question from an app's forked child is drawn in the site's own tab (`hidden-page-caller.ts`, wired by `hidden-page-wiring.ts`); `website-warning.ts` is the table of groups a website's question is warned about, with the words (the section below); `code-grant-facts.ts`
reads the module, provider and level each row names from the standards, and for a group of `SITE_CHANNEL_GROUPS` the words of what it can send out (`CodeFacts.sends`), which the row states first in its detail, and `connectionsRefresherOf` asks the score providers about those providers: the first visit's question and the restore of an archive's code grants (`../web3site-data/import-site.ts`) wait for it and draw a settled level, while this question starts it and never waits, and a rating that settles after it is drawn is drawn by the next question; the Uses page of the site-info popover names a provider and draws no level. The first visit's question (`install-consent-panel.ts`, `install-consent-prompt.ts`) also draws a row, off, for each group of each code a manifest declares in `standards`, built by `code-grant-words.ts`'s `describeDeclaredCodes`; `install-consent-codes.ts` plans those codes, bounds the answer to the plan and grants it remembered. `missing-provider-sheet.ts` is what follows an Allow
for a code nothing provides: the words of the sheet (`missingProviderQuestion`), the choice it puts to the person and what each choice does
(Explore in a new tab, or an entry a source adds), run by `code-grant-request.ts` after the page has its answer; `missing-provider-wiring.ts` builds that sheet over the facts of the running browser, for `code-grant-subsystem.ts` and for a card's 'Find one'. `risk-scale.ts` is the four levels a risk is shown at and the one rule that
shows a high one as medium; `score-softening.ts` answers, per site, whether that rule applies (the setting, the first
Web3 Score provider's Level 4, no provider warning, or a developer override), and `grant-level.ts` is the one place a
softened site's summary loses its warning (`ADR-0156-four-risk-levels-and-softening-by-web3-score`). `local-file-consent.ts` is the question for a file on this computer: warning style, the file's path, what Orivon cannot
check, the capability rows, and a button that needs a double press. `grant-changed-capabilities.ts` is the one place accepted capabilities
become `broker.grant()` calls, and `held-kinds.ts` says which rows of an update's question the person already allows in full. `request-grant-subsystem.ts` wires `request-grant.ts` into the
running app. ``ask-connect.ts` and `ask-connect-prompt.ts` are the question about one address an integration did not declare (DESIGN.md). `update-offer-prompts.ts` and `update-available-render.ts` are the update offer's
questions (switch, notice, confirm Trust & Force, a failed apply) and their words (`ADR-0056`). `given-sites.ts` answers the questions of the sites the default profile gives permissions to, in place of drawing them (`given-record.ts` keeps which groups each has held, `given-sites-wiring.ts` is the one instance the three subsystems that ask share). `broad-grants.ts` says which grants
a site is asked about again when it loads from a server Orivon cannot check, and names each; `unchecked-source-prompt.ts` is that
question.

**What it depends on.** [`../../contracts/`](../../contracts/),
[`../../standards/risk-table.ts`](../../standards/risk-table.ts) (the one risk table),
[`../../broker/policy/`](../../broker/policy/) (`manifest-patterns.ts`, `request-grant.ts`, `ask-connect.ts`,
`update.ts`, `canonical-host.ts`, `connect.ts`, `connect-patterns.ts`, `address.ts`),
[`../../broker/broker-contracts.ts`](../../broker/broker-contracts.ts) (type only),
[`../../loader/index.ts`](../../loader/index.ts) (type only),
[`../shell/app-session.ts`](../shell/app-session.ts)'s `hasOwnPartition`
(`./request-grant-subsystem.ts` and `./code-grant-subsystem.ts` only: whether an app runs apart from the extensions, the same predicate
[`../permissions/README.md`](../permissions/README.md)'s controller takes injected),
[`../local-files/local-file-apps.ts`](../local-files/local-file-apps.ts) (`isUnrecordedLocalFile`, asked by `request-grant.ts` so a file nobody allowed cannot ask),
[`../../trust/website-level.ts`](../../trust/website-level.ts) (`ScoreLevel` type only),
[`../wallet/wallet-connect.ts`](../wallet/wallet-connect.ts) (the `WalletConnect` type, `./code-grant-prompt.ts` and `./code-grant-follow.ts` only; the instance is `../wallet/connect-hook.ts`'s, read by `./code-grant-subsystem.ts`),
[`../../wallet/policy/connect-policy.ts`](../../wallet/policy/connect-policy.ts) (`isWalletConnectCode`, `./code-grant-prompt.ts` only),
[`../verifier/`](../verifier/) (`name-evidence.ts`'s `loadedUnder` and `verifier-subsystem.ts`, which `code-grant-subsystem.ts` and `code-grant-request.ts` ask whether the load was checked; with [`../../loader/fetch/verifier-origin.ts`](../../loader/fetch/verifier-origin.ts), the origin a verifier load is named by),
[`../integrations/reach-tables.ts`](../integrations/reach-tables.ts) (`CHANNEL_WORDS` and `SITE_CHANNEL_GROUPS`, `./code-grant-facts.ts` only),
[`../../broker/grants/code-grant-storage.ts`](../../broker/grants/code-grant-storage.ts) (`GivenUnder`, a type; and the default and the bounds of a daily budget, which `./daily-budget.ts` reads),
[`../../trust/warning-words.ts`](../../trust/warning-words.ts) (`warningFacts`, the red line a question leads its facts with when a provider warns about the asker, `./code-grant-words.ts`, `./install-consent-panel.ts`, `./request-grant-prompt.ts` and `../integrations/install-prompt.ts`) and [`../../trust/score-mix.ts`](../../trust/score-mix.ts) (`MixWarning`, type only),
[`../../trust/app-update-trust.ts`](../../trust/app-update-trust.ts) (`reasonText`),
[`../../trust/home-line.ts`](../../trust/home-line.ts) (`homeLine`, `originHost`, the manifest's home as information on a question),
[`../../protocols/address.ts`](../../protocols/address.ts) (the displayed address of a protocol
origin, and the served address of the search in `./missing-provider-sheet.ts`), [`resolution/record-keys.ts`](../../protocols/resolution/record-keys.ts) (`RECORD_KEYS`, the text key
an update offer names its record by), [`../dev/score-levels.ts`](../dev/score-levels.ts) (wired in at
`../install/app-install-subsystem.ts` and `./request-grant-subsystem.ts`),
[`../extensions/site-reach-runner.ts`](../extensions/site-reach-runner.ts)'s
`extensionNamesForOrigin` (the extensions disclosure, wired in at `../install/app-install-subsystem.ts`, `./request-grant-subsystem.ts` and `./code-grant-subsystem.ts`),
[`../shell/question/`](../shell/question/)'s `askQuestion` and [`../shell/navigation-hold.ts`](../shell/navigation-hold.ts)'s
`holdNavigation` (`./ask-caller.ts` only), [`../standards/`](../standards/)'s `StandardsService` and `ConnectionRating` (`./code-grant-facts.ts` and `./code-grant-words.ts`, types only), [`../../broker/use-contracts.ts`](../../broker/use-contracts.ts) (the plan, the answer and the caller of a code grant), [`../../broker/policy/standard-code.ts`](../../broker/policy/standard-code.ts) (`moduleCodeOf`, `./website-warning.ts` only; `mayDefine`, `./code-grant-prompt.ts` only), [`../browsing/search-engines.ts`](../browsing/search-engines.ts) (the Explore engine's template, `./missing-provider-sheet.ts` only), [`../children/child-host.ts`](../children/child-host.ts)'s `isChildHostFor`, [`../newtab/widget-pages.ts`](../newtab/widget-pages.ts)'s `isWidgetPage` (`./hidden-page-wiring.ts` only) and [`../install/dialog-caller.ts`](../install/dialog-caller.ts)'s `dialogCallerFor` (`./hidden-page-wiring.ts` only) and the top-level `registry.ts`.

**What it must never import.** `electron`, in any file (`given-sites-wiring.ts` reaches it through [`../default-profile/default-profile-dir.ts`](../default-profile/default-profile-dir.ts), as `code-grant-subsystem.ts` does through the verifier). The three `*-prompt.ts` files reach the
panel only through `./ask-caller.ts`, so every file here is unit-tested with `askQuestion`
replaced by a function and no window, and a native `dialog` call cannot appear in one
(`npm run check:native-dialogs`).

**Durable or tied to Electron.** The deciding and wording files hold no Electron type and would
survive an engine change; `ask-caller.ts` and the three `*-prompt.ts` files are tied to the shell's
question panel.

**Owner stream.** `shell`. Maintenance only.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
