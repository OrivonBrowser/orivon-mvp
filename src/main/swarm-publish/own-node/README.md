# `src/main/swarm-publish/own-node/`: the Swarm node the person runs, and how little of it is believed

**What lives here.** The rules for a node the person names on the Swarm package page, so that `upload`, `feedCreate`, `feedUpdate` and `batches`
of `SWARM_0_2`'s `publish` group can go through it (`../README.md`, Through a node of the person's own). Naming a node never chooses it: which node
publishes is the person's choice alone.

| File | What it is |
|---|---|
| `address.ts` | The address as written: an origin and nothing else. A node on this computer or a home network (`localhost`, or an address of numbers) is asked directly, over http or https; any other is https and goes by the person's route. A path, a query, a user name, plain http outside this computer and the home network, and a name that only means something on a network are refused, in fixed words. Pure |
| `reach.ts` | A name that is not an address of numbers is looked up, and refused if any answer is inside; through a tunnel the far end resolves it and only the spelling is judged |
| `token.ts` | What a bearer token is made of, and the one place a token is taken out of text before it reaches a log or an error |
| `bounded.ts` | The cap on an answer in bytes (declared and streamed) and on a request in time |
| `node-fetch.ts` | The one `fetch` through which the node is asked: its own origin and no other, the token as the one header, no redirect followed, every answer bounded, the token out of what it throws, and an answer to a request by a name judged by the address it came from (`../../standards/web-fetch/connection-watch.ts`) |
| `bee-check.ts` | Whether what answers is a Bee node: `/health` with a version made of digits, and `/stamps` as a list, before the address is kept |
| `read-back.ts` | What an upload or a feed manifest holds, read from the node's chunks and verified, and whether it is what was sent |
| `store.ts` | The address and the choice, in a small file in the profile folder (none in a private session) |
| `service.ts` | What the Swarm package page may do (check and keep, choose, forget) and the handle the publisher asks; keeps the token in the credential vault |
| `words.ts` | The fixed sentences about the node: none repeats the address or the token, and no answer of a node is put into one |

The internal-page domain the Swarm package page speaks to is the package's (`src/packages/swarm/main/own-node-domain.ts`), over `service.ts`; nothing in it is private-window reachable.

## Design notes

- **A node the person names is not trusted with more than its answers.** Its answers are bounded, a reference it returns is 64 hexadecimal
  characters or the upload failed, nothing it says is shown as markup, and the files it holds are read back and verified against the reference.
- **The address holds no key.** A path is refused so that what the browser writes to disk in the clear is an origin; the token is the credential,
  and it is sealed by the system keyring (for this run only, with a note, where there is none).
- **A token goes to the node it was typed for.** Checking another address does not carry the token over; a kept token is dropped before the address
  of another node is written.
- **A local address is not tunnelled.** A node on this computer or a home network is dialled by `createLocalRpcFetch`, which dials only such
  addresses; a name goes by the person's route, and a name that now leads inside is refused each time it is judged (every 30 seconds at most).
- **A name is judged where it connected, not only where it led.** The lookup runs before the request and the network stack looks the name up again for
  it, so a name whose answer changes between the two (a record with no lifetime) passes the lookup and connects to this computer or a local network.
  The session reports the address each answer came from, and `node-fetch.ts` judges it as `web-fetch` does a page's (`isPublicUnicast`): an answer
  from any other address, or from none the browser could name, is cancelled before its body is read, the call fails in words that name the node, and
  the name is looked up again before the next request. `Roads.connections` is how the answers are judged and which road each request leaves by: through
  a tunnel the far end resolves the name and the front is what connected, so nothing is judged; a proxy for the address is told apart as in
  `../../standards/web-fetch/proxy-road.ts`. A request by a name is never taken from a cache, which carries no report of an address. The report counts the
  cancelled answers by kind (`connected-inside`, `unobserved`, `proxy`) and never an address. What stays open is the request itself: it left with the
  token before the address was known, so a name that connects inside reaches that listener once with the token and the upload's bytes, and what is
  closed is that nothing it answers is read or believed. The token goes to a name only over TLS, to a certificate valid for that name, which a service
  on this computer that is not the node's cannot present.
- **A page cannot reach it, at any address of this computer.** `../../sessions/own-node-place.ts` and `own-node-gate.ts` cancel a page's request to a node on this
  computer or a home network before it connects. Orivon's own nodes bind 127.0.0.1 alone, but a node the person runs may listen on every interface: Bee's
  `api-addr` defaults to `:1633` (every interface) up to 2.1.0 and to `127.0.0.1:1633` from 2.2.0, and a configuration that sets `:1633`, or a container that
  publishes the port, listens everywhere. One listener then answers at every address of this computer, so for a node on this computer (named by a loopback
  address, or by an address one of its interfaces holds) the gate refuses the node's port at every host of the class: 127.0.0.0/8, `::1`,
  `::ffff:127.0.0.0/104`, `0.0.0.0`, `::`, `localhost` and any name under `.localhost` (with or without a trailing dot), and every address of this computer's
  interfaces, plain or IPv4-mapped. Match patterns cannot say 127.0.0.0/8, so the gate takes every URL, the web-request owner's predicate keeps only the
  node's port under `http`, `https`, `ws` and `wss`, and the host is decided with `canonicalAddress` and `classifyAddress`. The interfaces are read again at each
  decision (`os.networkInterfaces()`, only for a request to the node's port, so every other request costs a port comparison), not once at start, because an
  address this computer gains or loses changes what the node's address names. When the system will not list them the node is taken to be on this computer
  and the log says so once. A node on another machine of the network is refused at its own address alone, so a page still reaches a service of this
  computer on the same port. Not covered: a name that leads to this computer (its host name, a `.local` name, one a hosts file or a rebinding answer points
  at it), which a URL filter cannot see (`docs/architecture/security-model.md` T12), and a node named by an address this computer no longer holds, which is
  taken for a node on another machine.

**Tied to Electron?** No: roads and the lookup are handed in by `../install-publisher.ts`, the only file that imports `electron`.

**What it depends on.** `../../../protocols/verifier-host/` (the address, mask and fence helpers), `../../../protocols/swarm/` (chunk verification
and the manifest reader), `../node-api.ts`, `../../standards/model-providers/credential-vault.ts`, and the judging of a response by the address it came
from in `../../standards/web-fetch/connection-watch.ts` and `proxy-road.ts`.

**What it must never import.** `electron`; anything that opens a connection of its own.

**Owner stream.** `broker`.
