# `src/protocols/verifier-host/serve/`: the loopback TLS server

**What lives here.** [`server.ts`](server.ts), the loopback TLS server that answers every host a
protocol serves (a `.eth` name, `<name>.<scheme>.orivon`, and each scheme's endpoint
`<scheme>.orivon`); its per-run self-signed certificate ([`certificate.ts`](certificate.ts), [`DESIGN.md`](DESIGN.md)); the
per-host mount cache ([`sites.ts`](sites.ts), [`early-walk.ts`](early-walk.ts)), a mount's end ([`mount-deadline.ts`](mount-deadline.ts), [`mount-end.ts`](mount-end.ts)), a failed page's reloads ([`reload-schedule.ts`](reload-schedule.ts)), with its mounts' steps and the loads that claim them, and the load each page's own files are counted on ([`page-load-steps.ts`](page-load-steps.ts), [`load-line.ts`](load-line.ts); [`page-files.ts`](page-files.ts) says which those are), and [`routed-sites.ts`](routed-sites.ts), one per route; [`buffer-budget.ts`](buffer-budget.ts), the bytes held whole before sending them; [`send-body.ts`](send-body.ts), which sends a verified file (read whole against a per-partition byte budget, or streamed, or checked leaf by leaf); [`client-left.ts`](client-left.ts), who closed a response; [`retry.ts`](retry.ts), which rereads a file before the page is told it is missing; [`shell-relay.ts`](shell-relay.ts), which hands a request for a host the shell serves from a copy it keeps to the shell, and writes its answer; [`route-of.ts`](route-of.ts), which says which route a request travels (the one of the listener its connection arrived on) and how patient it is, and [`route-listeners.ts`](route-listeners.ts), a listener per tunnel; [`tunnel-decided.ts`](tunnel-decided.ts), what the fronts' questions were answered with under each route; [`cross-check.ts`](cross-check.ts), which compares the files a site was sent with a second source's; [`error-pages.ts`](error-pages.ts); and [`gateway-offer.ts`](gateway-offer.ts), which decides when an error page offers a source set to Ask (any row, or the gateways after a node that served and could not read) and what following that link does (the yes is `../gateway-consent.ts`'s, for one load and the one row the link names). The pages of a scheme an integration claims are served by the same path through [`protocol-site.ts`](protocol-site.ts) (a row's mount read as a `MountedSite`, one 1 MiB chunk at a time), [`protocol-answer.ts`](protocol-answer.ts) (every rule an answer is held to), [`scheme-mount.ts`](scheme-mount.ts) (the record such a mount stands in for), [`scheme-endpoint.ts`](scheme-endpoint.ts) (where an address of the scheme is sent) and [`answer-headers.ts`](answer-headers.ts) (the answer's headers under the core's). A scheme a site serves for the pages it opens, asked for by a tab outside its scope, gets [`opens-only-page.ts`](opens-only-page.ts): a page that says the scheme opens only from that site. The error pages also show what a name's records say: its owner's website (a `url` record, a plain link, never followed) and a sentence for Arweave and torrent records.

**What it depends on.** [`../../registry.ts`](../../registry.ts) and
[`../../address.ts`](../../address.ts), [`../protocol.ts`](../protocol.ts),
[`../egress.ts`](../egress.ts) and [`../../../loader/`](../../../loader/)'s range parser,
content-type map, redirect rule and leaf function (`leaf-hash.ts`, with `fetch/content-root.ts`'s header names), and
[`../../../broker/policy/`](../../../broker/policy/)'s canonical path, leaf pattern and largest file size (`MAX_ASSET_BYTES`), reused rather than copied.

**What it must never import.** [`../../../main/`](../../../main/) beyond type-only imports, as the
parent README says.

**Owner stream.** `ens-ipfs`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
