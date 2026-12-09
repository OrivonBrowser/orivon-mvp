# `src/packages/ipfs/main/pinning/`: core's pinning service, asked of the pinning integration

**What lives here.** The browser's side of keeping a published folder at the person's pinning service. Core asks a service through the port in
[`../../../../main/announce/pin-port.ts`](../../../../main/announce/pin-port.ts) (`keep`, `release`, `releaseMany`, `states`, `name`); this folder fills that port by asking the
standard code `PINNING_0_1`, which the packet's `ipfs-pinning` declaration answers ([`../../pinning/README.md`](../../pinning/README.md)). The browser holds no token, makes no call to the service
and keeps no vault: the declaration's page does, in its own session, with its own `secrets`.

| File | What it is |
|---|---|
| `pinning-client.ts` | The service the port asks for and the setup of the connection, over one `ask(fn, args, signal)`: it turns the integration's answers into the port's outcomes, chunks `states`, and holds the `others` question that keeps a copy another site still has |
| `install-pinning.ts` | Builds the client over the standards router's internal door (`callInternal` as `internal:browser`, in the background), fills the pinning slot and the report's reader and refresher; the one file here that knows the code's name |
| `pinning-stats.ts` | What the report and the log say: counts by outcome and fixed words. Whether a service is set follows every answer that tells it, and a report that is built starts one ask and does not wait for it, so a service the person set on the package's page shows in the next build |

The wire, the connection record, the acts and the setup are in [`../../pinning/`](../../pinning/), on the integration's side; core asks of a service only what
[`../../../../main/announce/pin-port.ts`](../../../../main/announce/pin-port.ts) states, and Delete asks it to let go through
[`../../../../main/announce/release-hook.ts`](../../../../main/announce/release-hook.ts), which `../index.ts` fills.

## When there is no service

The integration answers `name` with nothing until the person connected a service, and `keep` and `release` with `no-service`. The client then returns the port's own
"no service" outcomes: nothing is asked of any address, and a folder is never shown `pinned`. When the integration is not installed or does not answer, a `keep` ends in the failure kind
`network` and a `states` in `unknown` with fixed words, never in a throw.

## One copy for every site that published a folder

The service releases by content id, so two sites that published the same folder share one copy. `release` and `releaseMany` therefore take a question, `others`, which says
which of the folders some other caller still keeps (pinned in its partition) or still announces; the folders it names are not asked of the integration and are counted as
`kept-for-another` in the report, by number and never by content id. When it cannot be answered no folder is let go of, the outcome is `unchecked`, and Delete says the
service may still hold a copy. The question comes from the verifier ([`../../../../main/verifier/copy-holders.ts`](../../../../main/verifier/copy-holders.ts)) for a Delete, and for a page that
stopped announcing through [`../../../../main/announce/pin-after-announce.ts`](../../../../main/announce/pin-after-announce.ts).

**Tied to Electron?** No: it takes a function that asks a standard code, a log and a clock. The door it is handed in `../index.ts` is the standards router's.

**What it depends on.** [`../../pinning/`](../../pinning/) (the words and types of the wire, the setup answers), [`../../../../main/diagnostics/`](../../../../main/diagnostics/) (`pinning-hook.ts`),
[`../../../../protocols/ipfs/names.ts`](../../../../protocols/ipfs/names.ts) (the canonical content id), [`../../../../main/announce/`](../../../../main/announce/) only `pin-port.ts` and `release-hook.ts`.
