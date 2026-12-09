# `src/packages/ipfs/pinning/`: the pinning integration (`ipfs-pinning`)

**What lives here.** A declaration of the IPFS packet, separate from the node's page, that keeps a published folder at the pinning service the person chose. The
service speaks the IPFS Pinning Service API (a bearer token, `POST /pins`, `GET /pins`, `DELETE /pins/{id}`). Which service, and paying for it, are the person's; the
declaration asks it nothing until the person named it, and the browser asks it to keep a folder only after the person said yes to publishing that folder and the announce succeeded.

The declaration is `network-node` with `hosting: 'page'` and answers the standard code `PINNING_0_1` ([`../../../standards/official/pinning-0-1.json`](../../../standards/official/pinning-0-1.json)).
Its grants are the install question's: `https.connect *:443`, `tcp.connect localhost:9097` (the usual port of a pinning service on this computer: a list that asks at use is never empty), `secrets`,
and `tcp.askConnect`, which lets it be asked, at the moment it is used, for the one address of any other service on this computer, a home network or plain `http`.

| File | What it is |
|---|---|
| `declaration.ts` | The declaration, its page's entry and script paths, the code and the vault name |
| `pages.ts` | The page the declaration runs in |
| `host.ts` | The page's script: opens the connection over the page's `secrets` and its own storage, provides `PINNING_0_1` |
| `provided.ts` | The functions of the code (`name`, `states`, `keep`, `release`, `view`, `connect`, `forget`), each checking its arguments and ending in a word |
| `pin-wire.ts` | The API as one service speaks it over an injected `fetch`: check the address and token, list the pins of content ids, add, remove. Every answer is read for its shape, capped in size, and ends in a value or a failure kind with fixed words |
| `pinning-connection.ts` | The one connection: address, optional gateway address and token, sealed with the page's `secrets` into a single record in the page's storage. The view names the host, never the token |
| `gateway-check.ts` | Whether the service's gateway serves the folder's first block and whether its SHA-256 is the one the content id names |
| `pinning-service.ts` | `keep`, `release`, `states`: the acts, each ending in a word and never a throw |
| `pinning-setup.ts` | Connect (shape checks, then one request to see whether the service takes the token, then keep) and forget; the replies carry a host name or a reason, never the token |
| `held-fetch.ts` | A fetch held to the connection's origin: it follows no redirect; `https` goes through the page's own fetch, `http` through the connection the page was lent |
| `tcp-fetch.ts` | A small HTTP/1.1 client over `net.connect`, for the `http` address of a service on this computer or a home network |

## What `pinned` means

A folder is shown `pinned` only when the service lists a pin for exactly that content id (compared as the canonical CIDv1) in the state `pinned`, and, when the
person gave the service's gateway, the gateway serves the first block and it hashes to the content id. A service that answers about another content id is
`unknown`, in words, and never `pinned`; a gateway that answers other bytes is `failed`; a gateway without the block yet leaves the folder at `pinning`. `queued`, `pinning`
and `failed` are the service's own words; the reason of a failed pin is its detail cut to plain text.

## The token

The page opens the sealed record for each use, hands the token to the request that needs it and sends it only in the `Authorization` header to the origin it was saved with: the
fetch for a request is held to that origin and never follows a redirect. It is not in a URL, a body, a log line, the report or any answer of the code: `view` names the host and says
whether the record persists. The token reaches the page once, by the carry the packet's listing names for it (`../listing.ts`), or from the person's own `connect`.

## Which address

An address that is not local must be `https` on port 443. An address that is this computer or a home network must be plain `http`: the connection check refuses `https` to a local
address, since a local server's certificate is nobody's to vouch for, and refuses `http` to any other. The declaration does not name those addresses at install; the broker asks the
person for the one the service is at, when it is first used.

## Only the pins the browser made

A person may hold a pin of the same folder at the same service that the browser did not make (made in the service's own console, by another tool or on another device). `add` therefore names
every pin it makes `Orivon ` and the first 16 characters of the content id (`pinNameOf`), `find` reads the name back, and `madeByOrivon` is true only for a pin whose name starts with that for
its own content id. `release` and the removal of a failed pin before `keep` asks again take only those: a pin the person made at the service stays, and a folder with no pin of the browser's
reads `nothing-held`. `states` reads every pin of the folder, the person's included, because what the service holds of the folder is what it shows.

**Tied to Electron?** No: the page uses `fetch`, `secrets`, `net.connect` and its own storage, all of the integration host's surface.

**What it depends on.** [`../../../protocols/ipfs/names.ts`](../../../protocols/ipfs/names.ts) (the canonical content id), [`../../../protocols/servers/endpoint-mask.ts`](../../../protocols/servers/endpoint-mask.ts)
(the host name shown, the local-address test), the type of core's port in [`../../../main/announce/pin-port.ts`](../../../main/announce/pin-port.ts). It never imports `../main/`.
