# Design notes: consent

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A row names the first provider of the person's order that is not switched off.** [`code-grant-facts.ts`](code-grant-facts.ts) reads the provider of each row from the standards, and skips one whose `CodeProvider.switchedOff` says so: the router goes on past a provider that answers every call `unavailable` (the light client's providers while the person or the run has it off), so the question names the provider that would answer the call, never one that is off.
