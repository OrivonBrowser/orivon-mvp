# `src/main/standards/site-models/`: the person's models as a site is given them

**What lives here.** A site that is granted `LLM_0_1` uses every model the person connected, subscriptions included, and never learns which connection answered or how it is paid for.
This folder is the layer between the router and the providers that makes that true: one list of models that names no connection, a call routed by the person's order, and nothing
in an answer or a refusal that names a provider.

| File | What it is |
|---|---|
| `site-listing.ts` | the one list of models a site is offered, made of what every provider lists: a model two providers say is one (`known`) is one entry with the least of what they allow, and a model none says it knows has an id made for this site alone |
| `site-key.ts` | the key those ids are made from: 32 random bytes, made once and kept in the credential vault |
| `site-face.ts` | `faceTable`: the table of providers with the providers of `LLM_0_1` handed to a site behind a wrapper that reads the site's ids and passes each provider its own |

`install-standards.ts` is the wiring: it builds the face over the vault and puts it in charge of the order.

**Tied to Electron?** No file here. A test hands each file a key, providers written by hand and the real router.

**What it depends on.** [`../../keyring/credential-vault.ts`](../../keyring/credential-vault.ts), [`../standard-router.ts`](../standard-router.ts) and [`../router-types.ts`](../router-types.ts) (the provider and the table), [`../who-pays.ts`](../who-pays.ts) (the rule about who pays),
[`../../../broker/errors.ts`](../../../broker/errors.ts) and [`../../../broker/policy/principal.ts`](../../../broker/policy/principal.ts).

**What it must never import.** `electron`; the model library; a service's or a vendor's name, or a list of models: what a model is, its provider says.

**Owner stream.** `broker`.

## Design notes

**A site is offered one list that names no connection.** A connection's own id says who serves the model: an aggregator's vendor prefix (`openai/gpt-5`), the alias a program takes (`sonnet`), the tag of a local server
(`llama3.2:latest`), a dated copy. The module promises a site "never which provider answered or how the model is paid for", and a list made of those ids would break it at the first call. So a provider that knows which model it serves says it
in `known`, the public id and name its maker gives it, and a site is offered that: one entry for a model however many connections offer it. The browser holds no table of vendors or models and reads nothing out of an id. Its limits are the
least any of them allows (context, output, tools and images alike), so moving a connection first changes which one answers and never what the site was told it could ask. Where providers word a name differently, the site reads the one that
sorts first, so the order does not change it either. A provider's `known` is believed as the rest of its list is: it is an integration the person installed.

**A model no provider says it knows has an id of this site's own.** A local model or a new one has no maker's id, and its own would say where it runs. It is offered under `m-` and 24 hex digits, an HMAC of the site, the
connection and the connection's own id for it, under a key the browser keeps in the credential vault. The same site reads the same id every time; two sites cannot match their lists by it, and a site cannot work backwards from
it. The same tag on two connections is two entries, since nothing says they are one model. Where the vault cannot keep the key (no system keyring, a private session) the key lasts the run, and ids saved by a site stop matching at
the next start. The name of such a model says only what it can do ("Chat model with tools"): a connection's own name for such a model says that it runs on this computer, or which provider the person uses, so a site is not
shown it, and `SHOW_OWN_NAME_OF_UNKNOWN_MODELS` in `site-listing.ts` is the one place that changes.

**A call follows the person's order and the rule about who pays, and a site picks nothing.** The router walks the providers it is given in the person's order. For a site each is a wrapper that translates the site's id into the
provider's own and answers `unavailable` for a model the provider does not offer, so the walk goes on before the first item as it does for any provider. A site's request has no field that names a connection, and a model
named in a connection's own id is not a model the site was offered, so it is `unavailable` too. The wrapper hides `billing` from the router and applies the same `paymentWalk` itself, because the router would count a plan that
does not offer the model as a plan that missed and then refuse every connection paid per request; only a plan that failed a call it could have answered is a miss.

**A provider that does not say in time which models it offers ends the call.** It may offer the model and be paid by a plan, and an installed provider does not say how it is paid, so a site's call that names a model ends with `limit`
at a provider whose list has not come after `SOURCE_WAIT_MS`, and is not moved to a provider that may bill for it. One whose list fails is passed over: a provider with nothing connected fails so every time. The list a site is offered leaves both out.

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
