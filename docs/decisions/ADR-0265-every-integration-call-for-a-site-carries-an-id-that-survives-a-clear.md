# ADR-0265: Every integration call for a site carries an id that survives a Clear

- **Status:** proposed (draft); accepted with the change that hands the id
- **Date:** 2026-12-10
- **Type:** architecture (contracts)
- **Decided by:** owner (answer of 2026-12-09)
- **Builds on:** [ADR-0254](ADR-0254-a-component-hears-clear-through-its-own-export.md) (what a Clear tells an integration), the `partition` stamp of `IntegrationCallContext` and `OrivonIntegrationHost.onForget`

## Decision

`IntegrationCallContext` gains an optional `siteId`, and the handler of `OrivonIntegrationHost.onForget` gains a third
argument, `siteIds`.

`siteId` is an opaque id of the site a call serves. A call that serves a site's own request carries the site's id; a call an
integration makes inside a site's chain, through `IntegrationCallContext.use`, carries the id of the pair of the site and that
integration, never the site's own. The id is the same on every call made for the site (or the pair) in this profile, it is kept
across a Clear of the site's data, and only a Delete of the site (or the removal of the site's separate storage in one tunnel
profile, for that profile's id) ends it: the next call made for the site afterwards is handed a new id. An integration's own
call carries the integration's own id, made as the scope its names were kept under before this change (so what it published
keeps its place) and ended by no site's Delete. A call the browser makes for itself carries none. The id names no origin and
cannot be turned back into one, and the browser never hands it to the site: the router refuses and strikes an answer, a
stream item or the words of a failure that hold the exact text of the id handed for the call.

`siteIds` lists the ids a Delete ended that this integration was handed, at most 64 at a time, in the same message as the
stamps the Delete retired; an integration that holds no stamp the Delete retired is told the ids alone, and a handler that
declares two arguments is not called for ids alone, since it reads none. A host asleep at the Delete hears the ids with the
stamps it missed, in one message, when it next starts. A Clear gives it an empty list: the id outlasts the Clear, which is its
point. A handler that takes two arguments hears no difference, and a component built against the earlier `call-context`
reads no id and is told no list.

The member is generic. The browser knows nothing of what an integration keeps under the id; the integrations decide what to
do with it.

## Context

An integration that keeps something for each site (a feed, a folder, a name, an account) cannot use `partition` to find it
again after a Clear: a Clear replaces what every stamp is made with, so the integration has to drop what it kept under every
stamp, and what it kept for the site goes with them. The owner answered that a Clear does not remove what such an integration
keeps for a site, as today, and that the browser gives every integration a per-site id that survives a Clear, so that each can
find what it kept; the same id lets any integration recognise a site after the person cleared it. The browser holds no
knowledge of what is kept: it is "just an exchange with the integration standard".

An earlier attempt gave the id only to calls of a group its standard marked, and only once the person confirmed it. That put
a notion of what integrations keep into the browser and was set aside.

## Alternatives considered

- **Hand the id only to groups a standard marks.** It gives the browser a list of integration purposes to know and keep
  current, and an integration of any other kind that wants to find a site again cannot. It is the earlier attempt above.
- **Keep the stamp across a Clear.** `partition` is what a Clear replaces so that every integration drops what it kept per
  site without being told which sites there were. Making it outlast a Clear removes that guarantee for every integration
  already written against it.
- **Let an integration derive its own id from the origin.** An integration is never told the origin of the site it serves.
- **Wipe the lasting data at Clear.** It is what the owner turned down.

## Reasoning

The id is the smallest member that lets an integration find what it kept for a site after a Clear and drop it at the Delete,
and it needs nothing in the browser to know what is kept. It is added beside `partition` and follows the same rules for which
call carries it, so an integration that already reads `partition` reads this one the same way. Both additions are optional or
extra arguments, so nothing built breaks.

## Consequences

- **Any integration the site calls may recognise the site after a Clear.** This is the cost the owner accepted. Every
  integration a site's own call reaches is handed the same id for that site, so integrations that compare notes can tell they
  served one site, and each can tell it has met the site before for as long as the profile keeps the site. A Clear removes what
  the browser holds about a site, not what an integration keeps under an id it was given; a Delete is how the person makes
  integrations forget a site. The security model records it as a threat with this residual.
- A public contract grows: the SDK copies of `src/contracts/` and of `resources/wit/orivon-integration.wit`
  (`@orivon/contracts`, `@orivon/integration`) take `siteId` and `siteIds` at the next sync. A component's `call-context`
  gains the option `site-id`; the component host of this build hands none and tells no list.
- The browser must keep the id for each site for as long as the site is kept and end it at the Delete of the site, with the ids
  of the pairs made with it, and it must tell the integrations that were handed each one. That work, and the specs that prove the
  two catalogue rows, come with the change that hands the id.
- An integration must not put the id in an answer to the asker, who may be the site. The contract says so, and the browser
  refuses and strikes an answer that holds the exact text: a tripwire for the plain mistake, not a defence against an
  integration that changes the text on its way out.
- The id of a call in a site's chain is the pair's, so a name an integration published from inside a site's chain before this
  change (kept under the integration's own scope) is reached by the integration's own calls, which carry that scope as its own
  id, and not by its chain calls. No integration in this repository publishes names from a chain.
- The scope the node keeps a principal's names under follows the generation of the id handed for the site, so what the node
  holds and what an integration is handed name the same site until a Delete ends both. The salt the id is made with also
  reaches the verifier host, which makes the node's scope from it for as long as core makes that scope.
- The record is bounded, *provisionally*: 8,192 ids for one integration, 1,024 integrations, 65,536 ids together, 4,096 ended
  ids owed to one integration, and the generations of 65,536 deleted sites. Past a bound the oldest records are let go of and a
  site is still handed its id, instead of refused; an integration is then not told when a Delete ends an id whose record was
  let go of, and a deleted site long enough ago may be handed the id it had. The record is written shortly after the call
  that makes it, in batches, and at once for a Delete.
- `site-ids.json` keeps, across a Clear and after a Delete, a salted digest of every site that called a hosted integration,
  with the salt in the same folder: whoever holds the profile's files can test a list of origins for "used" or "deleted". The
  security model records it.

## Reversibility

- **Cost to reverse:** expensive once an integration reads the member: removing `siteId` breaks every integration that
  keeps something under it.
- **What would make us revisit:** an integration that needs to find a site after a Clear and cannot, or a finding that two
  integrations a site calls compared the id to follow a person, which would call for an id for each integration.
