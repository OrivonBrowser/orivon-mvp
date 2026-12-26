# `src/packages/swarm/publisher/own-node/`: the Swarm node the person runs, and how little of it is believed

**What lives here.** The rules for a node the person names on the Swarm package page, so that an upload staged through `SWARM_0_4` can go through it
(`../README.md`, Through a node of the person's own). Naming a node never chooses it: which node publishes is the person's choice alone. The node is
kept by the Swarm node's page (`../../integration/own-node.ts`): its address and choice in the page's storage, its token in the page's vault, its
requests over the connection `orivonIntegration.net` lends the page. Everything here is plain TypeScript for a Chromium page.

| File | What it is |
|---|---|
| `address.ts` | The address as written: an origin and nothing else. A node on this computer or a home network (`localhost`, or an address of numbers) is asked directly, over http or https; any other is https. A path, a query, a user name, plain http outside this computer and the home network, and a name that only means something on a network are refused, in fixed words, before anything is asked |
| `node-fetch.ts` | The one `fetch` through which the node is asked: its own origin and no other, the token as the one header, no redirect followed, every answer bounded, the token out of what it throws |
| `bee-check.ts` | Whether what answers is a Bee node: `/health` with a version made of digits, and `/stamps` as a list, before the address is kept |
| `read-back.ts` | What the page reads back from the node to know that what it holds under a reference is what was sent |
| `token.ts`, `bounded.ts` | A token's shape and its scrub, and the cap on an answer |
| `words.ts`, `view.ts` | The sentences the person reads about the node, and what the package page is shown of it |

The Swarm package page asks the node's page itself, over the channel of its origin (`src/packages/swarm/gui/`, answered by `src/packages/swarm/integration/gui-answer.ts` through the page's keeper); the browser's side takes the page's report back (`src/packages/swarm/main/own-node-relay.ts`), which tells the gate below where the node is.

## Design notes

- **A node the person names is not trusted with more than its answers.** Its answers are bounded, a reference it returns is 64 hexadecimal
  characters or the upload failed, nothing it says is shown as markup, and the files it holds are read back and verified against the reference.
- **The address holds no key.** A path is refused so that what the page keeps in the clear is an origin; the token is the credential, and it is sealed by
  the page's `secrets` (for this run only, with a note, where there is no keyring). Counts and the report hold neither.
- **A token goes to the node it was typed for.** Checking another address does not carry the token over; a kept token is dropped before the address
  of another node is written. `node-fetch.ts` adds it to a request for the node's own origin and to no other.
- **Where an address may be dialled is the browser's, at every dial.** The page sends over `orivonIntegration.net`; the broker's check of a connect
  (`src/broker/policy/connect.ts`) judges what the person granted and where a name leads, and the page's declaration lets the browser ask the person at the
  first dial of any address but `localhost:1633` (`askConnect`, `src/main/consent/ask-connect.ts`, `src/main/integration-host/net-bridge.ts`). A name that leads to this computer
  or a network behind it is never dialled by the broad pattern, so no request of the page reaches a listener there.
- **A page cannot reach it, at any address of this computer.** `src/main/sessions/own-node-place.ts` and `own-node-gate.ts` cancel a page's request to a node on this
  computer or a home network before it connects. The package's registration tells the gate where the node is as soon as the Swarm node's page reports it. A node the
  person runs may listen on every interface, so for a node on this computer the gate refuses the node's port at every host of the class (127.0.0.0/8, `::1`,
  `::ffff:127.0.0.0/104`, `0.0.0.0`, `::`, `localhost`, any name under `.localhost`, and every address of this computer's interfaces). A node on another machine of
  the network is refused at its own address alone. A request for the port on a name is cancelled when the session's resolver answers the node's address. Not covered: a rebinding answer and a name a proxy resolves (`docs/architecture/security-model.md` T12).

**Tied to Electron?** No.

**What it depends on.** `../../library/` (chunk verification and the manifest reader), `../node-api.ts`, and `../../../../protocols/servers/` (the address and mask helpers).

**What it must never import.** `electron`; anything that opens a connection of its own.

**Owner stream.** `broker`.
