# `src/main/standards/site-models/`: the person's models as a site is given them

**What lives here.** A site that is granted `LLM_0_1` uses every model the person connected, subscriptions included, and never learns which connection answered or how it is paid for.
This folder is the layer between the router and the providers that makes that true: one list of models in the browser's own ids, a call routed by the person's order, and nothing
in an answer or a refusal that names a provider.

| File | What it is |
|---|---|
| `canonical-models.ts` | the catalogue's id for a name a service gives a model: a vendor's prefix read off, a dot read as the dash the catalogue writes, a dated copy read as the model it copies, and the newest model of a Claude family for the alias a program takes |
| `site-listing.ts` | the one list of models a site is offered, made of what every provider lists: a model offered twice is one entry with the least of what the providers allow, and a model the catalogue does not know has an id made for this site alone |
| `site-key.ts` | the key those ids are made from: 32 random bytes, made once and kept in the credential vault |
| `known-models.ts` | the library's catalogue of the models of every service it has one for, as one map that is read once |
| `site-face.ts` | `faceTable`: the table of providers with the providers of `LLM_0_1` handed to a site behind a wrapper that reads the site's ids and passes each provider its own |

[`../install-models.ts`](../install-models.ts) is the wiring: it builds the face over the vault and the library's catalogue and `install-standards.ts` puts it in charge of the order.

**Tied to Electron?** No file here. A test hands each file a catalogue, a key, providers written by hand and the real router.

**What it depends on.** [`../model-providers/`](../model-providers/README.md) (the shapes of a model, the catalogue type, the credential vault, the call record's notion of a site), [`../claude-code/limits.ts`](../claude-code/limits.ts)
(the id of the one connection that names its models by alias), [`../standard-router.ts`](../standard-router.ts) and [`../router-types.ts`](../router-types.ts) (the provider and the table), [`../who-pays.ts`](../who-pays.ts) (the rule about who pays),
[`../../../broker/errors.ts`](../../../broker/errors.ts) and [`../../../broker/policy/principal.ts`](../../../broker/policy/principal.ts).

**What it must never import.** `electron`; the model library (the catalogue is handed in by `install-models.ts`, which reads it through `model-providers/pi-bridge.ts`, so the library stays out of the chunk the browser starts from).

**Owner stream.** `broker`.

## Design notes

**A site is offered the browser's own ids, not the services'.** A service's id says who serves the model: an aggregator's vendor prefix (`openai/gpt-5`), the alias a program takes (`sonnet`), the tag of a local server
(`llama3.2:latest`), a dated copy. The module promises a site "never which provider answered or how the model is paid for", and a list made of the services' own ids would break it at the first call. So a site is offered
the id the library's catalogue gives the model, and one entry for a model however many connections offer it. Its limits are the least any of them allows (context, output, tools and images alike), so moving a connection first
changes which one answers and never what the site was told it could ask.

**A model the catalogue does not know has an id of this site's own.** A local model or a new one has no catalogue id, and its own would say where it runs. It is offered under `m-` and 24 hex digits, an HMAC of the site, the
connection and the connection's own id for it, under a key the browser keeps in the credential vault. The same site reads the same id every time; two sites cannot match their lists by it, and a site cannot work backwards from
it. The same tag on two connections is two entries, since nothing says they are one model. Where the vault cannot keep the key (no system keyring, a private session) the key lasts the run, and ids saved by a site stop matching at
the next start. The name of such a model says only what it can do ("Chat model with tools"): a connection's own name for a model the catalogue does not know says that it runs on this computer, or which provider the person uses, so a site is not
shown it, and `SHOW_OWN_NAME_OF_UNKNOWN_MODELS` in `site-listing.ts` is the one place that changes.

**The alias of a program is read as the newest model of its family the catalogue holds.** The Claude connection asks its program for `sonnet`, `opus` or `haiku`, and the program decides which model that is. The newest undated
`claude-<family>-<major>-<minor>` of the catalogue is the best guess without asking the program, and a library whose catalogue is behind the program's makes it a wrong one. Provisional until a live run reads which model answered an alias.
A word is an alias only in the list of the connection that names its models that way: a local model called `sonnet` is an unknown model.

**A call follows the person's order and the rule about who pays, and a site picks nothing.** The router walks the providers it is given in the person's order. For a site each is a wrapper that translates the site's id into the
provider's own and answers `unavailable` for a model the provider does not offer, so the walk goes on before the first item as it does for any provider. A site's request has no field that names a connection, and a model
named in a connection's own id is not a model the site was offered, so it is `unavailable` too. The wrapper hides `billing` from the router and applies the same `paymentWalk` itself, because the router would count a plan that
does not offer the model as a plan that missed and then refuse every connection paid per request; only a plan that failed a call it could have answered is a miss.

**Integrations the person installed and the built-in agent keep the providers' own ids.** They are the person's: an integration picks a connection by the id of its row and asks it for the models it lists, and the agent asks the first
connection for its default. A site is neither, so only a caller that is not an integration and not the browser itself is given the face.

**A refusal is the router's words.** The router gives every failure one wording per code and drops a provider's own text and reason, so a usage limit, a sign-in needed, a lost connection, a model nobody offers and a spent budget reach
a site as a code and a few words that name no provider, plan or program. The face adds no words of its own and passes no error text through. The person's own words (the Models page, the report) keep the detail.

**The report counts the calls of sites by how they ended.** `ModelStatus.siteCalls` is the call record's entries made by a site or an extension, counted by outcome for each connection, so a report states how each kind of connection
(a key, a server of this computer, a plan) answered sites. It names no site, no model and no content.

**A site cannot name another site's conversation, but can still ask what is cached.** A conversation id a site sends reaches a service only as a key of that site (`../model-providers/conversation-key.ts`), so a site cannot steer its request to the
place another site's prompt was cached, and the service learns neither the site nor its id. That is not the whole of what a shared account's cache tells. It is kept by what a request begins with, so a site that sends the instructions and tools another
site publishes is answered faster, and its usage reports `cachedInputTokens`, while the person's recent use of that site is still cached. A site learns one bit for each cache lifetime (its own first request fills the cache), at the price of the
tokens it spends. This is not closed in this build; removing `cachedInputTokens` from what a site reads would close the count but not the time to the first item.
