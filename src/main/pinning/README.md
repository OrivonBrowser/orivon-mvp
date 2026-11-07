# `src/main/pinning/`: keeping a published folder at the person's pinning service

**What lives here.** The browser's side of a pinning service the person chose: a site published from this computer stays reachable while the computer is off
because the service fetches the folder and keeps it. The service speaks the IPFS Pinning Service API (a bearer token, `POST /pins`, `GET /pins`,
`DELETE /pins/{id}`). Which service, and paying for it, are the person's; Orivon asks it nothing until the person has named it, and asks it to keep a folder only
after the person said yes to publishing that folder and the announce succeeded.

| File | What it is |
|---|---|
| `pin-wire.ts` | The API as one service speaks it over an injected `fetch`: check the address and token, list the pins of content ids, add, remove. Every answer is read for its shape, capped in size, and ends in a value or a failure kind with fixed words; the service's text reaches the person only as a plain error code or the cut detail of a failed pin |
| `pinning-connection.ts` | The one connection: address, optional gateway address and token, as a single sealed record in the credential vault. The view for the settings page names the host, never the token |
| `gateway-check.ts` | Whether the service's gateway serves the folder's first block and whether its SHA-256 is the one the content id names |
| `pinning-service.ts` | `keep`, `release`, `states`: the three acts, each ending in a word and never a throw |
| `pinning-stats.ts` | What the report and the log say: counts by outcome and fixed words |

## What `pinned` means

A folder is shown `pinned` only when the service lists a pin for exactly that content id (compared as the canonical CIDv1) in the state `pinned`, and, when the
person gave the service's gateway, the gateway serves the first block and it hashes to the content id. A service that answers about another content id is
`unknown`, in words, and never `pinned`; a gateway that answers other bytes is `failed`; a gateway without the block yet leaves the folder at `pinning`.
`queued`, `pinning` and `failed` are the service's own words; the reason of a failed pin is its detail cut to plain text.

## The token

It is read from the vault for each use, handed to the request that needs it, and sent only in the `Authorization` header to the origin it was saved with: the
fetch for a request is held to that origin and never follows a redirect. It is not in a URL, a body, a log line or the report, and not in any page's reach: a
page learns `service` as a host name and each folder's state as a word.

## Which fetch

A hosted service goes through the network stack the person's proxy and certificate settings apply to; a service on this computer or a home network (`local`)
goes direct, as the connection check allows only that for plain `http`.

**Tied to Electron?** Only `install-pinning.ts`. The rest is durable: it takes a `fetch`, the vault, the log and a clock, so a test hands it fakes or the
fixture service in `test/apps/pinning-service/`.

**What it depends on.** [`../standards/model-providers/`](../standards/model-providers/) (the credential vault and the address check),
[`../../protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts) (the canonical content id), [`../../protocols/verifier-host/light-client/endpoint-mask.ts`](../../protocols/verifier-host/light-client/endpoint-mask.ts)
(the host name shown). It must never import `../announce/`: the announcer imports this.
