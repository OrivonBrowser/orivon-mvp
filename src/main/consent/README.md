# `src/main/consent/`: decide what to ask, say it, ask it

**What lives here.** Every grant decision this browser makes, in three layers per feature:
`install-consent.ts` (whose `requestInstallConsent` says what the question came to: granted, declined, not asked or left), `request-grant.ts` and `update-outcomes.ts` decide;
`grant-prompt-render.ts` (with `grant-prompt-capability.ts`, the one row per capability kind, `grant-prompt-connect.ts`, `grant-prompt-origin.ts`,
`install-consent-panel.ts`, `capability-row.ts` and `grant-prompt-extensions.ts`) turns a decision into words; the three
`*-prompt.ts` files put those words to the person as a question in the panel of the tab that asked
(`ask-caller.ts` is what they share). `account-specific-prompt.ts` is the question "Account (specific)" that a site's own integration puts before it may use an Account, one row at the table's broad risk with the accounts to pick from. When no Account answers, the wallet's notice (`../wallet/wallet-notice.ts`) is shown in its place. `orivon.use` has the same layers in four files: `code-grant-words.ts` is a row per group of each code, where rows that tell the person the same thing are one switch
(`code-row-pairs.ts` says which groups of which codes a row stands for) (a row of a metered group also carries the daily budget the holder starts from, `daily-budget.ts`: the default for each kind of holder, the words "Up to 200,000 tokens a day", and the check that the number an answer names is a budget; the AI agent that comes with the browser starts from no limit, so its box is empty and says "tokens a day (empty means no limit)", and an empty box is read as no limit only for a row asked that way; a site's row of a group that is not metered but is answered by an installed integration that spends a metered group carries a box of its own, "Up to 100,000 tokens a day through <the integration's name>", starting from what a site not asked is held to, and its number is the answer's `through`, a figure for what the site may use through that integration, never the row's budget; `code-grant-facts.ts` finds the integration from the first provider that answers the group and the metered groups it holds, and for a code keyed by namespace every provider that answers it with the endings it serves), the riskiest first by the table's level so the broadest row is never below the fold of the list, `code-grant-prompt.ts` the question (for a wallet code it first asks `../wallet/connect-hook.ts` whether the rule answers without a question, and otherwise adds the address, the switch for an address of its own and the lists; it also asks whether what the person switched off for the site is known, and when it is not the question has no Allow on this site, every answer holds for this time only and says why and where to look (Wallet > Connections), whether or not the offer arrived), `code-grant-request.ts` the asker (one question per site at a time, looked at again at its
turn, ended when its page leaves) and `code-grant-subsystem.ts` the wiring that publishes it as `ctx.askCodeGrant`; a question from an app's forked child is drawn in the site's own tab (`hidden-page-caller.ts`, wired by `hidden-page-wiring.ts`); `website-warning.ts` is the table of groups a website's question is warned about, with the words (the section below); `code-grant-facts.ts`
reads the module, provider and level each row names from the standards, and for a group of `SITE_CHANNEL_GROUPS` the words of what it can send out (`CodeFacts.sends`), which the row states first in its detail, and `connectionsRefresherOf` asks the score providers about those providers: the first visit's question and the restore of an archive's code grants (`../web3site-data/import-site.ts`) wait for it and draw a settled level, while this question starts it and never waits, so the time it takes to open says nothing about the providers installed, and a rating that settles after it is drawn is drawn by the next question; the Uses page of the site-info popover names a provider and draws no level. The first visit's question (`install-consent-panel.ts`, `install-consent-prompt.ts`) also draws a row, off, for each group of each code a manifest declares in `standards` (one row for the same group of several versions of a code, when the words, who answers it and what it learns match), built by `code-grant-words.ts`'s `describeDeclaredCodes`; `install-consent-codes.ts` plans those codes, bounds the answer to the plan and grants it remembered. `missing-provider-sheet.ts` is what follows an Allow
for a code nothing provides: the words of the sheet (`missingProviderQuestion`), the choice it puts to the person and what each choice does
(Explore in a new tab, or an entry a source adds), run by `code-grant-request.ts` after the page has its answer; `missing-provider-wiring.ts` builds that sheet over the facts of the running browser, for `code-grant-subsystem.ts` and for a card's 'Find one'. `risk-scale.ts` is the four levels a risk is shown at and the one rule that
shows a high one as medium; `score-softening.ts` answers, per site, whether that rule applies (the setting, the first
Web3 Score provider's Level 4, no provider warning, or a developer override), and `grant-level.ts` is the one place a
softened site's summary loses its warning (`ADR-TBD-four-risk-levels-and-softening-by-web3-score`). `local-file-consent.ts` is the question for a file on this computer: warning style, the file's path, what Orivon cannot
check, the capability rows, and a button that needs a double press. `grant-changed-capabilities.ts` is the one place accepted capabilities
become `broker.grant()` calls, and `held-kinds.ts` says which rows of an update's question the person already allows in full. `request-grant-subsystem.ts` wires `request-grant.ts` into the
running app. `update-offer-prompts.ts` and `update-available-render.ts` are the update offer's
questions (switch, notice, confirm Trust & Force, a failed apply) and their words (`ADR-0056`). `broad-grants.ts` says which grants
a site is asked about again when it loads from a server Orivon cannot check, and names each; `unchecked-source-prompt.ts` is that
question.

**What it depends on.** [`../../contracts/`](../../contracts/),
[`../../standards/risk-table.ts`](../../standards/risk-table.ts) (the one risk table),
[`../../broker/policy/`](../../broker/policy/) (`manifest-patterns.ts`, `request-grant.ts`,
`update.ts`, `canonical-host.ts`, `connect.ts`, `connect-patterns.ts`, `address.ts`),
[`../../broker/broker-contracts.ts`](../../broker/broker-contracts.ts) (type only),
[`../../loader/index.ts`](../../loader/index.ts) (type only),
[`../shell/app-session.ts`](../shell/app-session.ts)'s `hasOwnPartition`
(`./request-grant-subsystem.ts` and `./code-grant-subsystem.ts` only: whether an app runs apart from the extensions, the same predicate
[`../permissions/README.md`](../permissions/README.md)'s controller takes injected),
[`../local-files/local-file-apps.ts`](../local-files/local-file-apps.ts) (`isUnrecordedLocalFile`, which `request-grant.ts` asks so a file nobody allowed cannot ask for a grant),
[`../../trust/website-level.ts`](../../trust/website-level.ts) (`ScoreLevel` type only),
[`../wallet/wallet-connect.ts`](../wallet/wallet-connect.ts) (the `WalletConnect` type, `./code-grant-prompt.ts` only; the instance is `../wallet/connect-hook.ts`'s, read by `./code-grant-subsystem.ts`),
[`../../wallet/policy/connect-policy.ts`](../../wallet/policy/connect-policy.ts) (`isWalletConnectCode`, `./code-grant-prompt.ts` only),
[`../verifier/`](../verifier/) (`name-evidence.ts`'s `loadedUnder` and `verifier-subsystem.ts`, which `code-grant-subsystem.ts` and `code-grant-request.ts` ask whether the load was checked; with [`../../loader/fetch/verifier-origin.ts`](../../loader/fetch/verifier-origin.ts), the origin a verifier load is named by),
[`../integrations/reach-tables.ts`](../integrations/reach-tables.ts) (`CHANNEL_WORDS` and `SITE_CHANNEL_GROUPS`, `./code-grant-facts.ts` only),
[`../../broker/grants/code-grant-storage.ts`](../../broker/grants/code-grant-storage.ts) (`GivenUnder`, a type; and the default and the bounds of a daily budget, which `./daily-budget.ts` reads),
[`../../trust/warning-words.ts`](../../trust/warning-words.ts) (`warningFacts`, the red line a question leads its facts with when a provider warns about the asker, `./code-grant-words.ts`, `./install-consent-panel.ts`, `./request-grant-prompt.ts` and `../integrations/install-prompt.ts`) and [`../../trust/score-mix.ts`](../../trust/score-mix.ts) (`MixWarning`, type only),
[`../../trust/app-update-trust.ts`](../../trust/app-update-trust.ts) (`reasonText`),
[`../../trust/home-line.ts`](../../trust/home-line.ts) (`homeLine`, `originHost`, the manifest's home as information on a question),
[`../../protocols/builtin.ts`](../../protocols/builtin.ts) (the displayed address of a protocol
origin, and the served address of the Explore search in `./missing-provider-sheet.ts`), [`../../protocols/ens/record-keys.ts`](../../protocols/ens/record-keys.ts) (`RECORD_KEYS`, the text key
an update offer names its record by), [`../dev/score-levels.ts`](../dev/score-levels.ts) (wired in at
`../install/app-install-subsystem.ts` and `./request-grant-subsystem.ts`),
[`../extensions/site-reach-runner.ts`](../extensions/site-reach-runner.ts)'s
`extensionNamesForOrigin` (the extensions disclosure, wired in at `../install/app-install-subsystem.ts`, `./request-grant-subsystem.ts` and `./code-grant-subsystem.ts`),
[`../shell/question/`](../shell/question/)'s `askQuestion` and [`../shell/navigation-hold.ts`](../shell/navigation-hold.ts)'s
`holdNavigation` (`./ask-caller.ts` only), [`../standards/`](../standards/)'s `StandardsService` and `ConnectionRating` (`./code-grant-facts.ts` and `./code-grant-words.ts`, types only), [`../../broker/use-contracts.ts`](../../broker/use-contracts.ts) (the plan, the answer and the caller of a code grant), [`../../broker/policy/standard-code.ts`](../../broker/policy/standard-code.ts) (`moduleCodeOf`, `./website-warning.ts` only), [`../browsing/search-engines.ts`](../browsing/search-engines.ts) (the Explore engine's template, `./missing-provider-sheet.ts` only), [`../children/child-host.ts`](../children/child-host.ts)'s `isChildHostFor`, [`../dashboard/widget-pages.ts`](../dashboard/widget-pages.ts)'s `isWidgetPage` (`./hidden-page-wiring.ts` only) and [`../install/dialog-caller.ts`](../install/dialog-caller.ts)'s `dialogCallerFor` (`./hidden-page-wiring.ts` only) and the top-level `registry.ts`.

**What it must never import.** `electron`, in any file. The three `*-prompt.ts` files reach the
panel only through `./ask-caller.ts`, so every file here is unit-tested with `askQuestion`
replaced by a function and no window, and a native `dialog` call cannot appear in one
(`npm run check:native-dialogs`).

**Durable or tied to Electron.** The deciding and wording files hold no Electron type and would
survive an engine change; `ask-caller.ts` and the three `*-prompt.ts` files are tied to the shell's
question panel.

**Owner stream.** `shell`. Maintenance only.

## Design notes

**A high-risk row is shown softened, never granted differently.** `../../standards/risk-table.ts` is the one table
from a capability kind with its patterns (and a code group with its section's floor) to a risk from 0 to 10; a grant
is broad from 8. `risk-scale.ts` reads a risk as low, medium, high or severe and decides when high shows as medium:
the setting `consent.softenForLevel4` is on, the first Web3 Score provider rates the site Level 4 and the shield shows
that judgement, and no provider warns. Severe never softens, and a lookup that is pending, failed or slower than
`score-softening.ts` waits never softens. Every surface asks one function, `ctx.scoreSofteningFor` (published by
`../shell/shell-softening.ts`), and draws the rows at the Website level it answers, so the dialogs, the site-info
rows and the Settings rows cannot disagree. The published function answers a `SofteningLookup`: the level to soften at
and, when the caller asks for it, the badge the question panel draws beside the origin, both from one read of the shield
(`softeningFromContext` is the narrow projection the surfaces that need only the level use). `grant-level.ts`'s
`shownGrantRisk` is the risk a row is drawn with, and the chip and the double press of a question read it. Nothing in the broker reads it. The wording still decides which row carries
the alarm marker; `tests/risk-table-agreement.test.ts` fails when that and the table call a grant different things.

**An update that asks for more is asked about what the person holds or has not refused, and a refusal stays refused.**
`../../loader/update-route.ts` hands `update-outcomes.ts` the declared set without a kind the person switched off or denied
and holds nothing of; the question lists those kinds (the ones already allowed in full marked, so the new row stands out), an
Allow grants those and retires the refusal of those, and every other refusal stands. `app.requestGrant` writes the refusal of a
pressed Deny into the same record (`request-grant.ts`; Escape, a withdrawn question and a page that left write nothing), so a
page that loops on it meets a closed door; the site-info switch turns the capability on again and retires the refusal. A Deny of
more than is held keeps what is held: the held patterns still resolve true with no question, the wider ones false, and turning
the capability off then on gives the whole declared set. The update
question carries the risk chip and asks for a second press on Allow when a row is high or severe, as `app.requestGrant`'s does.
It is about files nobody has judged, so a Level 4 the shield shows for the files pinned now softens nothing there and draws no
badge; a provider's warning about the site still leads it, and only a developer's override of the site's level softens.

**[`grant-prompt-extensions.ts`](grant-prompt-extensions.ts)'s extensions-on-site line is words
only; the list it renders is computed in none of the wording files.** The extensions disclosure
(`docs/planning/extensions-exploration.md`) needs `ctx.extensions` and a manifest read off disk
(`../extensions/site-reach-runner.ts`), neither of which this directory's decision files may
touch (this file's own header). `describeGrantRequest`/`describeInstallConsent` take the already-
resolved names as a plain `readonly string[]`, defaulting to none so every pre-existing call
renders unchanged; `./request-grant-prompt.ts` and `./install-consent-prompt.ts` take a matching
`(origin) => Promise<readonly string[]>` and fetch it once per prompt, the same injection shape
`softeningFor` already uses (`score-softening.ts`). The real function is wired in at
`./request-grant-subsystem.ts` and `../install/app-install-subsystem.ts`, never here.

**[`request-grant.ts`](request-grant.ts)'s `DialogCaller`: the tab that asked is a few
closures, never an Electron object.** Every question here belongs to the tab whose page triggered
it -- drawn in that tab's panel, shown only while the tab is still alive and on the origin that
asked, and re-checked once more when the person answers, since a question can be up for up to 120
seconds (A153) and the person can navigate or close the tab in that window (the page cannot: see below). `window()`, `stillOn()`
and `contents()` carry that state across the Electron boundary as plain functions so
`request-grant.ts`, `install-consent.ts` and `update-outcomes.ts` can all reason about it without
importing `electron` themselves. `contents()` is what `askQuestion` resolves to a tab, and a caller
that names none (an update found in the background) asks in the tab in front.
`../../broker/transport/ipc.ts` and `../install/manifest-hint.ts` build the closures independently, at
the two places an Electron sender frame actually exists, rather than sharing one Electron-typed
helper across a boundary neither side should depend on.

**An app's forked child asks in the site's own tab, and in none when the site has none.** A child runs in a hidden page of its own (`../children/child-host.ts`), so the
`contents()` of its caller is no tab and `askQuestion` would draw the question in the tab in front, which may be another site's, with the
keyboard taken. `hidden-page-caller.ts`'s `inSiteTab` replaces such a caller with a caller for a live tab of the site the child runs for (the one in front first,
`ctx.openTabs`), built by `hidden-page-wiring.ts`, before the question is watched: `code-grant-request.ts` does it for `orivon.use` and
`request-grant-subsystem.ts` for `app.requestGrant`. The question is then drawn in that tab, waits for it when another tab is in front, and ends with that
tab's page, as a page's own question does. With no tab of the site open nothing is drawn: `orivon.use` rejects `closed` and `app.requestGrant` resolves false. Only a child host is
replaced: another page that is not a tab keeps asking in the tab in front, as a caller that names none does. A widget's page
(`../dashboard/widget-pages.ts`) is the exception: it is no tab and has none to ask in, so `inSiteTab` refuses it (`orivon.use` rejects `closed`, `app.requestGrant`
resolves false) whatever tabs its site has open, and `askQuestion` answers a question for it as a cancel.

**The tab's page is held while its question is open, and the question can be withdrawn.** A page
that navigated away, redirected itself or opened a window while the question about it was up would
make the answer apply to a different page, or (on a first visit) rebuild the tab as the app before
the person had said yes. Each `*-prompt.ts` takes `holdNavigation` around its question, and `grantWithoutInstall` takes
`DialogCaller.hold` from before it registers the origin until the question is answered;
`../shell/tab-view.ts` drops a main-frame navigation, a redirect and a window the page starts while a
hold is taken, and logs it. A change of address inside the same document is not a navigation and
still works. A question asked through `requestGrant` also takes the call's abort signal: the origin's
turn is held while a question waits for a background tab, and a call that gave up must be able to take
its question back.

**Every pattern is rendered from the parsed form, never a second guess at the raw string.**
Patterns go through `hostSpecKind` and `parsePattern`
([`../../broker/policy/connect-patterns.ts`](../../broker/policy/connect-patterns.ts)), the
grammar the runtime matcher uses. A second, weaker parser here would let the prompt and the
matcher disagree: `'*:443'` would render as a literal host called `*` while the matcher reaches
any public address, and a host declared on several ports would read like one on a single port.

**[`grant-prompt-origin.ts`](grant-prompt-origin.ts): the origin keeps the host's last three
labels, never a character count (A115, A142).** The label that decides authority sits at the far
right (`accounts.google.com.attacker.example`), where a narrow dialog is least likely to show it.

- **Three labels needs no public suffix list.** `example.co.uk` has three labels and shows whole;
  `www.example.co.uk` reduces to `example.co.uk`, never to the `co.uk` a "last two labels" guess
  would give. The count only has to know how many labels to keep, never which ones a registry
  controls, so every two-label public suffix (`.co.jp`, `.org.uk`) comes out right.
- **Length never elides anything**, and an IP literal is returned unchanged: cutting it would
  name a different machine, not shorten a prefix. The scheme is never touched; a non-default
  port is reattached after the cut, so it cannot change which labels survive.
- **A multi-label private hosting suffix keeps one more label (A161).** `s3.amazonaws.com` is
  itself three labels, so a plain cut would drop the bucket name and show what reads as Amazon's
  own domain. A host ending in a suffix on `RECOGNISED_PRIVATE_SUFFIXES` keeps that suffix plus
  one label, so the tenant-controlled label survives. The list is evidenced cases only, matched
  label for label; any other suffix gets the plain cut, and only a public suffix list would close
  the general case.

**[`grant-prompt-render.ts`](grant-prompt-render.ts): the claimed name is the first line of
`detail` and the origin the last, in every dialog that shows one.** `manifest.name` is the one
line an app fully controls and the origin the one it cannot fake, so they never sit side by side
(AR-03). `title` and `detail` carry the same elided origin, because Electron may not render
`title` at all (A127). *Provisional:* putting the claim just above the address would also leave
the origin last, but would recreate the adjacency this order removes, in the two lines a hurried
reader takes in right before clicking. Not done: a dedicated label (`Website: ...`) on the origin
line, which its isolation as the last line already sets apart; a label is polish, not a security
requirement.

**[`grant-prompt-render.ts`](grant-prompt-render.ts): every `tcp.listen.*` and `udp.bind.*`
row warns (A134, `ADR-0034`).** Being reached is never narrow enough to skip the warning. A
second, lower-severity marker for them was rejected: reaching out and being reached are
different kinds of exposure, not degrees of one. Rows that render the same headline merge, and
the `.network` listen and bind pair merges into one row; each alone still renders unmerged, which
the permissions list ([`../permissions/permissions.ts`](../permissions/permissions.ts)) relies on
for one revocable row per grant.

**[`grant-prompt-connect.ts`](grant-prompt-connect.ts): every "Unlimited network access" row says
what its kind of grant is for.** A manifest can hold `tcp.connect`, `udp.send` and `https.connect`
at `*:*` together (a torrent client does), and one shared headline made three rows read alike in
the site-info popup and Settings, where each grant is its own row. The headline now ends with a
purpose of its own per kind ("open direct connections to any computer on the internet", "send data
directly to any computer", "load anything from any website, without the browser's usual limits"),
so the rows no longer merge in the install dialog either, and the dialog's three explanation
sentences stay apart under their own headlines. The mark and its level rules are unchanged.

**[`grant-prompt-connect.ts`](grant-prompt-connect.ts): "and N other sites" warns from
`MAX_PATTERNS / 2` declared hosts (A133).** A digit-count threshold ("past 10") tripped on a
twelve-feed reader, a narrow declaration by any reading. Anchoring on half the enforced ceiling
([`../../broker/policy/connect.ts`](../../broker/policy/connect.ts)) leaves any curated list
clear and fires only where naming hosts has stopped being narrower than naming none.
Presentation, not policy: retune freely, as long as the threshold moves with `MAX_PATTERNS`.

**[`install-consent.ts`](install-consent.ts): skip the dialog only once nothing declared is left
unheld (A157).** `app.requestGrant` is a second door to a grant, open while the page's own
scripts run, so an app can hold one declared capability before install consent asks. Treating
"any declared capability held" as "already asked" would withhold every other one forever.

**[`install-consent.ts`](install-consent.ts) and [`install-consent-prompt.ts`](install-consent-prompt.ts): the first-visit
question is one panel of switches for both consent granularities (`ADR-0085`; A138, A162, A172).** One `outstanding` filter
(neither held nor declined, and a capability the panel can show as a row: only what a person saw can be refused) says what is asked, so a person is never re-asked about a capability already decided, and a
manifest that widens is asked about what is new only. The prompt answers the subset the person allowed: Grant all answers
every row, Close the rows switched on (none, a refusal recorded one by one and, on a first visit, the site's refusal),
Escape and the other ways out `null`, which records nothing. `InstallConsentPrompt` is that one type; a prompt's answer is
filtered back down to `outstanding`, so a broken prompt asks again next time and never grants what nobody was shown. A refusal appends to the
remembered-decline record, never replaces it, so an earlier "no" nobody revisited survives.

**[`install-consent-panel.ts`](install-consent-panel.ts) words the panel from the same rows as the key popup.** A row comes
from `capability-row.ts`'s `offerCapability`, which `../permissions/site-info.ts` uses for its off rows too, so the two
surfaces never word a capability differently; the icon is the capability's own, drawn by the overlay page. Rows are one per
capability, never merged the way the whole-set dialogs merge a listen and bind pair, because each is a switch. The header keeps the order the
whole-set dialogs have (AR-03): origin first, then the message, the rows, the claimed name, the home line and the extensions line,
and the claim is never beside the origin. The question for a file on this computer is its own prompt (`local-file-consent.ts`,
a boolean) and is not this panel.

**[`first-prompt-note.ts`](first-prompt-note.ts) puts one line above the buttons of the first capability question a profile
shows.** `takeFirstPromptNote` is true once per profile and is asked when the question is about to be shown, so a question left
open still counts; `withFirstPromptLine` places the line in the question's `detail`, which the panel draws between the rows and
the buttons, before the address line the panel drops from `detail`. Only `install-consent-prompt.ts` and `request-grant-prompt.ts`
ask for it: the questions about a camera, notifications and the like belong to `../site-settings/` and are asked of any website. The
flag is `consent-notes.json` (memory only in a private session), a file of its own because the settings table lists every key it
holds on the Settings page. Both subsystems install the same note, and the first one installed is the one used.

**[`broad-grants.ts`](broad-grants.ts): a broad grant is one the risk table calls broad.** A grant given while a site's
files were checked is asked about once more the first time the site loads from a server, if it is high risk. `isBroadGrant`
asks `../../standards/risk-table.ts` for the grant's risk and answers from the broad risk (8), the table the prompts read, so
the colour of a row and the question cannot disagree about a grant the table calls broad; `tests/risk-table-agreement.test.ts`
fails when the table and the wording of a grant do. A narrow grant (a named host, a private folder, a screen share chosen again each time) is not asked about; a camera
or a microphone is, although the table keeps its row below broad, because a held grant of either is used with no question. The
thresholds of the table are *provisional* until a real prompt has shown them to people
(`ADR-TBD-four-risk-levels-and-softening-by-web3-score`). `grantKey` names a grant for confirmation as its kind and its sorted
patterns, each once, written as a JSON list so a pattern holding a comma cannot read as two; past 256 characters the patterns are
named by a digest, so the name a store keeps stays short.

**[`unchecked-source-prompt.ts`](unchecked-source-prompt.ts) asks once for all the broad grants, one switch each, every one on.** The
caller decides when to ask and puts the answer to use. `askAboutUncheckedSource` answers `load: false` for Not now and every way out (Escape, a closed tab, a navigation, an abort), with
no grant changed; it answers `load: true` with the keys left on (`kept`) and off (`dropped`) when Load from the server is pressed
and the tab is still on the origin the question is about, and never names a key the question did not offer. The tab is held where it
is while the question is open, and the question is withdrawn, as Not now, when the tab shows a page of another origin or goes
(`watchCaller` given the origin, which ignores a new page of the same origin: the load being held commits under it). Not now is the cancel button and the one focused, so a key meant for the
page lands on the safe answer. Load from the server always takes two presses, whichever rows are on: every row is broad by construction, a camera or a
microphone included, though the table shows those as medium. Where the answer is kept is [`../verifier/load-choices.ts`](../verifier/load-choices.ts)'s
`confirmGrants`.

The question may carry a second list, `others`: the groups of standard codes at a broad risk that the site was given while its files were checked
(`HeldRow`: its key, its words, the code under them and the risk the one risk table gives it). They follow the capability grants, every switch on, and
`kept` and `dropped` name keys of both lists, so the caller revokes each through the kind it belongs to.

**[`held-use.ts`](held-use.ts) asks the same question when a page that came over plain HTTP uses a broad group given while the files were checked.**
`createHeldUse` is the broker's `ctx.heldUse` (`code-grant-subsystem.ts` publishes it). `needed` is true when the tab that asked, or another tab of its session,
shows a document of the origin that a plain HTTP server served (`../verifier/loaded-under-origin.ts`'s `onPlainHttp`) and the hold lists a group of the codes
asked for (`heldAtUse`); `ask` puts `askAboutUncheckedSource` to the person in the site's tab, over plain HTTP and with only those groups, through the hold's
`askAtUse` (`../verifier/unchecked-source.ts`): a group switched off, or every one on Not now, is revoked through its kind, and the rest are kept as given under
plain HTTP. Two uses of one site at once share one turn and are asked once; the load-time question keeps its own.

**A code grant records the kind of source the page came from.** `code-grant-request.ts` reads `loadedUnder(origin, caller)` before it shows the question and
returns it as `givenUnder` on the answer, which the broker's `use.request` records beside the grant; a question for a page that did not come from the verifier,
or one that cannot be read, records nothing. `caller` is the tab the question is drawn in, and `code-grant-subsystem.ts` gives `loadedUnderOrigin` that tab's web contents id (`ask-caller.ts`'s `tabIdOf`), so the
load recorded is the one the document that tab shows was served by, not the mount the site holds by then (`../verifier/README.md`).

**The code-grant question is the same for every code, and the page learns nothing before the answer.** `code-grant-words.ts` draws a row
for each group of each code the site asked for and has not been answered about (a group that several codes of the site's request word, answer and teach alike is one row, shown at the highest risk of the codes it covers, its detail naming every code, never a row that carries a daily budget), with `Answered by <provider> (<where>) · Integration L<n> ·
<who rated it>` or `No provider yet. You can choose one after allowing.`, and one generic row for a code no module describes, so a person
sees what would answer them while the page, which gets `null` after the answer for a code nobody provides, never does. A row of a group in `SITE_CHANNEL_GROUPS` (the page reader's `read`) opens its detail with what the group can send out, in the install prompt's words, so the person sees that a site given it can send what it sees through the addresses it reads. A row is named by
its position (`r0`, `r1`), never by its code, because a code may be 96 characters and a question cuts an id at 60. `code-grant-prompt.ts`
answers only for a pressed button: Escape, a closed tab, an abort and the toolbar wait all end the question as `closed`, and nothing is
recorded for them, so only a pressed Not now ends all asking for the visit. A group the question offered and an Allow or Only this time left switched off is declined for the visit too (the broker's `record`, for an answer recorded with `declineLeftOff`), and `code-grant-words.ts` draws no row for it, so the page's next `orivon.use` is not a second question about what the person just refused. `code-grant-request.ts` re-reads the plan when a question's
turn comes, because an Allow or a Not now in another tab of the site may have answered it, and shows nothing when nothing is left; it
settles at once when its page leaves or stops waiting, also while it waits for the turns ahead, because the frame's place for a question is
held until it does. The broker, not this directory, records the answer (`../../broker/transport/dispatch/use.ts`).

**A row can stand for several codes, and an answer to it is an answer to each.** A manifest declares the versions of a standard it can use (`IPFS_0_1`, `IPFS_0_2`, `IPFS_0_3`) so it takes the newest one present, and one switch for each would say the same words three times. `code-grant-words.ts` folds a row into an earlier one of another code when everything the row shows matches except the code: the icon, the words, who answers it and what it learns. A row with a daily budget (its own, or a figure through an integration) never folds, and two groups of one code never do. The folded row keeps the first code as its own and lists the others in `also`; its tag is the first code and how many more it covers, its detail begins `Covers <every code>`, and it is drawn at the highest risk of its parts. `code-row-pairs.ts`'s `pairsOf` is the one reading of a row: the answer of `code-grant-prompt.ts` and `install-consent-prompt.ts`, the archive restore of `../web3site-data/import-site.ts`, the wallet's rows and the website warning all read every pair, so switching a folded row on grants every group it covers, and off leaves all of them unasked. The site-info popup and Settings list what is held, one row per group of a code (`../permissions/site-uses.ts`), and do not fold.

**The question for a code keyed by namespace lists every answerer, because the ending of a name picks one after the grant.** A grant of `NAMES_0_1` is for the code, and the router (`../standards/standard-router.ts`) picks the provider of each call by the ending of the name asked, from the `keys` each provider serves. Naming the first provider alone would let an integration installed for another ending answer a name the person never saw it could answer. So for a module whose `keyedBy` kind is `namespace`, `code-grant-facts.ts` collects every provider that answers the group in the router's order (`CodeFacts.answerers`, a provider that serves several endings once, with all of them), and `code-grant-words.ts`'s `answeredDetail` writes one `Answered by <provider> (<where>) for <endings> · Integration ...` line for each, with `name-endings.ts`'s words (`.alt`, `every other ending` for the key `*`, `every ending` for a provider that declares none, six named and the rest counted), then one note that the ending picks who answers it and that a name system added later answers its own endings. For a group with a function that only the first resolver of an ending answers (`CodeFacts.firstAnswers`, read from `../standards/call-rules.ts`), the note says that only the first resolver of an ending answers, even when it is down, in place of the second half. The note is there with one answerer too, because the allowance stays when a resolver is added. `firstAnswererOf` in the same file answers the other question, which provider the router asks first for one ending, from the same order and the same keys; the wallet's send form reads it (`../wallet/send-answerer.ts`) to say whether Orivon's own resolver or an installed one answered a name, and a test sets it against the router's own choice. A site's question, the first visit's rows and an extension's install question (`../extensions/extension-code-grants.ts`) all draw it from `answeredDetail`; a code not keyed by namespace, and a group nothing answers, keep the single line of `providerDetail`. `connectionsRefresherOf` asks the score providers about every listed provider, so no line is drawn unrated that would be rated a moment later. The install question of a name resolver says the other half on its grant row (`../integrations/install-prompt.ts`): sites already allowed to look up names will reach it for the endings it serves. The answer the page gets is unchanged.

**A website that asks for a group a website is warned about is asked in the warning style.** The broker keys an ordinary website by its origin as it does a Web3site, so the question is the one place that tells them apart: `code-grant-prompt.ts` asks `isWeb3site` (the broker's `isRegisteredSync`, read when the question is built) about the asker, and an asker it cannot classify reads as a website, so a missing wiring can only add the warning. When the asker is not a registered Web3site and a row is a group of `website-warning.ts`'s table (the AI model's `respond` and the page reader's `read`), `codeGrantQuestion` draws the card in the warning style, leads its message with `WEBSITE_WARNING_LEAD`, puts `websiteWarningDetail` (what a Web3site's code is held to and a website's is not, then what the group lets the page do, once for each group) above the other lines, and asks for a second press on both buttons that accept, with the note `WEBSITE_WARNING_NOTE`. The test is on the rows, not on the door the question came through: `orivon.use` for the model raises the same question `LanguageModel` does, and a warning on the interface alone would leave the other door bare. A question for any other code, and one a Web3site is asked, is left as it is. A code that is to warn a website is one more entry of the table; nothing else carries the words, and they say what a Web3site's code is held to and what a website's is not, never what a Web3site does with its code.

**The missing-provider sheet opens after the page has its answer, and a failure of it is never the page's.** `code-grant-request.ts` hands the answer back,
frees the site's turn, and only then (a timer, after everything already queued) runs `afterAllow` for the codes the person left a group on;
`../../broker/transport/dispatch/use.ts` has by then recorded the grant, built the handles and returned, so the page is told `null` for a
code nothing provides at the same moment it would be with no sheet at all. `missing-provider-sheet.ts` asks the router again at its own
turn (`hasProvider`, for the principal the grant was given to) and reads the grants again, so a provider added, a grant taken back or a
page that left in the meantime ends in no sheet; it watches the asking tab, and the sheet ends with the page it was about. One sheet is
asked for each such code, in turn: Cancel (or a way out) ends the rest, Continue with Not now goes on to the next. A code no module
describes is not asked about (there is no module title to name, and the allow recorded nothing for it).
A private window (a private session) lists no Explore entry, because nothing found there could be added; with nothing else to choose between,
the sheet is a notice that says `Integrations cannot be added in a private window.` Other ways out arrive as `SheetEntrySource`s, which the
sheet lists above Explore (the catalogue's candidates, in [`../integrations/catalogue-sheet-source.ts`](../integrations/catalogue-sheet-source.ts), and a site's own copy, in [`../integrations/on-the-fly-sheet-source.ts`](../integrations/on-the-fly-sheet-source.ts), which is listed first and `preselected`, so Not now is not the choice the sheet opens on; a private window lists it too): a source that throws offers nothing, an entry's `choose` is told the asking tab's origin (`SheetChoice`), an entry cannot take the
place of Explore or Not now, and the list always leaves room for both. `open` is the same sheet for a code alone, asked in the tab in front.
