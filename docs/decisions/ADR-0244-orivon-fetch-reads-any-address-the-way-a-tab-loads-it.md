# ADR-0244: `orivon.fetch` reads any address the way a tab loads it

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-20
- **Type:** product / architecture / security
- **Decided by:** owner (2026-11-20: everything goes through Orivon's own pipeline; a bare domain is a valid input; a page
  may ask for a protocol; a domain follows the person's Name resolution priority line; and the member must follow later
  changes to how a tab loads with no edit to it); AI recommendation accepted by default for the rest (a presence-only
  kind at risk 5, GET and HEAD with `range` alone, no cookies, no CORS check, a port per body, no own-read mark, the
  caller's cache partition, routed apps not yet). Every bound below is *provisional* unless the owner's decision named it.
- **Builds on:** [ADR-0058](ADR-0058-a-page-asks-the-chosen-web3-score-provider-through-a-declared-grant.md) (a presence-only
  kind opens one member), [ADR-0017](ADR-0017-orivon-owns-the-app-http-path.md) (the routed `fetch` this does not
  replace)
- **Relates to:** [ADR-0218](ADR-0218-reading-a-web-page-is-a-standard-code-the-browser-answers-per-origin.md) (`WEB_FETCH_0_1`,
  the closest existing read; the difference is in Context)
- **Amends:** the routed-`fetch` part of [`capability-api.md`](../architecture/capability-api.md) (section Secure connect,
  routed `fetch`, and `orivon.fetch`), which said there is no `orivon.*` entry point for `fetch`

## Decision

A new capability kind, `fetch`, declared in a manifest as `"fetch": {}` (presence only, the shape of `secrets: {}`), opens
one member, `orivon.fetch(input, init?)`. It reads the address `input` names through the browser's own pipeline, exactly as
a tab of the calling page would load it, and answers a web `Response` with one addition, `checked`. The contracts are a new
file, `src/contracts/fetch.ts`; the specification is `capability-api.md`'s section `orivon.fetch`.

- **The input** is a bare domain (`vitalik.eth`, `example.com`), an `https:` or `http:` address on a name, or an address on
  a scheme an installed integration serves (such as `ipfs://`, `bzz://` or `web3://`),
  at most 2,048 characters. A scheme written asks that protocol. A domain with no scheme follows the person's Name
  resolution priority, as the address bar does. Text the address bar would search for is `invalid`.
- **One pipeline, and this is the binding rule.** `orivon.fetch` runs no resolution, scheme mapping, routing, route choice
  or verification logic of its own. Each step calls the function a tab calls for the same step; where that logic sits
  inline in an Electron handler today, it is pulled out into one named function that both call, never copied:

  | Step | Shared function fetch calls |
  |---|---|
  | Typed text to an address | one `typedAddress(raw, searchUrl, gateway)`, which the address bar's target resolution calls too; a search or a rejection is `invalid` |
  | A link's or a redirect's address to the one loaded | one `loadTarget(url, gateway?)`, the served address of a built-in scheme, then the gateway, then the address itself; every redirect takes it with the address bar's gateway rule |
  | The session, and with it the route or tunnel | one `tabSessionFor(target, choice, wake)`: the partition a tab would take, prepared as a tab prepares it, then its session; fetch passes `wake` false, the "request with no view" mode |
  | The caller's tunnel choice | the lookup of the calling tab's choice, by the sender's id |
  | The verifier's cache partition | the partition stamp's `requestPartition`, called with the caller's top frame and the resource type of a subresource |
  | Name decision, front, address fence, certificate check, decision gate, verifier name guard, found-domain fence | nothing new: the request runs in the session `tabSessionFor` gave, so every hook on a website session applies |
  | Integration-path verification | nothing new: a tab's request carries no own-read mark, and neither does a read |
  | The address shown | one `schemeAddressOf(url)` the address bar's display calls too; it is `Response.url` |

  Because the session is chosen by that lookup, the route, the tunnel, the proxy script and the person's resolver priority
  all come from the session, so a later change to core behaviour reaches fetch with no edit to fetch code. The fences take
  the route of that same session, never one derived again from the target's origin: the shared session goes as the whole
  browser goes, a tunnel profile's session by its tunnel, and an installed app's own session by the route the route
  controller pointed it at. An equivalence test holds the two paths to the same answers, and is the guard of this rule.
- **What a read carries.** No cookies (none sent, none stored), no credentials, no referrer, no origin, no header but
  `range`, and no use of the HTTP cache. No CORS check. It never asks the person and shows no sheet: the grant is the
  decision.
- **What it never reaches.** This computer and the person's local network, by one fence for a written address (credentials,
  length, `localhost`, a literal that is not public in any spelling, and on a name the built-in engine decides a port other
  than the default) and one for the connection the session reports, both shared with `WEB_FETCH_0_1` and not rewritten. A
  refusal of a name or a connection carries no `platformCode`, so a page cannot map a network by what is refused.
- **The `Response`.** Status and headers as answered, and the server's reason phrase when a `Response` can carry one,
  minus `set-cookie`, `set-cookie2` and every `x-orivon-*` header; a stream body, `null` for HEAD and for 204, 205 and
  304; `url` the final address in page terms; `redirected` true only for a redirect the server or the scheme's
  integration made; `checked` true only when Orivon checked the bytes against the content address the name or the scheme
  named. Every byte a checked body delivers was checked before it was delivered: a file streamed through the verifier
  whose block fails its check after the head ends the body with `reset`, never a short body. The verifier's marks on an
  answer are trusted only when the host's decision is `content` both when the read is sent and when its head arrives, so
  neither a Web2 server nor a resolver that moves a name in between can make `checked` true. A name that resolves to no
  path is a real 404 `Response` with `checked` true. `clone()` keeps status, headers and body only.
- **The body travels on a port of its own**, one `MessagePort` per body with the read credit window that sockets use, so
  large bodies and ranges have backpressure and bulk bytes never cross request and reply IPC. A body holds its place
  among `LIMITS.concurrentFetches` until it is read to its end, cancelled, or dropped unread and collected.
- **The errors** are the closed set: `denied`, `invalid`, `unavailable` (a scheme no integration serves, any verifier page
  in place of content with its kind as `platformCode`, an inside or unresolved name, a name on the integration path whose
  front refused the connection, more than 20 redirects, a caller with a route of its own, an installed app whose session
  is not on its route yet), `unreachable`, `reset`, `timeout`, `closed` (an aborted `signal`, which is not an
  `AbortError`), `limit` and `revoked` (a grant withdrawn while the head is pending or the body open).
  `capability-api.md` carries the table.
- **The grant.** Kind `fetch`, no patterns, risk 5, which is below broad, so a held grant is not asked again before a
  server's files load. It is asked as any other kind: on visit, under `consentGranularity`, or by
  `orivon.app.requestGrant('fetch')`. The settings row is "Read sites and addresses"; the question says "Read any public
  site or Web3 address through your browser" and does not warn, because a read carries no cookie, no session and no reach
  into the person's network; what remains is the person's own connection and which names their resolvers answer, and the
  question says both. *Provisional:* if the owner counts a service that trusts the person's address as an authority a page
  could borrow, the wording warns and the risk rises.
- **Limits, each *provisional*:** `LIMITS.concurrentFetches` 16 reads of one origin with an open head or body; a head
  within `LIMITS.fetchHeadMs` 90 s (the 30 s a name decision may hold, then a read through a verifier); a body idle for
  `LIMITS.fetchBodyIdleMs` 300 s. What would settle them is in `limits.ts`.
- **What this build leaves out:** a caller with a route of its own, an installed app or a website with a tunnel entry
  of its own (`unavailable`: a read made in a tab's session would leave outside that route; an installed app routed
  only because the whole browser is is refused too, conservatively); Workers and the child host (`unavailable`);
  methods beyond GET and HEAD; request headers beyond `range`; a protocol scope, so a scheme an integration serves only
  to the pages of its own scheme answers `unavailable` with `opens-only`, from such a page too; the person's choice to
  load a held name anyway; a name under a domain found for a proxy (off that proxy); and a port other than the default on
  a name the built-in engine decides.

## Context

`capability-api.md` said an app's own `fetch()` to a granted host needs no capability and that no `orivon.*` entry point for
`fetch` was missing. That holds for hosts an `https.connect` grant names. It does not cover what the owner asked for on
2026-11-20: a page hands the browser any address and the browser reads it as a tab would, which a page cannot do for itself.
A page's own `fetch()` of another site is stopped by that site's CORS rules, and a name an integration answers or an
address on a scheme only the browser serves is not what the page's own `fetch()` reaches. A shown page loads a host the
verifier serves only when its origin is named exactly ([`A307`](../open-questions.md)), so embedding is no way round it
either.

The nearest existing read is `WEB_FETCH_0_1`. The two differ in what they are for and in what they promise:

| | `WEB_FETCH_0_1` | `orivon.fetch` |
|---|---|---|
| For | an AI agent's text of one web page, and any caller of the code | a page's own bytes of any address, as a tab would load it |
| Reached by | `orivon.use` and an integration's channel | `orivon.fetch`, a member of its own |
| Address | an https address on a name, port 443 | a domain, an http or https address, or an address on a scheme the browser serves |
| Resolution | the resolver Chromium connects with; a name that routes to the verifier is refused | the person's Name resolution priority, through the tab's own session |
| Asks the person | before the first read of each website, for each caller | never: the grant is the question |
| Answer | text, 2 MiB read, 100,000 characters | a `Response` with a streamed body |
| Verified bytes | no | `checked`, when the name or scheme names a content address |

They share the fence that keeps a read off the person's network: its code sits in one place both call. A page's score
lookup reads a judged name's manifest in the name's own verifier partition and not the caller's
([`A395`](../open-questions.md)); a fetch is made in the partition a subresource of the calling page gets, so this path
does not take that shape.

## Alternatives considered

- **Hand a Web2 address to the page's own `fetch`, and serve only names and schemes through the browser; or hand the read
  to the engine after the name is decided.** Cheap. Rejected by the owner's answer that everything goes through Orivon's
  pipeline: the page would see CORS errors for some addresses and not others, and a second road would decide the route
  where the session already does, so the same text could load in a tab and fail here.
- **Offer `WEB_FETCH_0_1` to pages.** Already built, with its own fence and its question. It reads https text only, caps the
  answer, and asks once per website and caller, so a page that reads a list of addresses asks the person for each. It has
  no streamed body, no `ipfs://` and no Name resolution priority, and widening it would make an agent's read and a page's
  read one code with two meanings.
- **An `https.connect` pattern.** A page would declare the hosts it reads. Rejected: the point is that the page does not know
  them, and a pattern cannot name a content address or a scheme only an integration serves.
- **A standard code through `orivon.use`, streaming with `use.stream`.** It keeps one entry point. Rejected: the stream
  carries each item over request and reply IPC, which a multi-megabyte body or a range read should not cross.
- **The bytes inline in the answer.** Simple to type. Rejected: bounded in size, and a large file would fail where a tab
  loads it.
- **An own-read mark, so a read is served as the shell's own install reads are.** It would let a read use the run secret
  and skip a step. Rejected: without it the verifier serves the copy the person accepted, the same bytes a tab shows;
  giving a page the shell's own power would let it read a version the person never accepted.

## Reasoning

The grant ledger already is the consent system, and the reads this member makes are those a tab would make for a person
who typed the same text, minus everything of the person's that a tab carries. The risk is therefore the person's own
connection and what the page can learn of their resolvers, which the question says. Calling the functions a tab calls, and
nothing of our own, is what keeps the member true as a tab's loading changes: the cost of a wrong copy is a page that reads
what a tab would not show, or the reverse, and it would grow with every change to the tab path.

## Consequences

- `fetch` is a new member of `src/contracts/manifest.ts`'s `CapabilityKind`; every exhaustive switch over it gains a case.
  The loader, broker, preload and consent halves, the shared functions and the fetcher are the implementation that
  follows; until then no manifest can declare it, and the catalogue line says `not covered`.
- The equivalence test (a tab and a read of the same text, address and redirect chain end in the same address, partition and
  route) is the guard of the binding rule, extended as each shared function is extracted.
- A page that holds the grant can tell which names the person's resolvers answer. The question says so.
- An address a tab loads over a decision the person made (a held name, an unverifiable page) answers a read
  `unavailable` with that page's kind, and the person's choice to load it anyway is not applied.
- The caller's own partition closes the cross-partition timing shape ([`A395`](../open-questions.md)) for this path.
- This amends `capability-api.md`'s routed-`fetch` section, which now states both what an app's own `fetch()` needs and
  what `orivon.fetch` needs. Adding a member to `src/contracts/` is a change every app feels; this one is additive.

## Reversibility

- **Cost to reverse:** moderate. The contracts are at version 0, so the kind and the member can be removed. An app that
  declared `fetch` loses the member and falls back to whatever it did before.
- **What would make us revisit:** a page that needs a method or a request header beyond GET, HEAD and `range`; the person's
  load choice for a held name; a use of the grant to read an address only the person's own network answers (the wording
  would then warn, and the risk would rise); or `concurrentFetches` proving too low for real pages.
