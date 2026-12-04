# `src/packages/helios/integration/`: what the Helios page runs

**What it is.** One hidden page per the declaration `helios` (`network-node`, `hosting: 'page'`), which provides three codes. Nothing starts when the page loads: a Helios client starts at the first call of a code and is stopped after ten minutes without one (`chain-source.ts`).

| File | Job |
|---|---|
| `declaration.ts` | The manifest and the declaration: the three codes, and `capabilities` (`net.https.connect` for `*:443` and `localhost:*`, `net.tcp.connect` for `localhost:*`) |
| `pages.ts` | The hidden page and the package's own page |
| `helios-host.ts` | The page's script: one source and one implementation for each code |
| `chain-source.ts` | One network's source: the client of the verifier (`light-client/light-client.ts`) started over the page's `fetch`, with Orivon's servers, stopped when idle |
| `checkpoints.ts` | The checkpoint a client starts from: the release's, the newest the client reported (kept in the page's storage) or one the beacon servers agree on |
| `ccip.ts` | The offchain lookup a call follows: https on 443, a redirect only within the origin, a size and a time cap |
| `chain-implementation.ts` | The functions of one code: the request each asks the client, how its reply becomes the module's value, what is said proven |

**Who proves an answer.** The page, and only for an answer its client checked: `answerEthRpc` (`../../../protocols/verifier-host/eth-rpc.ts`) reports `proven` for a method the client verifies (`PROVEN_METHODS`, which holds a log query as proven present, never complete), and `chain-implementation.ts` calls `context.prove(block)` for it. The router hands that to a
caller that asked for proof and to no other. The execution servers' word for history older than the client follows (`getLogs`, `getTransaction`, only for `proof: 'with'`), a fee estimate and a send are never marked proven. A restart or a stall never sends a partial answer: a request waits for the client to be synced and fails `unavailable` when it is not.

**What a failure is called.** A request the client cannot take is refused `invalid` (a refusal, which ends the router's walk), and a log range or a count that is too large is told `limit`, which is what the install's tests of the code ask for: a call the browser routes reaches its asker as `unavailable` from any installed node, with the words that say what to ask instead. Bytes that are no signed transaction are refused before a client starts.

**An offchain lookup** is followed only by a call that did not say `ccipRead: false`; the chains of an agent or a protocol say it, and then the revert's own data is the answer.

**Not yet here.** Gnosis Chain's codes, the person's own servers and the Settings that name them, the package's icon: the next lane, with the switch that lists the package.
