# Design notes: integrations

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A name resolver's contracts are checked once, at install, and never write.** `checkNameContracts` runs inside `checkItem`, so an install and an update
make the same check, with the words of an add or of an update (`inUpdate`). It first calls the static checks of `src/wallet/eth/name-call-check.ts`
with the installed integrations' claims, then reads each contract through `readDeclared` and hands the answers to `checkCode`. Only the three
verdicts of `checkCode` matter: a match installs, a mismatch refuses the whole install with nothing written and nobody asked, and `unread`
installs the contract unchecked and logs one line, because a node that is down, still syncing or not proving must not stop a person from adding
a resolver. The install question shows the contracts either way, so an unchecked contract is never a hidden one. The check reads and never
writes: the claims it compares with come from the registry's rows, and a refusal leaves them as they were. A build with no node to ask passes
no `chain`, and every contract is installed unchecked in it. What is installed is the declaration the person saw: a later version that asks
for nothing more is not applied (`integrationWideningFrom`), so its contracts are not read until one that widens passes this check.

**A port a declaration lists for its page's listeners belongs to the integration that declared it first.** `checkAll` (`item-run-checks.ts`) refuses, with nothing written and nobody asked, an install, an update or an unpacked load whose `tcp.listen` range overlaps a range another principal's installed row declares or an item checked before it declares (`listen-claims.ts`, read through `declaredListens`, the one reading the broker holds ports by). The words name the first port both ranges hold and say that another integration installed here holds it: no name and no extent, so a refusal tells no more than the person's Integrations page shows. A principal's own rows are left out of what it is compared with, so an update keeps the ports it declared, and removing an integration frees them. Without the check, the later declaration would end the earlier one's running listener when it arrived and leave neither able to listen there. *Provisional*: first come first held is the cheapest rule to reverse; what would settle it is the owner's call on whether a later declaration may take a port, which would need a question at install.

**[`private-follow.ts`](private-follow.ts): a standard switched off in the profile.** A private session snapshots `builtins.json` when it opens, so a built-in standard the person switched off in the profile afterwards would stay on in that window and be served there. `followProfile` also reads the profile's built-in choices (`readBuiltInChoicesIfPresent`) and switches off here each built-in standard row the profile has off, through the same enforced edit a removed source row gets, so everything that reacts to the person's own switch reacts to it. An off is followed and an on never is, as for installed rows: a private window gains nothing from the profile after it opened. No other built-in row is followed, and a `builtins.json` that is missing or cannot be read says nothing. The profile's own limit holds here too: while `builtins.json` cannot be used, the built-in standard rows are seeded on, so a standard the person switched off is served again until the file is mended (`blocked-lists.ts` words it for every built-in).

**A change is kept before it is announced.** `IntegrationsService` writes the files and only then swaps the rows and
tells the listeners, so a disk that refuses the change (`not-saved`) leaves the registry as it was. Whatever edit is
handed to `change`, the service refuses it when a built-in that was there is not there after: removal is the one thing a
built-in does not allow, whichever path asks (the domain command, a site's Delete, an uninstall, a revocation-list
entry, which turns it off at most).

**The badge is read from one predicate.** The page says 'Verified implementation' only when `isVerifiedImplementation` accepts
the record the install left (every vector that ran passed and at least one expected a value); a run that passed only refusals
shows its count without the badge, and a record without a run says 'Not checked'.

**A retired `web3.scoreProvider` stays in the settings file until its row would survive a restart.** `migrate-score-provider.ts` drops
the key only when the registry would read the row back at the next start (`survivesRestart`). A provider on this computer, a plain-http
address and an `ipfs://` address with a path are held by the registry until the browser quits, so their key stays and the row is rebuilt
from it at each start; dropping the key first would lose the person's provider at the next start. The migration takes a row served from
the browser's reserved name (source `own`) as the official provider's address.

**The migration reads an address of a scheme a listed package declares before that package's claim is registered.** The address bar knows a scheme only while a row of the registry claims it, and a start that is still adding the build's packages may run the migration before the package that serves the provider's scheme has its rows. `migrate-score-provider.ts` therefore reads an address as the bar does and, for text the bar would not open, by the schemes the listed packages declare (read as a claim of them would be, so a scheme the browser or the internet keeps is never one). The outcome is the same before the claim, after it and while it arrives, and a scheme no listed package declares and no row claims is still refused with the key kept.

## The install question: what starts off, and what an update lists

Every optional row starts on, except for an item that sets `readsStartOn` (`readsStartOnOf`: every AI agent, in its install question and in its update question, and the built-in agent's first question): there only a group that only reads starts on, and one that writes, spends, changes a name or publishes, or that the browser has no verdict on, starts off. Those questions say which rows start off and where to turn one on later in one fixed line (`READS_START_ON_WORDS`, added by `startsOffNote` when every integration of the question is one of these and a row of it starts off; the built-in agent's first question uses the same constant). An update question lists only what is new, so a group the person allowed before is not asked again and stays as they left it

## An integration's principal in the broker's ledger

A principal is registered with a manifest built from the installed declaration alone (`principal-manifest.ts`): its `capabilities` and the version its record holds. The site's current manifest never builds it, so a site that changes its manifest cannot move what the principal may hold before an update is accepted. At each start every installed principal that declares capabilities is registered again, before the packets are added and before anything runs; its persisted grants come back through that registration, checked against the declaration. A declaration that lists no capabilities is never registered: it can hold no grant a manifest would bound.

An install starts a principal from nothing (`broker.forgetOrigin`), registers it and grants each kind the person accepted through `grantChangedCapabilities`, which bounds each to the declared patterns; the undo list takes it back with `forgetOrigin`. An update registers the accepted declaration only after the answer. A kind asked about again is granted only when the answer held its row, a held kind that was not asked about is bounded to the new patterns, a kind the declaration drops is revoked, and a change of type forgets the old kinds first. `moveAtUpdate` returns what puts the entry back, which the update runs when a later step of it fails. The update of an Account or a Crypto asks first in one row, `update-keys`, which only the question holds: neither it nor a kind's row is written into the integration's record. It asks when the declaration moved and also when only the files did: a page declares no hash of its code, so `key-files.ts` stages the offered files once, for an integration of such a type declared as accepted, and compares their tree root with the root its record holds (read again at the apply, which refuses files other than the ones asked about); a content address is read once for the browser's run, and a version whose files cannot be fetched is not looked at, so nothing moves unasked.

## Removal

**Removal is fail-closed in its order.** The host ends and is waited for, the principal's code grants go, and only then the rows and the record, so a
failure part-way leaves an integration that is still listed and still ended, never one that is gone with its grants kept. What the principal's code kept in the
IPFS node is let go of after the row is unlisted and the grants are gone and before anything awaits again: until then a host can start on demand and pin, and
with the row gone none can. A node that cannot be asked is logged and does not stop the removal: the partitions are named anew either way, so the same
integration added again finds none of what it pinned. A standard that the integration
defined takes the grants on its code with it, on any principal and on every profile and lower minor of the code, before its row goes, so a disk that
refuses leaves the integration listed to be removed again; then it leaves the live registry, and the bundle goes with the site's last non-built-in
integration. Installs and removals share one queue, so a removal cannot run between the checks and the writes of an install.

The wallet's records of the principal go with its grants, before the row is unlisted, and a wallet that is not running never refuses the removal: the forget is written down in the lists the wallet's stores keep for a forget they cannot make (`principal-wallet.ts`), each taking only what was made at or before the removal, so a record the integration makes when it is added again is never taken. The address choices carry no time and go at once, while they can only be the removed integration's. Only a forget that cannot be written down at all leaves the integration listed (`not-saved`). A library calls nothing and has nothing written down for it.

## An update that asks for nothing more: which move a look makes

A look (`check`, the standing watch and the open-tab check) moves a version with no question when every integration of the site is declared as it was accepted and only the files differ (the tree root of the offered files is not the one pinned). It takes the one path a reload takes (`moveChecked`): who publishes the site is read again inside the install's turn, the plan is made again and found to be the version looked at, the integrations are tested over the new files (a page integration in a host, pinned for the purpose), and only then are the files pinned and the records written. What differs from a reload is that no one is told by a sheet: a name that moved meanwhile is left to the next look, a `.eth` name no proving node checked is refused, and a refusal goes to the report (`update-not-applied`, fixed words, the site only in the log).

Three kinds of update stay with the person. A version that asks for more asks, as before. An Account or a Crypto whose files moved asks even though its declaration is the one accepted (`key-files.ts`). A declaration that differs without asking for more (a rename, a narrower list, the contracts a name resolver lists) is left to a reload: `integrationWideningFrom` does not measure everything a declaration says, so moving one unasked would move what the person never saw.

A version refused at its tests is remembered by the root of its files and its offered key, in memory, one for each site: the look after it finds the same files and leaves them alone until other files are offered, so a failing version is not fetched and tested at every look. A refusal that says nothing of the files (the site did not answer, the write failed, the files moved while the move ran) is not remembered, and a reload tries the version again whatever was remembered. Reading the root of a site that is not served from a content address fetches its files at each look; a content address is read once for the browser's run (`key-files.ts`).
