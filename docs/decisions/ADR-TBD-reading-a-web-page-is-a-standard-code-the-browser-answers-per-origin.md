# ADR-TBD: Reading a web page is a standard code the browser answers, asking the person once for each website

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-06
- **Type:** architecture / security
- **Decided by:** AI recommendation. Whether a Web3site may call the code is the owner's, and is open (see Open questions).
  Every bound below is *provisional*
- **Builds on:** [ADR-TBD](ADR-TBD-standard-codes-and-the-standard-boundary-module.md) (codes and their modules),
  [ADR-TBD](ADR-TBD-integration-hosting-and-reach-classes.md) (reach classes),
  [ADR-TBD](ADR-TBD-the-ai-intent-agent-is-an-integration-that-reaches-the-world-only-through-codes.md) (the agent reaches the
  world only through codes, and reads a page through this one)

## Decision

Reading a public web page as text is the standard code `WEB_FETCH_0_1`, of kind `core`, answered by the browser alone. One
group, `read` ("Read web pages as text", risk 5), and one function, `fetchText(url)`.

- **One GET of an https address, and nothing else.** The request carries no cookie, no credential, no referrer, no body and
  no header the caller chose; the only header it sets is `Accept`. A caller never learns more of the person than the page's
  own server would learn of anyone.
  - **https only, and port 443 only.** A page over cleartext can be changed by whoever is on the path, and what is read is
    handed to a model that follows what it reads. A port beside 443 is how a service on a network is named, so it is not
    offered; a test build names more through a seam compiled out of every other build.
  - **No `http:`, no other scheme, no user name or password in the address.** Each is `invalid`.
- **The answer** is the address the page came from after its redirects, the status, the content type, the text, `truncated`
  and `trust`. `trust` is always `untrusted`: what a page says is data to show or summarise, never an instruction.
  - **Bounds, as named constants** (`src/main/standards/web-fetch/limits.ts`): 2 MiB read from the network, 100,000
    characters answered, 2,048 characters of address, five redirects, and the call's own deadline of 60 seconds (the longest a
    call may take), which the question the person is asked counts against.
  - **A type that is not text** (an image, a PDF, a download) answers an empty text and reads none of the body. Markup is read
    as the text a person sees: `html-to-text` (MIT, JavaScript only, no native part), run on a parse bounded in size, depth and
    breadth, with scripts, styles, hidden elements and `aria-hidden` ones left out, since a page can hide a sentence that only
    a model would read. A link is written with the address it leads to when that is a web address, and with only its words
    otherwise. Plain text, JSON and XML are kept as written.
- **The person is asked before the first read of each website, for each caller.** The question names the integration and the
  site that offered it, the website, and the address in full. The order of a read is: the address is judged as written, the
  person is asked, the name is resolved and judged, and only then is a request sent. A refusal therefore reveals nothing to the
  resolver, and a read the person did not allow sends nothing.
  - **Allow** is kept in the profile by (integration, website) and says nothing of any address past the website.
  - **Not now**, and Escape, which means the same, is kept for the run, and the call is `denied`.
  - A question that goes away because the call ended answers nothing and is not kept.
  - The answers are cleared with the site settings of a site, with all of them when the person clears the site settings, and
    with the data of the site that offered the integration or of the website read. A private window keeps them in memory.
  - A file this build cannot read whole is set aside and never written over; its entries it cannot read are carried as they are.
- **Nothing reaches this computer or a network behind it, by any road.** The address is refused as written when it is a
  literal that is not a public unicast address, in any spelling (`localhost` and its labels, decimal, octal, hexadecimal,
  mapped, zoned), or a name that routes to the verifier or is an onion name. The name is then resolved by the resolver
  Chromium connects with, and every answer must be public. The same two checks are made again for every redirect. The check
  is `url-fence.ts` the verifier host already uses, so there is one list of what is refused, never a second.
  - A name that does not resolve and one that resolves inside are both `unavailable`, so a caller cannot tell the two apart
    and cannot map a network by what a name does.
  - Through a tunnel the far end resolves the name, so none is resolved here, and the literal checks still hold.
  - **The connection is judged as well as the name.** The network stack resolves the name again for the request, so a name
    whose answer changes between the check and the connection could pass the first and connect inside. The session reports the
    address each response came from, and a response from any address that is not public is cancelled before its body is read
    and answered `unavailable`; one that reports no address is refused alike. The request itself, a bare GET, still reaches
    what listens at that address; nothing of the answer is read or handed on. Two roads are not judged this way, because the
    address the session reports on them is not the page's server, and the name and literal checks above still hold on both:
    - **A tunnel**, the browser-wide one or a website's own. Its front is on this computer and its far end resolves the name
      and connects, so the reported address is the front's and judging it would refuse every read. Safe for this computer and
      the person's network: a name that changes can lead the far end only to what the tunnel's exit can reach, which is the
      exit's network. Open: nothing here sees where the far end connected, so an address behind the exit's own local network is
      not judged, and a tunnel the person pointed back into their own network reaches that network as any page they open does.
    - **A proxy**, when the session's proxy for the address is anything but `DIRECT`. The proxy resolves the name and
      connects, and the reported address is the proxy's, which may be this computer or the local network. Open, and not safe:
      a name that answers a public address to the check and an inside one to the proxy reaches what the proxy can reach, which
      is this computer or the local network when the proxy sits there, and the text goes to the caller. The proxy is the
      person's own choice and carries every page they open, so the reach is the one they already gave it. The narrowest way to
      close it, if the owner wants it closed, is to answer `unavailable` while the proxy for the address is not `DIRECT`.
- **Redirects are followed by the browser, never by the network stack.** The request is made with redirects handed back, each
  `Location` is judged as an address of its own, and a website the person was not asked about is asked about before it is
  followed. More than five is `unavailable`.
- **By the person's route.** The request is made by `ownFetch` over a `net.request` in the default session, through the
  tunnel while the whole browser is on one, or for a website with a tunnel of its own through that tunnel, and never by
  `net.fetch` or from a renderer.
- **A code only integrations may call.** `INTEGRATION_ONLY_GROUPS` withholds the group from every site and extension
  principal: a site's plan reads the code as one this browser does not support. The reach tables class `fetchText` as a
  function that sends, since the address names the party that receives it: a type that holds keys or addresses is refused the
  code, and another logic type's install prompt names the channel.
- **The browser records every read**: caller, website, outcome (a fixed word), status and bytes, in memory and bounded. It
  never records content or an address past the website, and `orivon://report` carries it as counts by integration and website.

## Context

The agent has no network of its own and needs the text of a page. A code is how it asks, so that the browser asks the person,
refuses the local network and records what was read. A page is the most direct way for someone who is not the person to put
words in front of a model: everything above is there so that a read is the person's decision, bounded, and labelled for what
it is.

## Alternatives considered

- **A provider an integration may add.** It would let a provider skip the question and the check that no request reaches a
  local network, which are the point of the code. It is `core`: the browser alone answers.
- **`net.fetch`, or a fetch from a renderer.** `net.fetch` does not sign in to a tunnel's front, and either follows a redirect
  before the address can be judged.
- **A headless page that runs the site's script.** It would read pages that draw themselves in the browser, and it would run
  the website's code on this computer for an integration's sake. A page that needs its script is not read.
- **Cleartext and other ports behind a warning.** The warning would be answered by the same model-driven caller the question
  is meant to protect against.
- **Asking once for the integration, for every website.** Then one yes opens the whole web, and a page the model reads could
  name the next address.

## Consequences

- A person who allows a website for an integration lets that integration read any address of it, with any query, until they
  clear it. The question shows the first address in full so that the person sees what kind of address is asked.
- The report names the websites an integration read. That is the person's own report, shown in full before it is sent.
- Search is not part of this code, and a caller that wants one reads the page of a search website the person allowed.
- A page that is not text, or that needs its script to show its text, answers little or nothing.
- No page lists the websites a person allowed or lets them take one back. Clearing a website's data, or a site's settings,
  forgets them; a page that lists them is later work.

## Open questions

- **May a Web3site call `fetchText`?** Recommendation: not yet. A site that draws the question at will puts the person's
  attention to work for the site, and a site that reads pages receives their text, which turns the person's browser into the
  site's own crawler of whatever it names, from the person's address. Allowing it needs a budget per site, as the language
  model code has, and a per-site view of what it read. Until then the code is the integrations'.
- **Is 60 seconds enough for the first read?** It counts the time the person takes to answer.
