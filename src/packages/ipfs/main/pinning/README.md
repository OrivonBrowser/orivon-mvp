# `src/packages/ipfs/main/pinning/`: keeping a published folder at the person's pinning service

**What lives here.** The browser's side of a pinning service the person chose: a site published from this computer stays reachable while the computer is off
because the service fetches the folder and keeps it. The service speaks the IPFS Pinning Service API (a bearer token, `POST /pins`, `GET /pins`,
`DELETE /pins/{id}`). Which service, and paying for it, are the person's; Orivon asks it nothing until the person has named it, and asks it to keep a folder only
after the person said yes to publishing that folder and the announce succeeded.

| File | What it is |
|---|---|
| `pin-wire.ts` | The API as one service speaks it over an injected `fetch`: check the address and token, list the pins of content ids, add, remove. Every answer is read for its shape, capped in size, and ends in a value or a failure kind with fixed words; the service's text reaches the person only as a plain error code or the cut detail of a failed pin |
| `pinning-connection.ts` | The one connection: address, optional gateway address and token, as a single sealed record in the credential vault. The view for the settings page names the host, never the token |
| `gateway-check.ts` | Whether the service's gateway serves the folder's first block and whether its SHA-256 is the one the content id names |
| `pinning-service.ts` | `keep`, `release`, `releaseMany`, `states`: the acts, each ending in a word and never a throw |
| `pinning-setup.ts` | Connect (shape checks, then one request to the service to see whether it takes the token, then keep) and forget; the replies carry a host name or a reason, never the token |
| `pinning-domain.ts` | What the IPFS package's page may ask: `view`, `connect`, `forget` |
| `pinning-stats.ts` | What the report and the log say: counts by outcome and fixed words |
| `install-pinning.ts` | Builds the process's service and setup over the profile's credential file and the browser's own routes; the one file here that imports `electron` |

What core asks of a service is stated in core, not here: [`../../../../main/announce/pin-port.ts`](../../../../main/announce/pin-port.ts) holds the acts, their outcomes and what a service holds of a folder, and
[`../../../../main/announce/release-hook.ts`](../../../../main/announce/release-hook.ts) is how Delete asks the service to let go of the folders a site kept, without importing it. `../index.ts` fills the hook.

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

A hosted service goes through the network stack the person's proxy and certificate settings apply to, by the hosted road of [`../../../../main/route/hosted-road.ts`](../../../../main/route/hosted-road.ts): its name is looked up
before anything is sent, and a name that leads to this computer or a local network is refused with the token still unsent; the address each response came from is judged too, and an answer from an address that is
not public is cancelled unread. The refusal is the failure kind `local-address`, in words that say the service is on this computer or a local network, never its address. A service on this computer or a home
network (`local`) goes direct, as the connection check allows only that for plain `http`, and is not judged by this.

## Which acts, and when

`keep` is asked after a folder is announced and never before: the announcer calls it once `provide` has succeeded, for a service the sheet named. `releaseMany` is
asked when a site is deleted (for the folders it kept) and `release` when the page stops announcing a folder. `states` is what `published()` reads. A service that
refuses a `keep` is remembered, in words, until the next ask, so the folder reads `failed` with the service's reason rather than as never asked. Delete reports a
service it could not ask or that refused, since the copy there stays until the person removes it at the service.

## Only the pins the browser made

A person may hold a pin of the same folder at the same service that the browser did not make (made in the service's own console, by another tool or on another
device), and a site needs only the content id to keep the same folder locally. `add` therefore names every pin it makes `Orivon ` and the first 16 characters of the
content id (`pinNameOf`), `find` reads the name back, and `madeByOrivon` is true only for a pin whose name starts with that for its own content id. `release`,
`releaseMany` and the removal of a failed pin before `keep` asks again take only those: a pin the person made at the service stays, and a folder with no pin of the
browser's reads `nothing-held`, so Delete does not say the service may still hold a copy it was never asked to keep. `states` reads every pin of the folder, the
person's included, because what the service holds of the folder is what it shows.

## One copy for every site that published a folder

The service releases by content id, so two sites that published the same folder share one copy, and letting go of it for one would drop it under the other.
`release` and `releaseMany` therefore take a question, `others`, which says which of the folders some other caller still keeps (pinned in its partition) or still
announces; the folders it names are not asked of the service and are counted as `kept-for-another` in the report, by number and never by content id. The question
is asked only once a service is set. When it cannot be answered (a partition would not answer, or the time ran out) no folder is let go of, the outcome is
`unchecked`, and Delete says the service may still hold a copy. The service itself answers nothing about other sites: the question comes from the verifier
([`../../../../main/verifier/copy-holders.ts`](../../../../main/verifier/copy-holders.ts)) for a Delete, and for a page that stopped announcing through `../../../../main/announce/pin-after-announce.ts`. A
copy therefore stays while any other site still has the folder pinned or announced, a site that stopped announcing included, and goes with the last Delete.

**Tied to Electron?** Only `install-pinning.ts`, and the hosted road it takes from [`../../../../main/route/install-hosted-roads.ts`](../../../../main/route/install-hosted-roads.ts). The rest is durable: it takes a `fetch`, the vault, the log and a clock, so a test hands it fakes or the
fixture service in `test/apps/pinning-service/`.

**What it depends on.** [`../../../../main/diagnostics/`](../../../../main/diagnostics/) (`pinning-hook.ts`, which the report reads the counts through), [`../../../../main/standards/model-providers/`](../../../../main/standards/model-providers/) (the credential vault and the address check),
[`../../../../protocols/ipfs/names.ts`](../../../../protocols/ipfs/names.ts) (the canonical content id), [`../../../../protocols/verifier-host/light-client/endpoint-mask.ts`](../../../../protocols/verifier-host/light-client/endpoint-mask.ts)
(the host name shown), [`../../../../main/route/hosted-road.ts`](../../../../main/route/hosted-road.ts) (the refusal a hosted road raises, read by `pin-wire.ts`). It imports of `../../../../main/announce/` only `pin-port.ts` and `release-hook.ts`, which are core's side of what it fills in, and never the announcer: the announcer takes a service handed to it.
