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
