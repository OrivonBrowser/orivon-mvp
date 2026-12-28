# `src/main/standards/web-fetch/`: reading a web page for a site or an integration, as the provider of `WEB_FETCH_0_1`

**What lives here.** The one provider of `WEB_FETCH_0_1`, the code through which a site (a Web3site, or an ordinary website, whose grant question carries a stronger warning) or an integration reads a public web page as text. An extension is not offered the code
(`../../../broker/capabilities/use.ts`). A call is judged as
an address, the person is asked about its website, the name is judged by where it leads, one GET is sent by the person's route, the page is cut and
reduced to text, and the read is written in a record that holds no content. The module is `src/standards/official/web-fetch-0-1.json`; the
decision is the ADR on reading a web page.

| File | What it is |
|---|---|
| `limits.ts` | the named bounds: bytes read, characters answered, length of an address, redirects, reads and answers kept, and the one port an address may name |
| `target.ts` | `parseTarget`: an address as the page reader takes it, https, with what [`../../route/public-read/address-fence.ts`](../../route/public-read/address-fence.ts) asks of every address as written (no credential, port 443, no fragment, no name or literal for this computer or a local network), and no name of the verifier or under a found domain |
| (the fence) | The address check after the person's answer (`checkReach`), the judging of each response by the address it came from, the road a read leaves by and the pinned road are in [`../../route/public-read/`](../../route/public-read/README.md), which the Swarm node's road and the hosted roads import as well |
| `page-text.ts` | the one file that imports `html-to-text`: markup read as the text a person sees, hidden markup left out, links written with their addresses, control and direction characters taken out, the markup cut where it nests deeper than any page does or where its nested quotes and lists would make the library write more than any page needs (`MAX_QUOTING_WORK`), and the cut at the character bound; a page cut for either says `truncated` |
| `page-road.ts` | by which way a read is made for the page a call began in: its tunnel, or its website's own route when it is in none |
| `read-page.ts` | one read: the loop over an address and its redirects, each judged and asked about one `GET` with nothing of the caller's on it, the body read to the byte bound, its character set, and the text; every failure is a `PageFailure` with the code the caller sees and the word the record keeps |
| `read-question.ts` | the question the person is asked: who asks (a site by its origin, an integration by its name and the site that offered it), the website, and the address in full; a site's question has a third answer, Refuse all, and says what it does |
| `origin-answers.ts`, `answers-file.ts` | the websites the person allowed for each caller, a site or an integration: kept in the profile for Allow (for the run for a loopback or plain-http caller), for the run for Not now and for Refuse all (every website a site asks about), carrying what a build cannot read, and forgotten with a site's data |
| `fetch-record.ts` | the reads of the run by caller, website, outcome and bytes, bounded, never a word of a page, the count of reads by road, and what `orivon://report` states of them |
| `web-fetch-provider.ts` | `createWebFetch`: the `CodeProvider`, the question asked once for concurrent reads of a website, the record, and what forgets a site, the answers and a span of history |

**Tied to Electron?** No file here. `read-page.ts` takes the `fetch` it is given and the resolver it is given, the provider takes the way to ask the
person, and `answers-file.ts` takes a path, so a test hands them fakes. `../install-web-fetch.ts` is the tied part: `net.request` through `ownFetch`,
Chromium's resolver, the question panel and the profile folder.

**What it depends on.** [`../standard-router.ts`](../standard-router.ts) (the provider type), [`../builtin-providers/environment.ts`](../builtin-providers/environment.ts)
(whom a call serves and the time it has left), [`../../route/public-read/`](../../route/public-read/README.md) (the fence, the watch of what a response connected to and the road a read leaves by),
[`../../route/own-requests.ts`](../../route/own-requests.ts) (the type of the person's route), [`../../../protocols/verifier-host/url-fence.ts`](../../../protocols/verifier-host/url-fence.ts) (the type of the lookup),
[`../../route/found-names.ts`](../../route/found-names.ts) and [`../../../protocols/address.ts`](../../../protocols/address.ts) (which names only the browser's own record decides: the one list),
[`../../../broker/policy/principal.ts`](../../../broker/policy/principal.ts), [`../../../broker/errors.ts`](../../../broker/errors.ts), [`../../../broker/adapters/atomic-write.ts`](../../../broker/adapters/atomic-write.ts), the question type of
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

**A site can refuse every website it asks about.** The question a site draws for a website has a third answer, Refuse all, beside Allow and Not now (an integration's has two). It turns down
that website and every other the same site asks about, for the run: the lifetime of Not now, which is the browser's run, so nothing is written to the profile, the next run asks again, and a site's data, its reset settings and Clear browsing data
forget it. A later read of a website the site has no kept answer for is `denied` before any question is drawn and before the name is looked up, and the questions the site has waiting are ended and refused without being shown (`createWebFetch`
hands each question a signal it ends). A website the site was allowed before is still read: the answer being refused is a question, and the site's grant of the code is the broker's and is not touched. Another site, and an integration the site
offers, are asked as before. Escape and a closed question mean Not now, never Refuse all. The report counts the sites refused (`answers.refusedAll`), never which site or website.

**A refusal of the address and a name that leads nowhere public are told apart only where the caller's own text is at fault.** An address wrong as written
(not https, a credential, a port, a literal that is this computer or a local network) is `invalid`; a name that does not resolve and one that resolves inside
are both `unavailable`, so what a caller learns is never where a name leads.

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
