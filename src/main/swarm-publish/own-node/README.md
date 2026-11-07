# `src/main/swarm-publish/own-node/`: the Swarm node the person runs, and how little of it is believed

**What lives here.** The rules for a node the person names in Settings, Swarm storage, so that `upload`, `feedCreate`, `feedUpdate` and `batches`
of `SWARM_0_2`'s `publish` group can go through it (`../README.md`, Through a node of the person's own). Naming a node never chooses it: which node
publishes is the person's choice alone.

| File | What it is |
|---|---|
| `address.ts` | The address as written: an origin and nothing else. A node on this computer or a home network (`localhost`, or an address of numbers) is asked directly, over http or https; any other is https and goes by the person's route. A path, a query, a user name, plain http outside this computer and the home network, and a name that only means something on a network are refused, in fixed words. Pure |
| `reach.ts` | A name that is not an address of numbers is looked up, and refused if any answer is inside; through a tunnel the far end resolves it and only the spelling is judged |
| `token.ts` | What a bearer token is made of, and the one place a token is taken out of text before it reaches a log or an error |
| `bounded.ts` | The cap on an answer in bytes (declared and streamed) and on a request in time |
| `node-fetch.ts` | The one `fetch` through which the node is asked: its own origin and no other, the token as the one header, no redirect followed, every answer bounded, the token out of what it throws |
| `bee-check.ts` | Whether what answers is a Bee node: `/health` with a version made of digits, and `/stamps` as a list, before the address is kept |
| `read-back.ts` | What an upload or a feed manifest holds, read from the node's chunks and verified, and whether it is what was sent |
| `store.ts` | The address and the choice, in a small file in the profile folder (none in a private session) |
| `service.ts` | What Settings may do (check and keep, choose, forget) and the handle the publisher asks; keeps the token in the credential vault |
| `domain.ts` | The internal-page domain Settings speaks to; nothing in it is private-window reachable |
| `words.ts` | The fixed sentences about the node: none repeats the address or the token, and no answer of a node is put into one |

## Design notes

- **A node the person names is not trusted with more than its answers.** Its answers are bounded, a reference it returns is 64 hexadecimal
  characters or the upload failed, nothing it says is shown as markup, and the files it holds are read back and verified against the reference.
- **The address holds no key.** A path is refused so that what the browser writes to disk in the clear is an origin; the token is the credential,
  and it is sealed by the system keyring (for this run only, with a note, where there is none).
- **A token goes to the node it was typed for.** Checking another address does not carry the token over; a kept token is dropped before the address
  of another node is written.
- **A local address is not tunnelled.** A node on this computer or a home network is dialled by `createLocalRpcFetch`, which dials only such
  addresses; a name goes by the person's route, and a name that now leads inside is refused each time it is judged (every 30 seconds at most).
  A name that is re-pointed between the judgement and the connection is a stated residual: only the node's own routes are asked, and the token goes
  to a name only over TLS, to a certificate valid for that name.
- **A page cannot reach it.** `../../sessions/own-node-place.ts` and `own-node-gate.ts` cancel a page's request to a node on this computer or a home
  network before it connects.

**Tied to Electron?** No: roads and the lookup are handed in by `../install-publisher.ts`, the only file that imports `electron`.

**What it depends on.** `../../../protocols/verifier-host/` (the address, mask and fence helpers), `../../../protocols/swarm/` (chunk verification
and the manifest reader), `../node-api.ts`, `../../standards/model-providers/credential-vault.ts`.

**What it must never import.** `electron`; anything that opens a connection of its own.

**Owner stream.** `broker`.
