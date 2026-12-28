# `src/main/route/bridge/`: the loopback listener that carries every host where the computer's setting cannot be copied

**What lives here.** A third `front.ts` beside the name front and a tunnel profile's front. The sessions whose proxy setting the mirror
([`../proxy-mirror/`](../proxy-mirror/README.md)) cannot write as a script of its own, or whose copy Chromium's answers rejected, are set to it
(`fixed_servers` to its loopback port, bypassing `<-loopback>` and the names the launch's rules map to a non-public address), so that it decides every other host they ask for, as the computer's own setting
would. A host the name table puts on the integration path goes to the opener the name front uses (`createNameFrontOpen`), so the name chain is asked
on the route the bridge travels and the computer's proxy is never asked about it; a found name and every other name the verifier serves or is to
serve are refused before anything is asked; every other host is carried as the system says for its URL: through the proxy it names, handed the name as
Chromium would hand it, or straight to an address Chromium's resolver gave.

| File | Job | Durable or tied to Electron |
|---|---|---|
| `bridge-opener.ts` | The whole per-host decision, over the calls it is handed: found name refused, integration-path host to the chain's opener, held name refused, any other host to the computer's road; a 407 from the computer's proxy is counted, told to `onSignIn` (NTLM or Negotiate) and refused with its sentence | Tied to Electron: it reads the live record |
| `direct-addresses.ts` | Which addresses a straight connection may be made to: public ones, and for a host the computer itself treats as local, any | Durable: pure |
| `bridge-counts.ts` | What `orivon://report` says of the bridge: whether it listens, the name front's words for the integration-path hosts, the ordinary connections carried and made straight, each refusal word, the sign-ins met, and how many sessions were given the bridge's sign-in in advance and how many were not | Durable: pure |
| `bridge-sheet.ts` | What the sheet over a tab says when a load in a session on the bridge fails with Chromium's tunnel or proxy code: the word the bridge noted for the host and port, or `carry` when it noted none, as a fixed sentence; on a tunnel of its own, what its proxy answered for a site (`../site-refusals.ts`) | Durable: pure |
| `bridge-front.ts` | The listener assembled: `front.ts` with a secret of its own over the opener, the relay's carrier (`../name-relay/relay-opener.ts`, `createRelayCarrier`, `byName`) and the address rule | Tied to Node sockets, free of Electron |

[`../listening-front.ts`](../listening-front.ts) keeps it listening (a start that fails is tried again with longer waits), as it does the name front.

**What it depends on.** [`../front.ts`](../front.ts), [`../integration-opener.ts`](../integration-opener.ts), [`../../verifier/name-front.ts`](../../verifier/name-front.ts)
(`createNameFrontOpen`), [`../name-relay/`](../name-relay/README.md) (the carrier, the proxy answer, the failures' words),
[`../front-addresses.ts`](../front-addresses.ts) and [`../proxy-mirror/canaries.ts`](../proxy-mirror/canaries.ts) (the ordinary sites the system is asked about).

**What it must never import.** An `electron` value: the system's answer, Chromium's resolver and the name chain reach it as arguments, so a unit
test drives it against fakes and real loopback upstreams. Nothing here looks a name up by itself, signs in to a proxy, or logs or reports a host, an
address, a URL or a proxy entry: counts and fixed words only.

**Owner stream.** `broker`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
