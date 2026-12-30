# Design notes: consent

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A row names the first provider of the person's order that is not switched off.** [`code-grant-facts.ts`](code-grant-facts.ts) reads the provider of each row from the standards, and skips one whose `CodeProvider.switchedOff` says so: the router goes on past a provider that answers every call `unavailable` (the light client's providers while the person or the run has it off), so the question names the provider that would answer the call, never one that is off. The Integrations page reads the same `switchedOff` (`../integrations/detail-facts.ts`, set on a row as `PageRow.switchedOff`), so the path over a code's rows skips what the question skips; and `codeFactsOf` takes the caller the facts are read for, so a site's Uses row names the integration the router gives that site alone, as the call is answered.

**Each caller's closures are built where its sender frame is.** `../../broker/transport/ipc.ts` and `../install/manifest-hint.ts` build them independently,
at the two places an Electron sender frame actually exists, rather than sharing one Electron-typed helper across a boundary neither side should depend on.

**A code's row says the site defines it when the code names the asking site as its definer.** `code-grant-prompt.ts` reads `mayDefine` for that alone:
a code the site defines has no definition in the browser until the person adds the site's `standard` entry, so its row says who defines it and that
nothing answers it yet. No grant decision reads it.

**A row can stand for several codes, and an answer to it is an answer to each.** A manifest declares the versions of a standard it can use (`IPFS_0_1`, `IPFS_0_2`, `IPFS_0_3`) so that it takes the newest one present, and one switch for each would say the same words three times. `code-grant-words.ts` folds a row into an earlier one of another code when the icon, the words and who answers it match. Nothing else folds. A row with a daily budget (its own, or a figure through an integration) never does, because its number is its own; two groups of one code never do, because the code could tell them apart where the person could not; and the row of a code no module describes never does. Versions of a group that word what it learns differently still fold, since the person is asked the same thing: the folded row's detail lists each distinct line of what the parts learn once, in the order of the codes, so no version's reading hides behind another's.

The folded row is the earlier row of the two. It keeps that row's code as its own and lists the others in `also`; its tag is the first code and how many more it covers (`IPFS_0_1 +2`), its detail begins `Covers <every code>` in place of the line a long code would have and ends with the learns lines, and it is drawn at the highest risk of its parts (a softened row at the softened level of that highest part), listed where the riskiest-first order puts that risk. The first visit's room (`MAX_CHOICES`) counts folded rows, so a version folded into another costs no room.

`code-row-pairs.ts`'s `pairsOf` is the one reading of a row, so the words and every reader of an answer agree on what a switch decides: the answers of `code-grant-prompt.ts` and `install-consent-prompt.ts`, the restore of an archive's code grants in `../web3site-data/import-site.ts`, the rows the wallet is told of (a folded row hides none of its codes from `onlyWalletRows`), and the website warning. Switching a folded row on grants every group it covers and off leaves all of them unasked; the broker declines a group the person left off for the visit by what the plan offered, so a folded row needs no rule of its own there.

The site-info popup lists what is held the same way (`../permissions/site-uses.ts` reads `broker.use.granted`, not the question's rows): `foldUseRows` joins held rows of different codes that show the same icon, words and answerer into one, which names every code it covers and lists each distinct learns line in its detail, as the question's row does. A row that differs in what is held never folds: a group given only this time, a group of a standard switched off in Settings, and a metered group, whose limit is its own. Switching a folded row off takes back every group it covers, one `broker.use.revoke` each, and switching it on again grants each of them. The rows that are not drawn, which the wallet, the daily limits and the choice of address read, stay one per group (`usesFor`); only what the popup draws (`SiteInfo.uses`) is folded. Settings lists only the metered groups a site holds, which never fold.

**A question for a wallet code is drawn after the first list of every installed Account being read has ended, or after the wait for it.** `code-grant-prompt.ts` asks the wallet for its offer, and when the question is to be drawn and `WalletConnect.firstListsEnd` hands out a wait (the first list of an installed Account is being read and has never failed: a host that is starting), it waits for it as far as `ACCOUNT_LISTS_WAIT_MS` and the end of the page or of the ask, and asks the wallet for its offer again before drawing, so the picker names the Account from the first draw and the first press meets the whole list. The wait covers every installed Account being read for the first time, whether or not it can answer the asked code, and an Account whose first read failed once is never waited for again. A silent connect whose first offer is ready is never delayed. A Level 4 site's connect whose Account is still starting has no silent first offer, so it waits as a question does and is then answered silently when the second offer allows it, as the Level 4 rule says, and is never shown a question because an Account was slow; `tests/code-grant-prompt-first-lists.test.ts` holds it (the unit that answers without a question when the offer made after the wait is a silent one). The wait is the question's own, never a hold on a button: the guard is the panel's, counted from the draw. A page can time an Account host's first start, up to `ACCOUNT_LISTS_WAIT_MS`, from when its question is drawn, and that hints at which Account types are installed, since hosts differ in how long they take to start; the draw is not rounded to fixed steps, and that signal is accepted (`docs/architecture/security-model.md`). Past the wait the question is drawn without the Account and the Account joins it through the follow below, with the guard started over. The wait is logged in closed words (it ended, or it did not end within the wait) and names no Account.

**An open question for a wallet code is changed in place when the wallet's Accounts change, and only its lines, its picker and the switch for an address of the site's own may change.** `code-grant-follow.ts` asks the wallet for its offer again when it says an installed Account's list came in (the question's listening is also what makes the wallet read again an Account whose first list failed, `../wallet/installed-accounts.ts`'s `follow`), draws the question from it and, when the lines, the picker or its heading differ, hands the difference to the open question (`QuestionChange` in `../shell/question/question-spec.ts`, taken by `ask-question.ts`'s `follow`). The buttons, the rows, the guard and the origin are not in a change, so a late list can never alter what the person is granting. A question drawn with no offer gains, with the offer's first read, the same switch for an address of the site's own that a question drawn with the offer has, in the same words and with the same answer (`separate` is the person's tick); a change adds that switch and never takes it away or rewords it, since the person may have ticked it already. The panel draws the question again with the person's switches, their tick and their pick kept while the pick's entry is still listed, and the arming guard starts over so no press, and no tick of the switch, lands on a row that has just moved. An answer is settled against the offer the question was last drawn from: the follow reports whether the open question took a change, and one that was answered or ended first takes none, so the answer the person gave stands whatever the wallet says after it. Looks at the wallet are made one after another, and each reads the wallet as it is then.

**A row of a channel group states what the group can send out, and a row is named by its position.** A row of a group in `SITE_CHANNEL_GROUPS` (the page reader's `read`) opens its detail with what the group can send out, in the install prompt's words, so the person sees that a site given it can send what it sees through the addresses it reads. A row is named by its position (`r0`, `r1`), never by its code, because a code may be 96 characters and a question cuts an id at 60.

**An integration that may ask is asked about one address at a time, and a yes widens the grant it already holds.** `ask-connect.ts` is the order of things and `ask-connect-prompt.ts` the words and the panel. What may be asked is `../../broker/policy/ask-connect.ts`: the host and the one port the page named, judged against the resolved address, never a wildcard. The question is the grant question for that one pattern (`describeGrantRequest`, so a loopback or home-network address is a high risk with two presses) with one more line, that the integration is asking while it runs. It is drawn in the tab in front, since an integration host has no tab of its own. One question is put at a time for an integration; connects naming the same address share it; a pressed Deny is remembered for the run and Escape or a closed tab is not; at most `MAX_QUESTIONS` (provisional) are put in a run. A yes is written after the manifest and the held grant are read again, as `[...held, pattern]` through `broker.grant`, so the connect check, the rows and their revoke, and the persistence of the grant work as for any pattern of `tcp.connect`; a kind the person switched off is not asked back on.

**A question that knows the tab that asked has the shield read for that tab, unless another tab on the site is stricter; a tab that does not show the site yet gives its badge and nothing more.** The first-visit question hands the softening lookup the web contents id of the tab whose hint raised it (`tabIdOf` in `ask-caller.ts`), because looking a tab up by the site it shows finds none while the tab's document has not committed yet, and a question drawn then showed no badge. `questionTabOn` (`../shell/shell-softening.ts`) still lets a tab that shows the site from a server nothing checked decide first, since the grant belongs to the site and any such tab can use it; with none, the asking tab decides when it shows the site too, and otherwise the first tab that shows it. When no tab shows the site, the asking tab is read for the badge alone (`badgeOnly`): its document has not committed, so what the bar will mark it is not known, and a row is neither softened nor a connection unlocked on the mount's word. With no asker known the tabs alone decide.


## One question for identical requests

`shared-question.ts` is the question identical requests wait on together (an address asked about, a capability a page requests). It is withdrawn only
once every one of them has given up, and each stops waiting when its own signal says so: one caller's deadline says nothing of another's.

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
`../../broker/transport/ipc.ts` and `../install/manifest-hint.ts` build the closures, each where its sender frame is ([DESIGN.md](DESIGN.md)).

**An app's forked child asks in the site's own tab, and in none when the site has none.** A child runs in a hidden page of its own (`../children/child-host.ts`), so the
`contents()` of its caller is no tab and `askQuestion` would draw the question in the tab in front, which may be another site's, with the
keyboard taken. `hidden-page-caller.ts`'s `inSiteTab` replaces such a caller with a caller for a live tab of the site the child runs for (the one in front first,
`ctx.openTabs`), built by `hidden-page-wiring.ts`, before the question is watched: `code-grant-request.ts` does it for `orivon.use` and
`request-grant-subsystem.ts` for `app.requestGrant`. The question is then drawn in that tab, waits for it when another tab is in front, and ends with that
tab's page, as a page's own question does. With no tab of the site open nothing is drawn: `orivon.use` rejects `closed` and `app.requestGrant` resolves false. Only a child host is
replaced: another page that is not a tab keeps asking in the tab in front, as a caller that names none does. A widget's page
(`../newtab/widget-pages.ts`) is the exception: it is no tab and has none to ask in, so `inSiteTab` refuses it (`orivon.use` rejects `closed`, `app.requestGrant`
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
- **A hosting suffix keeps the tenant's label.** `s3.amazonaws.com` is itself three labels, so a
  plain cut would drop the bucket name and show what reads as Amazon's own domain. The window
  widens to the registrable name the public suffix list's private section gives (`tldts`), or to
  one label past `RECOGNISED_PRIVATE_SUFFIXES` for suffixes that list does not carry. On
  `amazonaws.com` and `windows.net`, where neither can tell, the whole host is shown.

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

**[`given-sites.ts`](given-sites.ts) answers for the sites the default profile gives permissions to** ([ADR-0300](../../../docs/decisions/ADR-0300-the-default-profile-gives-named-sites-named-permissions.md)).
It wraps the four prompts and nothing below them, so the flows, the grants and the records are the ones an answered question makes. The answer is never half the person's: a question half answered
from the list would show the other half and read their dismissal of it as an answer to both. The groups of a declared code that the list lacks are the exception, since leaving one off the first question refuses nothing. A switch-off of a capability is a declined
capability, which the flows already leave out of the question, but not every way to take one back records a refusal, and a code grant leaves none at all. So [`given-record.ts`](given-record.ts) notes what
the site holds, at the start and on every change of its grants: what is in the record and not held was taken back. It also notes a site refused whole, because "Ask again" takes that off its own list. The two resets a person can ask for (the site's data deleted, every site's permissions
cleared) forget the record, and a call that misses that only makes the site ask.
`loadedAsNamed` says whether the page is the site's: it trusts the integrations that read pages, as every question here does, and asks more of the name than `loadedUnderOrigin`, which only says what a grant records.

**[`broad-grants.ts`](broad-grants.ts): a broad grant is one the risk table calls broad.** A grant given while a site's
files were checked is asked about once more the first time the site loads from a server, if it is high risk. `isBroadGrant`
asks `../../standards/risk-table.ts` for the grant's risk and answers from the broad risk (8), the table the prompts read, so
the colour of a row and the question cannot disagree about a grant the table calls broad; `tests/risk-table-agreement.test.ts`
fails when the table and the wording of a grant do. A narrow grant (a named host, a private folder, a screen share chosen again each time) is not asked about; a camera
or a microphone is, although the table keeps its row below broad, because a held grant of either is used with no question. The
thresholds of the table are *provisional* until a real prompt has shown them to people
(`ADR-0156-four-risk-levels-and-softening-by-web3-score`). `grantKey` names a grant for confirmation as its kind and its sorted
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
shows a document of the origin that a plain HTTP server served (`../verifier/loaded-under-origin.ts`'s `onPlainHttp`) and the hold lists a group of an asked
code whose standard is on (`heldAtUse`); `ask` puts `askAboutUncheckedSource` to the person in the site's tab, over plain HTTP and with only those groups, through the hold's
`askAtUse` (`../verifier/unchecked-source.ts`): a group switched off, or every one on Not now, is revoked through its kind, and the rest are kept as given under
plain HTTP. Two uses of one site at once share one turn; the load-time question keeps its own.

**A code grant records the kind of source the page came from.** `code-grant-request.ts` reads `loadedUnder(origin, caller)` before it shows the question and
returns it as `givenUnder` on the answer, which the broker's `use.request` records beside the grant; a question for a page that did not come from the verifier,
or one that cannot be read, records nothing. `caller` is the tab the question is drawn in, and `code-grant-subsystem.ts` gives `loadedUnderOrigin` that tab's web contents id (`ask-caller.ts`'s `tabIdOf`), so the
load recorded is the one the document that tab shows was served by, not the mount the site holds by then (`../verifier/README.md`).

**The code-grant question is the same for every code, and the page learns nothing before the answer.** `code-grant-words.ts` draws a row
for each group of the codes the site asked for, not yet answered (DESIGN.md: alike rows fold), with `Answered by <provider> (<where>) · Integration L<n> ·
<who rated it>` or `No provider yet. You can choose one after allowing.`, and one generic row for a code no module describes, so a person
sees what would answer them while the page, which gets `null` after the answer for a code nobody provides, never does. Rows of `SITE_CHANNEL_GROUPS` groups and the ids of rows: DESIGN.md. `code-grant-prompt.ts`
answers only for a pressed button: Escape, a closed tab, an abort and the toolbar wait all end the question as `closed`, and nothing is
recorded for them, so only a pressed Not now ends all asking for the visit. A group the question offered and an Allow or Only this time left switched off is declined for the visit too (the broker's `record`, for an answer recorded with `declineLeftOff`), and `code-grant-words.ts` draws no row for it, so the page's next `orivon.use` is not a second question about what the person just refused. `code-grant-request.ts` re-reads the plan when a question's
turn comes, because an Allow or a Not now in another tab of the site may have answered it, and shows nothing when nothing is left; it
settles at once when its page leaves or stops waiting, also while it waits for the turns ahead, because the frame's place for a question is
held until it does. The broker, not this directory, records the answer (`../../broker/transport/dispatch/use.ts`).

**The question for a code keyed by namespace lists every answerer, because the ending of a name picks one after the grant.** A grant of `NAMES_0_1` is for the code, and the router (`../standards/standard-router.ts`) picks the provider of each call by the ending of the name asked, from the `keys` each provider serves. Naming the first provider alone would let an integration installed for another ending answer a name the person never saw it could answer. So for a module whose `keyedBy` kind is `namespace`, `code-grant-facts.ts` collects every provider that answers the group in the router's order (`CodeFacts.answerers`, a provider that serves several endings once, with all of them), and `code-grant-words.ts`'s `answeredDetail` writes one `Answered by <provider> (<where>) for <endings> · Integration ...` line for each, with `name-endings.ts`'s words (`.alt`, `every other ending` for the key `*`, `every ending` for a provider that declares none, six named and the rest counted), then one note that the ending picks who answers it and that a name system added later answers its own endings. For a group with a function that only the first resolver of an ending answers (`CodeFacts.firstAnswers`, read from `../standards/call-rules.ts`), the note says that only the first resolver of an ending answers, even when it is down, in place of the second half. The note is there with one answerer too, because the allowance stays when a resolver is added. `firstAnswererOf` in the same file answers the other question, which provider the router asks first for one ending, from the same order and the same keys; a test sets it against the router's own choice. A site's question, the first visit's rows and an extension's install question (`../extensions/extension-code-grants.ts`) all draw it from `answeredDetail`; a code not keyed by namespace, and a group nothing answers, keep the single line of `providerDetail`. `connectionsRefresherOf` asks the score providers about every listed provider, so no line is drawn unrated that would be rated a moment later. The install question of a name resolver says the other half on its grant row (`../integrations/install-prompt.ts`): sites already allowed to look up names will reach it for the endings it serves. The answer the page gets is unchanged.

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
