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
