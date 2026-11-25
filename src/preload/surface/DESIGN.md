# Design notes: surface

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**`NO_BUDGET` is how the page says "the person or the wallet ends this", never "ignore the deadline".** A question (`use.request`, `pay.request`) and a wallet shim's request
(`compat.ethereum`, `compat.bitcoin`, `compat.nostr`, `compat.webln`) always send it: each waits for a person, and then for an Account, for as long as they take, and a clock here
would only turn a slow answer into a refusal. [`control-call.ts`](control-call.ts)'s `raceTimeout` arms no timer for a budget that is not finite, because a timer given `Infinity`
fires at once.

**`use.call` sends no budget only for the functions its code lists as having no deadline.** The broker's `use.request` answer carries, per code, the names of its non-streaming
functions whose module gives no deadline (`CodeHandleSpec.noDeadline`); [`use.ts`](use.ts) keeps them per code and picks `NO_BUDGET` for those and `TIMEOUT_MS.useCall` for every
other function. The list is a convenience for the page's own wait, not a grant of time: the broker applies the module's deadline to a function that has one whatever the envelope
says, so a page that changed the list, or the budget, would only lose its own transport-level `timeout`. A stream, a long poll, a dial, a file and a grant keep the bound they have.
`tests/use.test.ts` keeps `useCall` above `USE_LIMITS.maxCallMs`, so the broker's own `timeout` always reaches the page first.
