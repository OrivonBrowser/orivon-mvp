# `src/broker/transport/`: how a page reaches the broker, and how bytes move

**What lives here.** The Electron IPC front door ([`ipc.ts`](ipc.ts), wired for production by [`ipc-subsystem.ts`](ipc-subsystem.ts)), its message validation,
the per-origin rate limiter, and the page's synchronous `fs` channel (`readFileSync` and the path-based twin;
`SYNC_CONTROL_CHANNEL`,
[`ADR-0016`](../../../docs/decisions/ADR-0016-synchronous-file-reads-are-permitted.md)).
[`dispatch/`](dispatch/) holds `dispatch()`'s per-capability switch cases; [`relay/`](relay/)
holds the byte path: the credit-window pumps, the sinks, the port registry and the per-kind
relays that wire a pump and a sink to a delivered port. [`pending-dials.ts`](pending-dials.ts) is the table of dials still being made, which `net.cancel` withdraws from (`ADR-0071`).
A page door's messages are checked by [`door-validation.ts`](door-validation.ts) and carried out by [`dispatch/door.ts`](dispatch/door.ts);
[`dispatch/page-tools.ts`](dispatch/page-tools.ts) is what a shim's handler and a door are handed to act as their page.

**What it depends on.** `electron`, [`../index.ts`](../index.ts), [`../handles/`](../handles/),
[`../adapters/`](../adapters/), [`../grants/`](../grants/),
[`../policy/origin.ts`](../policy/origin.ts), [`../policy/standard-code.ts`](../policy/standard-code.ts), [`../use-contracts.ts`](../use-contracts.ts),
[`src/standards/`](../../standards/) (its type checks) and [`src/main/standards/live-registry.ts`](../../main/standards/live-registry.ts) (the production wiring only), and [`src/main/`](../../main/)'s channel and
registry definitions. `dispatch/` and `relay/` do not import each other, and `relay/` imports no
`electron` value, so its tests run under plain Node.

A `PortTransport` may bring its own `deliver`, which `dispatch/net.ts` uses in place of `deliverPort`: `deliverPort` names the frame's site, which is right for a page and wrong for an integration's host (its frame belongs to the site that offered it, and the host is not that site), so the host's own transport
([`src/main/integration-host/net-bridge.ts`](../../main/integration-host/net-bridge.ts)) checks that the frame is the host's main frame instead.

**What it must never import.** `orivon-shim`, [`src/loader/`](../../loader/),
[`src/preload/`](../../preload/) or any renderer code. This directory is the trust boundary;
importing something on the far side of it inverts the trust direction.

**Tied to Electron.** It is the IPC and `MessagePortMain` layer. `relay/` and the limiters are
Electron-free so they test under plain Node, not because they would outlive that transport.

**Owner stream.** `broker`, build step 2.

## The two rules this directory exists to enforce

**Every call is attributed to the origin of the sending frame** (`originFromSenderFrame`), never
to anything the renderer put in the payload (T3). A compromised renderer process can reach this
channel directly, so `method` and `payload` are validated here, not trusted because the preload
is well-behaved.

**Bytes never travel over request/response IPC.** `net.connect` and `fetch.open` return a descriptor and
hand the frame a port of its own; the read pump and the write sink relay over it, each
bounded by a credit window ([`contracts/ipc.ts`](../../contracts/ipc.ts),
[`handle-contracts.md`](../../../docs/architecture/handle-contracts.md) section Backpressure).

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
