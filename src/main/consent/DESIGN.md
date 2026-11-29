# Design notes: consent

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A row names the first provider of the person's order that is not switched off.** [`code-grant-facts.ts`](code-grant-facts.ts) reads the provider of each row from the standards, and skips one whose `CodeProvider.switchedOff` says so: the router goes on past a provider that answers every call `unavailable` (the light client's providers while the person or the run has it off), so the question names the provider that would answer the call, never one that is off. The Integrations page reads the same `switchedOff` (`../integrations/detail-facts.ts`, set on a row as `PageRow.switchedOff`), so the path over a code's rows skips what the question skips; and `codeFactsOf` takes the caller the facts are read for, so a site's Uses row names the integration the router gives that site alone, as the call is answered.

**Each caller's closures are built where its sender frame is.** `../../broker/transport/ipc.ts` and `../install/manifest-hint.ts` build them independently,
at the two places an Electron sender frame actually exists, rather than sharing one Electron-typed helper across a boundary neither side should depend on.

**A code's row says the site defines it when the code names the asking site as its definer.** `code-grant-prompt.ts` reads `mayDefine` for that alone:
a code the site defines has no definition in the browser until the person adds the site's `standard` entry, so its row says who defines it and that
nothing answers it yet. No grant decision reads it.

**An open question for a wallet code is changed in place when the wallet's Accounts change, and only its lines and its picker may change.** `code-grant-follow.ts` asks the wallet for its offer again when it says an installed Account's list came in, draws the question from it and, when the lines, the picker or its heading differ, hands the difference to the open question (`QuestionChange` in `../shell/question/question-spec.ts`, taken by `ask-question.ts`'s `follow`). The buttons, the rows, the guard and the origin are not in a change, so a late list can never alter what the person is granting. The panel draws the question again with the person's switches, their tick and their pick kept while the pick's entry is still listed, and the arming guard starts over so no press lands on a row that has just moved. An answer is settled against the offer the question was last drawn from: the follow reports whether the open question took a change, and one that was answered or ended first takes none, so the answer the person gave stands whatever the wallet says after it. Looks at the wallet are made one after another, and each reads the wallet as it is then.
