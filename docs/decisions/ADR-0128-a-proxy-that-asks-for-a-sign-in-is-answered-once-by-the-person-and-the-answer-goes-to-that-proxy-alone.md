# ADR-0128: A proxy that asks for a sign-in is answered once by the person, and the answer goes to that proxy alone

- **Status:** accepted. *Provisional* on the limits named below. Amends
  [`ADR-0126`](ADR-0126-the-local-nodes-connect-the-way-the-systems-proxy-settings-say-and-ask-about-each-connection.md), where such
  a proxy stopped the nodes.
- **Date:** 2026-12-23
- **Type:** architecture / security
- **Decided by:** AI recommendation accepted by default

## Decision

**The person is asked once for each proxy, in the sign-in sheet a page's own request raises, and everything of Orivon's that meets that
proxy uses the answer**: pages in every session, the verifier host (light client, IPNS, CCIP-Read, gateways), the requests main makes
(the checkpoint, updates, reports, scores) and the IPFS and Swarm nodes. One place in main holds the answers
([`proxy-sign-ins.ts`](../../src/main/auth/proxy-sign-ins.ts)).

- **To whom an answer is given.** To a proxy whose challenge names the same transport (plain or TLS), host, port, kind of sign-in and
  realm. Anything else is another proxy, and is asked about by its own name in the sheet. Electron does not say how a proxy is reached, so
  the proxy settings are asked, and a script may answer them twice in two ways: a host they name in the clear at all counts as that, an
  answer typed where they name it nowhere is used and not kept, and one typed for a proxy over TLS is dropped when the settings move.
- **How long.** In memory, for the run. The sheet offers to remember a site's password, which the store keeps by the site's origin; a
  proxy has none, and nothing is offered for it.
- **Over which tab.** The one whose own page met the proxy, else one that waits for a page of the verifier's: loading, or left at the
  page that says it could not be checked now. The one the person looks at first, and the sheet follows them to another that waits for the
  same answer. With no tab waiting nobody is asked and the request fails: updates, telemetry and a node's own upkeep raise no sheet.
- **How often.** One question a proxy, which every request that meets it waits for. **An answer is tried by one request before anybody
  is given it**, since a wrong password sent by all that wait locks an account. The request is main's own
  ([`proxy-trial.ts`](../../src/main/auth/proxy-trial.ts)): a `HEAD` of the server whose address met the proxy, with no path, in a session nothing else
  uses. When the proxy takes the answer, everybody who waits has it; when it refuses it, the sheet asks again and nobody else ever sent it. A
  proxy that says nothing for ten seconds is waited for no longer, since a page waits too: refusals come within two or three seconds, a
  sign-in service's usual delay. The same holds where no trial can be made: its connection fails, or the proxy is named by a switch of
  Chromium's (`--proxy-server`), which a session on the system's settings does not see. The answer then goes to those who wait, as in any browser, and a node still tries it one connection at a
  time, each until the proxy's word or for the fifteen seconds it gives any connection. An answer refused later is forgotten everywhere at
  once and asked for again. A sheet the person cancels is not raised again until they open or reload a page, which one that loads itself again is not; the `.eth` page says that the proxy asks for a
  sign-in, with a button to be asked again. Once answered, the light client, the checkpoint and the nodes try again and the page loads.
- **Who holds the password.** Main and Chromium's network process. The verifier host is forked with
  `respondToAuthRequestsFromMainProcess`, so its challenge reaches main and it never sees the answer. A node opens its own sockets, so
  its process is given the answer over its parent port, for a proxy main itself sent it through and three kinds and realms at most, and writes it into the `CONNECT` to
  that proxy and nowhere else; the WebAssembly guest has no way to read it.
- **Which kinds.** Chromium answers Basic, Digest, NTLM and Negotiate for everything but the nodes. A node answers Basic and Digest
  (MD5 and SHA-256). Where the proxy offers Negotiate or NTLM as well, a node sends Basic only if Chromium itself was signed in to that
  proxy with Basic: a browser would not choose the readable one by itself. A node that cannot answer says so, and its page offers the
  public gateways.
- **A 407 for one connection.** Some proxies answer it for a port or host they do not carry, whoever asks. Once Chromium, or the node,
  has used an answer, a node's refusal is taken as that and not as a wrong password.

## Context

Behind a proxy that asks for a sign-in a tab's ordinary page raised the sheet, and nothing else did: Electron raises no `login` event for
a request main makes with `net.fetch`, and cancels the challenge of a utility process. A `.eth` page asks the network for nothing itself,
so its light client was refused by every server and the page spoke of an old checkpoint; the nodes stopped.

## Alternatives considered

- **Read the credentials Chromium holds.** Electron exposes none.
- **Keep the proxy's password in the store.** The store fills forms by origin, so a login kept under `http://proxy:3128` would be offered
  to a page served there. A place of its own in the store is a feature for when people ask for it.
- **Hand the password to the verifier host, as the tunnel's front secret is.** That host runs every untrusted parser; the front's secret
  opens a listener on this computer alone, and a person's company password opens more.
- **Carry the nodes through a listener in main that signs in for them.** The answer would never leave main, at the cost ADR-0126
  refused: every byte of the peers' traffic on the interface's thread, and one more port to defend.
- **Let one of the requests that wait try the answer.** Chromium gives a sign-in handed to one request to every other of the same session
  at once, so the rest of that session sends it too; and those who waited have mostly given up while the person typed, so the one chosen may
  never send it. Cost of main's own: one more request to a server that was about to be asked.
- **Ask as soon as any request is refused.** A sheet over a page that needs nothing, for a request the person never made, trains people
  to type a company password into whatever asks.

## Consequences

- A page that waits is what makes a question legitimate, so what counts as waiting (`waiting-pages.ts`) is part of the boundary.
- The verifier host's client-certificate requests reach main's handler too, which answers one with no tab with no certificate.
- The name relay (ADR-0112's switch) still does not sign in: its page says so.
- *Provisional*: five tries a connection, three sheets a page load, ten seconds for the proxy's word, a sheet out of sight for two minutes ends. Reports of people asked
  too often, or not at all, would settle them.

## Reversibility

- **Cost to reverse:** cheap. The answers are in memory; without them a proxy that asks refuses Orivon's own requests, as before.
- **What would make us revisit:** a proxy vendor whose challenge changes realm on every request, or people who must sign in at each start.
