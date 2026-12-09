# ADR-TBD: The check before publishing reads what a call publishes through the integration that answers it

- **Status:** proposed (provisional: it rests on an open owner question, below)
- **Date:** 2026-12-09
- **Type:** security
- **Decided by:** AI recommendation, built provisionally while the owner has not answered

## Decision

A group's `confirmEachCall.scan` may be `{ by, list, read }` in place of `true`. `by` names the argument of a marked function that says what the
call publishes (an upload's id, a content id); `list` and `read` are two functions of one browser-only group of the same standard, each taking `by` and
a `path`: `list` answers what is at a path (`kind`, `entries`, `more`), `read` the bytes of one file. For a marked call that names its content, the router
takes the provider its walk would ask first, the check before publishing reads every file through `list` and `read` of that provider as the call's own
parties (the same caller, chain and tab, so the page names the same space), and the call then goes to that provider alone. A provider that fails after the
content was read is not walked past, because another would publish what was not checked. A call whose content cannot be read, because the provider does
not answer the group, answers in the wrong form, or fails, is refused: the check never passes content nobody read. `scan: true` stays, read through the
browser's own reader, until every mark that uses it has a source.

The check keeps its answers, its bounds, the Auto answer for an agent and its sheet. It remembers an answer for what was found under a name, never for a
name alone, because the same name (an upload id a site reuses) can hold other files the next time.

`SWARM_0_4` is the first standard to use it (`upload` reads the staged archive through `stagedList` and `stagedRead`), and `IPFS_0_2` and `IPFS_0_3` gain
a group `scan` (`keptList`, `keptRead`) that stays unused while the browser answers their `publish` and `address` groups. A group may also carry
`lastingKeys`, the groups whose calls make or list the keys that keep a site's published names and feeds.

## Context

Content a site publishes has been read by the browser from the site's own space on this computer, through a reader that knows IPFS. A publish that
takes the files themselves (Swarm: the site hands over the data and the integration works out the reference) has no such space, and no code of the browser
reads what an integration holds. The owner's rule is that no content id reaches Swarm and that nothing in the browser reads one network's storage for
another; the check before publishing must still read exactly what is published. The integration that publishes holds the bytes and its network grant
already, so its read is no weaker than the upload.

## Alternatives considered

- **The router keeps a copy of every chunk a site stages and scans the copy.** The check would never depend on the integration, but the browser would hold up
  to 128 MiB more, and an IPFS folder handed over in earlier calls would still need the browser's own IPFS reads, which is what the rule removes. This is the
  open owner question.
- **Leave the check to the integration.** Rejected: a check that the publisher runs on itself can be skipped by the publisher.
- **Let a site call the reading functions.** Rejected: the group is browser-only, so a site cannot feed the check anything else.

## Reasoning

One rule serves a staged archive and a kept folder: the browser reads through a group the standard defines and never through a store of its own. Pinning the
call to the provider that was read keeps the content that was checked and the content that is published the same bytes.

## Consequences

An integration that answers a marked group must answer its `scan` group too, or its calls are refused. A call is no longer walked to a second provider after
the first fails: the site retries. The marked call's provider is the first one the walk would ask, so the person's order decides which integration is read.
The scan reads are the browser's calls, held to the function's time and the call's, not counted against a site's call bucket.

## Reversibility

- **Cost to reverse:** moderate: the format, the router's walk and two standards change together.
- **What would make us revisit:** the owner choosing to have the browser keep a copy of what a site stages; or a standard whose publisher cannot answer a read of
  what it holds.
