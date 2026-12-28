# ADR-0218: Reading a web page is a standard code the browser answers, asking the person once for each website

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-06
- **Type:** architecture / security
- **Decided by:** AI recommendation. Every bound below is *provisional*
- **Builds on:** [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (codes and their modules),
  [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (reach classes),
  [ADR-0208](ADR-0208-the-ai-intent-agent-is-an-integration-that-reaches-the-world-only-through-codes.md) (the agent reaches the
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
- **The person is asked before the first read of each website, for each caller.** The caller is an integration or a Web3site. The
  question names the integration and the site that offered it, or the site, then the website, and the address in full. The order of a read is: the address is judged as written, the
  person is asked, the name is resolved and judged, and only then is a request sent. A refusal therefore reveals nothing to the
  resolver, and a read the person did not allow sends nothing.
  - **Allow** is kept in the profile by (caller, website) and says nothing of any address past the website. A site's Allow is
    kept under the site's own principal: it reads nothing for another site, nor for an integration the site offers.
  - **Not now**, and Escape, which means the same, is kept for the run, and the call is `denied`.
  - **Refuse all**, a third answer given to a site alone (not to an integration, nor to the agent that comes with the browser), turns down
    that website and every other the same site asks about until the browser closes. It is kept in memory with Not now's lifetime, never in the
    profile. A later read of a website the site has no kept answer for is `denied` with no question and before any name is looked up, and the
    questions the site has waiting are ended. A website the site was allowed before is still read, the site's grant of the code is not touched,
    and no other site is affected. Its words are in the question, which says what it does. The report counts the sites refused, never which.
  - A question that goes away because the call ended answers nothing and is not kept.
  - The answers are cleared with the site settings of a site, with all of them when the person clears the site settings, and
    with the data of the site that offered the integration or of the website read. A private window keeps them in memory.
  - A file this build cannot read whole is set aside and never written over; its entries it cannot read are carried as they are.
- **An AI agent is asked again for an address its model composed.** A website's yes covers every address of it for any other
  caller, and an address is only text: one that the model wrote can carry what the agent has read to the website in its path or
  query. A read by a caller that is an AI agent, called directly or at the head of a chain, goes on without a further question
  only when the browser itself showed the agent that address in the run; any other asks the person, with the address in full
  (path and query, never cut), the website that receives it, and the buttons Allow once and Refuse. The question comes before the
  website's own and is asked for each read.
  - **What the browser showed** is the address each answer ended at, every web address in the text of a page it read for the
    agent, and, for the agent that comes with the browser alone, every web address in the person's own messages to it, a name
    written without its scheme included. The registry's row says which agent that is, never a call. An answer of the model is
    never what the browser showed, whatever it holds.
  - **Addresses are compared whole and normalised:** the scheme and the host in lower case, the default port dropped, the
    fragment dropped, dots in the path resolved; the path and the query count, so an address the model extended is not the
    address the page wrote. Only the address asked for is judged: a redirect is the server's choice and keeps the rule above.
  - **Allow once reads that address and nothing else.** It lets that read go on and is not an allowance: the answer names the
    address the page ended at, which the browser then shows the agent, so the same address read again goes on and any other
    asks. **Refuse**, and Escape, which means the same, is the call's ordinary refusal, `denied` with the words every refused
    call has, so the agent learns nothing of the reason and the address is asked about again if it is tried again. A question
    that goes away because the call ended answers nothing.
  - **The record is in memory and ends with the run:** a Stop, the switch, the browser closing, the person turning to another
    conversation, or an hour with no call. **Provisional:** it keeps the newest 4,096 addresses shown and 512 written by the
    person for an agent, and asks one question at a time for an agent, refusing a fifth that waits as a no; what would settle the
    numbers is a run of real tasks.
  - **The rule is in the agent's channel, before any provider answers**, not in a provider and not in one agent's tools, so it holds
    whichever provider answers (the browser's own or one the person put ahead of it), and an installed agent has it as the one that
    comes with the browser does; every other caller kind keeps the rule above. The channel reads the address from the call by the
    module's own field, never from the text of the arguments: `fetchText` of `WEB_FETCH_0_1`, `get` and `stat` of `IPFS_0_1` and
    `IPFS_0_2`, `get` of `SWARM_0_1` and `SWARM_0_2`. A code it does not know is left to the rule it has. One the browser returned
    to the agent or the person wrote is read, one the model composed asks, written as `ipfs://<id>/<path>` or `bzz://<reference>/<path>`;
    a content id or a reference is asked about whatever it is, since only the provider that answers can say what it would refuse. Text in
    the place of an address that no key can be made of (a web address that is no http or https address or is longer than a read can name,
    an empty content id or reference) fails closed: the call ends `denied` with no question and no provider asked, since the rule cannot
    say what it would send and must not depend on what the provider that answers makes of it.
    Whatever answers, the addresses in its answer count as shown. The question comes before the website's own, so a no leaves the
    website unasked, and the time the person takes is not counted against the function's deadline. `WEB_FETCH_0_1` has no provider but
    the browser's, so the stand-in provider of the tests answers a Swarm read.
  - **The question names the agent that comes with the browser by its name and that it comes with Orivon**, in this question and in
    every other the agent draws, and never by the reserved origin it is served from, which names no website; an installed agent keeps
    the name its declaration gave and its site.
  - **The report counts the questions** by how they ended and the kind of read, and never an address; the calls refused for an address that cannot be read as one are counted by kind of read in a reason of their own.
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
    - **A proxy**, when the session's proxy for the address is anything but `DIRECT`. The proxy resolves the name and connects, and
      the reported address is the proxy's, so what a read reaches through it is what the proxy can reach, and the connection
      cannot be judged by its address. On this computer or a local network that is the person's own network: a name that answers
      a public address to the check and an inside one to the proxy would put a page of that network in the caller's hands. The
      proxy is therefore judged in place of the connection, or its lookup is taken out of the road:
      - **With "Look up site addresses in Orivon, not in your proxy" off (the default)** a read is `unavailable`, before any
        request is made and after the person's answer, while a proxy of the session's answer for the address is on this computer
        or a local network. A proxy is inside when its host is a literal that is not a public unicast address in any spelling,
        `localhost` and its labels, or a name that resolves to such an address, to none or not at all, by the same fence as an
        address of a page; an entry that cannot be read is inside. The refusal is worded as the proxy's, so a person can change
        the setting, and says nothing of the proxy itself.
      - **With it on, and the read not leaving by a tunnel, the read is `pinned`**, whatever the proxy is: the relay looks each
        name of the read up once (the address and each redirect), the fence judges every address that comes back, and the
        request is made through the pinned endpoint the tab icon and the CCIP gateway use, which connects to the address pinned
        for the host and port and to none other. The proxy is asked `CONNECT <address>:<port>` and never told the name, so
        nothing it would look up is in the road and a proxy on this computer is not asked about. The endpoint reports the address
        it connected to, never the proxy's, and a response that came from any other address than the pinned one is cancelled
        unread, `unavailable` with the record's word `connected-inside`. A response that rides a connection an earlier request
        opened makes no report and is read: the endpoint connects to pinned addresses alone. A hop it refuses (`unpinned`) or an
        address that is not public ends the read with the words a read already has. Open: two reads of one host and port pinned
        to different addresses at the same moment can fail closed, which refuses a read and never reads a wrong address.
      - **A script's answer is a list** (`PROXY host:port; DIRECT`). The session tries the entries in order and moves to the
        next when one does not answer, so with the setting off every proxy entry of the list is judged and one inside refuses
        the read, whichever entry comes first. A list that starts with `DIRECT` is read as the server's own road and its
        connection is judged.
      - **A proxy on a public host is let through** with the setting off: its network is not the person's. A response that
        still reports an inside address is refused as any, so a proxy name that changed its answer, or a script that answered
        differently for the request than it did for the check, does not carry a page of the person's network. The road is asked
        for once, before the request, and that one answer is used for the response.
      - **A tunnel keeps the rule above**: the browser's own and a website's own are never asked about, since their front is on
        this computer and their far end resolves the name. The setting does not change it.
      - **The road is chosen in one place** and `orivon://report` counts the reads of the run by road (`server`, `proxied`,
        `unjudged`, `inside-proxy`, `pinned`), above zero only: counts, never a website, an address or a url.
- **Redirects are followed by the browser, never by the network stack.** The request is made with redirects handed back, each
  `Location` is judged as an address of its own, and a website the person was not asked about is asked about before it is
  followed. More than five is `unavailable`.
- **By the person's route.** The request is made by `ownFetch` over a `net.request` in the default session, through the
  tunnel while the whole browser is on one, or for a website with a tunnel of its own through that tunnel, and never by
  `net.fetch` or from a renderer.
- **A site and an integration may call it; an extension may not.** The broker offers the `read` group in a site's plan and
  grants it by the site's answer like any group, with a handle of its own; the same group is the integration's through its
  install question. An extension's plan reads the code as one this browser does not support, since the reader names a caller
  in its question, keeps its answers and its record under the site, and takes the route of the site, and knows no other kind of
  holder. Two questions are therefore put to the person, in this order: the grant of the group (the site's question, or the
  integration's install question), then the first read of each website. A site's grant question says what the group can do in the
  reach tables' words, beside the group's own: it can send what it sees out through the addresses of web pages it reads. The
  reach tables class `fetchText` as a function that sends, since the address names the party that receives it: a type that holds
  keys or addresses is refused the code, and another logic type's install prompt names the channel.
- **An ordinary website is a site to the broker too and is offered the group, with a stronger warning.** A website has the locked
  `window.orivon` and asks by its origin as a Web3site does, with no registration test in the broker. The grant question is the
  one place that tells them apart: when the broker holds no manifest for the asker, the question is drawn in the warning style,
  leads with "This is an ordinary website, not a Web3site.", says that a Web3site's code is fixed by its address and this page's is
  whatever its server sends, says that the page can read other websites' pages through this computer and send what it knows out in
  the addresses it asks for, and needs a second press on both buttons that accept (`src/main/consent/website-warning.ts`, whose
  table is shared by every code that warns a website). An asker that cannot be classified reads as a website, so the warning is
  never missing for want of a wiring. The question of each website that follows is the same for every caller.
- **The browser records every read**: caller, website, outcome (a fixed word), status and bytes, in memory and bounded. It
  never records content or an address past the website, and `orivon://report` carries it as counts by integration and website,
  and for a site as `site` and website, with no origin of the site in it.

## Context

The agent has no network of its own and needs the text of a page. A Web3site can have the same need, and the code gives it a read
the person decides, website by website, with the same fence. A code is how it asks, so that the browser asks the person,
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
- **Asking for every address an AI agent reads.** A task that follows the links of a page would ask at each step, and a
  question answered by habit protects nothing. The addresses the browser itself showed are the agent's to follow.
- **Asking for no address past the website.** One yes would then let the model send whatever it has read to that website, in
  the path or the query of an address it wrote.

## Consequences

- A person who allows a website for an integration or a site lets that caller read any address of it, with any query, until they
  clear it. The question shows the first address in full so that the person sees what kind of address is asked. For an AI agent
  the yes covers the addresses it was shown, and any other address of the website asks, so what a model has read cannot be sent
  to an allowed website in an address of its own making without the person seeing the address.
- A task that browses by following the links of the pages it reads asks nothing more than the first question of each website.
  A task that guesses an address, or builds a query from what it read, asks once for each; the person who answers every one
  by habit has given the agent the old rule, one address at a time.
- The report names the websites an integration or a site read. That is the person's own report, shown in full before it is sent.
- A site, a Web3site or an ordinary website, turns the browser into its own reader of whatever it names, from the person's address, and can send what it holds in
  the address it names. The grant question says so, the first read of each website is the person's call, and the address is
  shown in full. A site is held to the bounds of every call and to the sixteen calls in flight a code allows it.
- Search is not part of this code, and a caller that wants one reads the page of a search website the person allowed.
- A page that is not text, or that needs its script to show its text, answers little or nothing.
- No page lists the websites a person allowed or lets them take one back. Clearing a website's data, or a site's settings,
  forgets them; a page that lists them is later work.

## Open questions

- **May an ordinary website's yes to the group be kept?** Its question offers Only this time and Allow on this site, as every
  code's does, and a kept yes lets the page read with no question about the group at its next visit, though not without the
  question of each website. *Provisional:* kept, as for a Web3site. Recommendation: the same as the language model code settles
  for a website, whichever way that goes, so a website is not offered a longer grant for the read than for the model. What would
  settle it: that decision.
- **May a site draw the question of a website without limit?** A page anyone can open is a site too. Each website a site names is asked once, a Not now is kept for
  the run for that website alone, and a site may name another; up to sixteen calls may wait on a question at once. The person can end the run at any question with
  Refuse all, which turns down the website and every other the site asks about until the browser closes. *Provisional:* no daily budget and no fixed cap on the
  websites a site asks about, as the language model code has a budget. What would settle it: a Web3site that reads many websites, and whether a person finds
  Refuse all enough to stop it (the practice test names the run).
- **Is 60 seconds enough for the first read?** It counts the time the person takes to answer.
- **Should an installed AI agent be able to give the browser the person's own words?** Recommendation: not yet. The browser
  keeps the person's messages only of the agent that comes with the browser, so an installed agent asks for an address the
  person wrote as it does for one the model wrote. Settling it needs a way for an agent to hand the browser the person's
  message as such, which is a contract change for every agent.
