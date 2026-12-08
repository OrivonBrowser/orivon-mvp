# `src/packages/helios/integration/`: what the Helios page runs

**What it is.** One hidden page per the declaration `helios` (`network-node`, `hosting: 'page'`), which provides four codes. Nothing starts when the page loads: a Helios client starts at the first call of a code and is stopped after ten minutes without one (`chain-source.ts`).

| File | Job |
|---|---|
| `declaration.ts` | The manifest and the declaration: the three codes, and `capabilities` (`net.https.connect` for `*:443` and `localhost:*`, `net.tcp.connect` for `localhost:*`) |
| `pages.ts` | The hidden page and the package's own page: the form for the servers and the place for the carry's words |
| `helios-host.ts` | The hidden page's script: the carry, then one source and one implementation for each code; a change the person saves on the package's page gives Ethereum's client back |
| `gui.ts` | The package's own page's script: shows the saved choice and the carry's words, checks and saves a choice. Only the page's storage is its own; it reaches nothing |
| `servers.ts` | The person's servers as the page keeps them (`helios.settings`), the servers a client started now asks, and the waiting state of a choice an earlier setting could not fill. Pure |
| `server-checks.ts` | What the package's page checks of a typed list, and which addresses the declaration reaches (this computer, the internet over https on 443) |
| `settings-model.ts` | The words of the carry and what saving the form does, apart from the document |
| `carry.ts` | The page's half of the carry of the earlier settings: the door's three answers, keeping the offer, and the gate a client waits at |
| `gnosis-build.ts` | Gnosis Chain's client as the page loads it: the glue imported and the WebAssembly compiled from the packet's own files (`orivon-helios-gnosis/`), which the packet's hash covers |
| `gnosis-checkpoints.ts` | The checkpoint Gnosis Chain's client starts from: none ships with a release, so each start fetches one that Orivon's two beacon servers agree on (or the person's one beacon server alone) |
| `chain-source.ts` | One network's source (Ethereum, a test network or Gnosis Chain, whose client stops after five minutes without a read): the client of the verifier (`light-client/light-client.ts`) started over the page's `fetch`, with the servers it is given (Orivon's unless Ethereum's choice says otherwise), stopped when idle or at once when released |
| `checkpoints.ts` | The checkpoint a client starts from: the release's, the newest the client reported (kept in the page's storage) or one the beacon servers agree on |
| `client-condition.ts` | What a client's state says to the row's health: a failed client is reported at once as a standing condition (`orivonIntegration.condition(id, words, { standing: true })`) with its reason, cleared when the client is running again or released |
| `test-seam.ts` | What a test build lends the page through `orivonIntegration.testValue('orivon.helios')`: the beacon servers to ask in place of Orivon's and how old the release's checkpoint is taken to be; and the page's `orivonHeliosCheckpoint` global, which a spec reads through the host seam. Nothing is lent in a packaged build |
| `ccip.ts` | The offchain lookup a call follows: https on 443, a redirect only within the origin, a size and a time cap |
| `chain-implementation.ts` | The functions of one code: the request each asks the client, how its reply becomes the module's value, what is said proven |

**Who proves an answer.** The page, and only for an answer its client checked: `answerEthRpc` (`../../../protocols/verifier-host/eth-rpc.ts`) reports `proven` for a method the client verifies (`PROVEN_METHODS`, which holds a log query as proven present, never complete), and `chain-implementation.ts` calls `context.prove(block)` for it. The router hands that to a
caller that asked for proof and to no other. The execution servers' word for history older than the client follows (`getLogs`, `getTransaction`, only for `proof: 'with'`), a fee estimate and a send are never marked proven. A restart or a stall never sends a partial answer: a request waits for the client to be synced and fails `unavailable` when it is not.

**What a failure is called.** A request the client cannot take is refused `invalid` (a refusal, which ends the router's walk), and a log range or a count that is too large is told `limit`, which is what the install's tests of the code ask for: a call the browser routes reaches its asker as `unavailable` from any installed node, with the words that say what to ask instead. Bytes that are no signed transaction are refused before a client starts.

**An offchain lookup** is followed only by a call that did not say `ccipRead: false`; the chains of an agent or a protocol say it, and then the revert's own data is the answer.

**The servers.** Orivon's, or the person's: the person's replace Orivon's for the field they fill, are never added to them, and Orivon's are not asked when theirs fail. Ethereum and Gnosis Chain each have a choice of their own (`helios.settings`, `helios.gnosis-settings`), and one never reaches the other; the test networks' clients ask their own. The package's page saves it in the storage the hidden page shares, and a client started after it asks the new servers. A person's beacon server is also the only voice for a checkpoint that has aged out. A copy of the package that serves a site on its own tunnel keeps nothing of this page's choice, so it asks Orivon's servers, through that tunnel; while the person has servers of their own the page says so (`TUNNEL_WORDS`).

**The carry.** The hidden page asks the browser's door once at load (`carry.ts`), before any client can start. "None" (a 404) means nothing was offered; "not ready" (a 503) is asked again for as long as the page runs, slowly (`src/integrations/offer-wait.ts`, as the other packages' pages ask), is never read as "none", and shows on the package's row as a report that the carry waits; a later offer starts Ethereum's client with no restart; an offer is kept in one write each for the carry's note and the settings, the settings last, and a choice the page already holds is never written over. A client of Ethereum waits at the gate until the door has answered, and is refused `unavailable` when the carry could not end (the row says so, and the next start is offered the settings again), or while a field of the person's has no address to ask (`pending`): it never starts on Orivon's servers for a person who chose their own.

**Gnosis Chain.** `GNOSIS_NET_0_1` answers the functions the module declares (`GNOSIS_FUNCTIONS`); a call follows no offchain lookup and answers its revert data, and a send is answered as Ethereum's. A client that fails to start answers the waiting read with its reason at once. A test build may lend the instant the client reads as the time (`gnosisClockMs`), so answers recorded from the chain are replayed.
