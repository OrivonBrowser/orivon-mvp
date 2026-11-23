# Design notes: consent

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A row names the first provider of the person's order that is not switched off.** [`code-grant-facts.ts`](code-grant-facts.ts) reads the provider of each row from the standards, and skips one whose `CodeProvider.switchedOff` says so: the router goes on past a provider that answers every call `unavailable` (the light client's providers while the person or the run has it off), so the question names the provider that would answer the call, never one that is off. The Integrations page reads the same `switchedOff` (`../integrations/detail-facts.ts`, set on a row as `PageRow.switchedOff`), so the path over a code's rows skips what the question skips; and `codeFactsOf` takes the caller the facts are read for, so a site's Uses row names the integration the router gives that site alone, as the call is answered.

**Each caller's closures are built where its sender frame is.** `../../broker/transport/ipc.ts` and `../install/manifest-hint.ts` build them independently,
at the two places an Electron sender frame actually exists, rather than sharing one Electron-typed helper across a boundary neither side should depend on.

**A code's row says the site defines it when the code names the asking site as its definer.** `code-grant-prompt.ts` reads `mayDefine` for that alone:
a code the site defines has no definition in the browser until the person adds the site's `standard` entry, so its row says who defines it and that
nothing answers it yet. No grant decision reads it.
