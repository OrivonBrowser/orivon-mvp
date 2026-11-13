# `src/main/standards/web-fetch/`: reading a web page for a site or an integration, as the provider of `WEB_FETCH_0_1`

**What lives here.** The one provider of `WEB_FETCH_0_1`, the code through which a site (a Web3site, or an ordinary website, whose grant question carries a stronger warning) or an integration reads a public web page as text. An extension is not offered the code
(`../../../broker/capabilities/use.ts`). A call is judged as
an address, the person is asked about its website, the name is judged by where it leads, one GET is sent by the person's route, the page is cut and
reduced to text, and the read is written in a record that holds no content. The module is `src/standards/official/web-fetch-0-1.json`; the
decision is the ADR on reading a web page.

| File | What it is |
|---|---|
| `limits.ts` | the named bounds: bytes read, characters answered, length of an address, redirects, reads and answers kept, and the one port an address may name |
| `target.ts` | `parseTarget`: an address as written (https, no credential, port 443, no fragment, no name or literal that is this computer, a local network or the verifier), and `checkReach`: the same address by what its name resolves to, through the verifier host's `url-fence.ts` |
| `page-text.ts` | the one file that imports `html-to-text`: markup read as the text a person sees, hidden markup left out, links written with their addresses, control and direction characters taken out, the markup cut where it nests deeper than any page does or where its nested quotes and lists would make the library write more than any page needs (`MAX_QUOTING_WORK`), and the cut at the character bound; a page cut for either says `truncated` |
| `read-page.ts` | one read: the loop over an address and its redirects, each judged and asked about one `GET` with nothing of the caller's on it, the body read to the byte bound, its character set, and the text; every failure is a `PageFailure` with the code the caller sees and the word the record keeps |
| `connection-watch.ts` | what a response connected to: the browser's report of the address each response came from, kept by request, judged with the rule of `target.ts`, and `connectionChecked`, which cancels a response that came from anywhere but a public address before any of it is read, and, when it is given a lookup (`reach`), refuses a name that leads inside before the request is made. It also hands a request that leaves by the pinned road to the send it is given for that road, and `watchPinned` keeps what the pinned endpoint reports connecting to a host and port while one request is in flight. The page reader, the Swarm node's road and the hosted roads of [`../../route/hosted-road.ts`](../../route/hosted-road.ts) are its three users |
| `proxy-road.ts` | the road a read leaves by: `readRoadOf` chooses it (a tunnel is `unjudged`, the name relay running is `pinned`, anything else is `roadOf`'s answer), and `roadOf` reads a proxy answer (`resolveProxy`, a script's list) entry by entry, judges the host of each proxy with the fence an address of a page passes, and refuses a read before any request when one is inside |
| `pinned-road.ts` | the road of a read while the name relay runs: one lookup of each name of a read through the relay, kept for the pin, and the request made through the pinned endpoint to the address that was judged and to no other |
| `read-route.ts` | `createReadRoute`: what a read is given, its fence (the relay's lookup while the relay runs, this computer's resolver otherwise), its send (the road `readRoadOf` chose, checked by `connection-watch.ts`) and the road the last request took |
| `read-question.ts` | the question the person is asked: who asks (a site by its origin, an integration by its name and the site that offered it), the website, and the address in full; a site's question has a third answer, Refuse all, and says what it does |
| `origin-answers.ts`, `answers-file.ts` | the websites the person allowed for each caller, a site or an integration: kept in the profile for Allow, for the run for Not now and for Refuse all (every website a site asks about), carrying what a build cannot read, and forgotten with a site's data |
| `fetch-record.ts` | the reads of the run by caller, website, outcome and bytes, bounded, never a word of a page, the count of reads by road, and what `orivon://report` states of them |
| `web-fetch-provider.ts` | `createWebFetch`: the `CodeProvider`, the question asked once for concurrent reads of a website, the record, and what forgets a site, the answers and a span of history |

**Tied to Electron?** No file here. `read-page.ts` takes the `fetch` it is given and the resolver it is given, the provider takes the way to ask the
person, and `answers-file.ts` takes a path, so a test hands them fakes. `../install-web-fetch.ts` is the tied part: `net.request` through `ownFetch`,
Chromium's resolver, the question panel and the profile folder.

**What it depends on.** [`../standard-router.ts`](../standard-router.ts) (the provider type), [`../builtin-providers/environment.ts`](../builtin-providers/environment.ts)
(whom a call serves and the time it has left), [`../../route/own-requests.ts`](../../route/own-requests.ts) (the type of the person's route),
[`../../route/name-relay/pinned-endpoint.ts`](../../route/name-relay/pinned-endpoint.ts) and [`../../route/name-relay/relay-lookup.ts`](../../route/name-relay/relay-lookup.ts) (types only: the endpoint a read is pinned on and the lookup of a name),
[`../../../protocols/verifier-host/url-fence.ts`](../../../protocols/verifier-host/url-fence.ts), [`../../../broker/policy/address.ts`](../../../broker/policy/address.ts),
[`../../../broker/policy/origin.ts`](../../../broker/policy/origin.ts), [`../../../broker/route/onion.ts`](../../../broker/route/onion.ts) and
[`../../../protocols/builtin.ts`](../../../protocols/builtin.ts) (which addresses and names are refused: the one list), [`../../../broker/policy/principal.ts`](../../../broker/policy/principal.ts),
[`../../../broker/errors.ts`](../../../broker/errors.ts), [`../../../broker/adapters/atomic-write.ts`](../../../broker/adapters/atomic-write.ts), the question type of
[`../../shell/question/question-spec.ts`](../../shell/question/question-spec.ts), and `html-to-text` and `htmlparser2`, in `page-text.ts` alone.

**What it must never import.** `electron`; `html-to-text` or `htmlparser2` anywhere but `page-text.ts`; a file that opens a connection of its own. Nothing here makes a request
except through the `send` the provider is given, and nothing here keeps a second list of the addresses that are refused.

**Owner stream.** `broker`.

**A site is asked as an integration is, by its own principal.** The question names the site by its origin and keeps its Allow under the site alone, so one site's yes reads nothing for another site or for an integration the site offers. The record names the caller `site`, never the origin. A site's grant of the group is asked by `orivon.use`, whose question says the group can send what it sees out through the addresses it reads (`../../consent/code-grant-words.ts`); this directory knows nothing of it, and trusts the broker to have offered the group to a site or an integration alone.

**A read sends nothing of the person's or the caller's.** The request has no cookie (the default session's are neither sent nor stored), no credential, no
referrer, no body and no header but `Accept`. The only thing a website learns is the address it was asked for, in full, and the network address the request
leaves from, which is the tunnel's exit while the browser is on one.

**The person is asked before the name is looked up.** A refusal therefore tells the resolver nothing, and a read the person did not allow sends nothing. The
cost is that a name that leads inside is asked about first and refused after: the question names a website that can never be read, and an Allow for it is kept
until it is cleared.

**A site can refuse every website it asks about.** The question a site draws for a website has a third answer, Refuse all, beside Allow and Not now (an integration's, and the agent that comes with the browser's, has two). It turns down
that website and every other the same site asks about, for the run: the lifetime of Not now, which is the browser's run, so nothing is written to the profile, the next run asks again, and a site's data, its reset settings and Clear browsing data
forget it. A later read of a website the site has no kept answer for is `denied` before any question is drawn and before the name is looked up, and the questions the site has waiting are ended and refused without being shown (`createWebFetch`
hands each question a signal it ends). A website the site was allowed before is still read: the answer being refused is a question, and the site's grant of the code is the broker's and is not touched. Another site, and an integration the site
offers, are asked as before. Escape and a closed question mean Not now, never Refuse all. The report counts the sites refused (`answers.refusedAll`), never which site or website.

**A refusal of the address and a name that leads nowhere public are told apart only where the caller's own text is at fault.** An address wrong as written
(not https, a credential, a port, a literal that is this computer or a local network) is `invalid`; a name that does not resolve and one that resolves inside
are both `unavailable`, so what a caller learns is never where a name leads.

**A response is judged by the address it came from, as well as by the name that led to it.** `checkReach` resolves the name and judges the answers, and the network stack then
resolves it again for the request, so a name whose answer changes between the two (a record with no lifetime) could pass the first and connect to this computer or a local network.
The session reports the `ip` of each response it received (`onResponseStarted`, and `onBeforeRedirect` for a redirect); `connection-watch.ts` keeps it by request address and judges it
with `isPublicUnicast`, and a response from any other address is cancelled before its body is read and the read is `unavailable` (the record's word is `connected-inside`). A response
that reports no address is refused alike (`unobserved`), since it cannot be told from one that came from inside. The listener is on only while a read is in flight. It does not judge a request that left for a tunnel's front, whose far end resolves the name: the address connected to is the front's. Through a tunnel that leaves only what the tunnel's
exit can reach unjudged. The request itself, one `GET` with nothing of the person's, still reaches whatever listens at the address in that window; what is closed is that nothing of the answer is read or handed on.

**A proxy is judged in place of the connection.** A proxy resolves the name itself, so the address a response reports is the proxy's and what a read reaches is what the proxy can reach. `proxy-road.ts` reads the session's answer for
the address (`resolveProxy`: `DIRECT`, or the list a script gives, `PROXY host:port; DIRECT`), once, before the request and after the person's answer, and judges the host of every proxy entry with the fence an address of a page
passes. A read is `unavailable`, with the record's word `proxy`, before any request when one is inside (a literal that is not public, a name that resolves to such an address, to none or not at all, or an entry that cannot be read); every
entry is judged because the session moves to the next when one does not answer. A list that starts with `DIRECT` is the server's road. A proxy on a public host is let through, and a response of it that still reports an inside address is
refused as any. The refusal is worded as the proxy's (`PROXY_WORDS`), the same for every address, and says nothing of the proxy; `orivon://report` counts it as `proxy` with no address. This holds while "Look up site addresses in Orivon, not in your proxy" is off, which is its default.

**While the name relay runs, a read is made to the address that was judged.** The proxy's own lookup is what the checks above cannot see, so with the setting on no lookup of the proxy's is used: `pinned-road.ts` asks the relay for the addresses of each name of a read (the address and each redirect), once,
the fence judges every address that comes back, and the request is made through the pinned endpoint the tab icon and the CCIP gateway share, which connects to the address pinned for the host and port and to nothing else. The name is never sent to
the proxy; it is asked `CONNECT <address>:<port>`. The road is chosen in `readRoadOf` alone, so a proxy on this computer is not asked about: `pinned` is the road whenever the relay runs and the read does not leave by a tunnel, which resolves the name at its far end and stays `unjudged`. A hop the endpoint refuses (`unpinned`) and an address that is not
public end the read with the words a read already has, `unavailable` with the record's `unresolved` or `inside`. The endpoint reports the address it connects to before a response reaches the reader, and `watchPinned` compares each report for the host and port with the address pinned: a response that came from any other is cancelled
unread (`connected-inside`). A response that rides a connection an earlier request opened makes no report, and is not refused for that: the endpoint connects to a pinned address and to none other, so a connection it holds went to an address a read judged.
Two reads of one host and port that are pinned to different addresses at once can fail closed this way, which is a refusal and never a read of a wrong address. Turned off, the same read is `unavailable` as above, and the next one is asked of the session's proxy again. The report counts the reads of the run by road (`server`, `proxied`, `unjudged`, `inside-proxy`, `pinned`), above zero only, and states no website, address or url with them.

**An AI agent's read asks for an address its model composed before this provider is reached.** A website's Allow is kept for any address of it, and an address can carry what a caller has read.
The agent's channel ([`../../integration-host/channel-agent.ts`](../../integration-host/channel-agent.ts)) reads the address from the call by the module's own field (`fetchText`'s `url`) and
`../../agent-floor/reads.ts` asks the person, with the address in full, unless the browser showed the agent that address in the run; a no ends the call `denied` with the words every refused call has,
and the website's own question comes only after a yes. Nothing here knows whether a caller is an agent. A redirect is the server's choice and is not asked about by that rule; it is judged and asked about
as a website, as ever.

**A redirect is a new read.** `redirect: 'manual'` hands the response back, so the next address is judged, asked about and resolved like the first before a request is
made to it, and at most five are followed. A redirect inside the website, to an address that passes, is followed without a question.

**A body is read to a bound and cancelled.** At most 2 MiB comes off the network whatever the page says it is, and the stream is cancelled after, so a server that never stops
sends nothing more. The character set is the header's, then a `meta` tag in the first kilobyte, then UTF-8.

**The record is of the run and bounded.** The latest 200 reads are kept in memory. A report states them as counts by integration and website; the website of a read that never had
a valid address is written `-`.

**What forgets what.** The history service tells `forgetReads` the span it cleared. A site's data (the Web3sites delete plan, the site popup's "Delete all data", Settings' site data list), and a
reset of a site's settings, forget the answers and the reads that name the site, as the site itself, as the site that offered an integration or as the website read; Clear browsing data forgets every answer with the site settings.
A private session keeps the answers in memory alone.
