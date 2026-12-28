# ADR-0143: `orivon.site` is the same object as `orivon.app`

- **Status:** accepted
- **Date:** 2026-10-22
- **Type:** product / architecture
- **Decided by:** owner

## Decision

The capability API gains `orivon.site`, typed `OrivonSite`, an alias of `OrivonApp`. In a page it is the very object
`orivon.app` is (`orivon.site === orivon.app`). Both names are supported with the same members, and neither is
deprecated. In a Worker every read of either name is a fresh forwarding proxy over the same page-side object.

## Context

The product calls what it runs a Web3site. The API names the object that describes the running site `app`, and every
site written so far uses that name. A page written with the product's word must type-check against `src/contracts/`,
and an existing page must keep working.

## Alternatives considered

- **Rename `app` to `site` at a contracts version.** Rejected: it breaks every site that exists, for a name.
- **Keep only `app`.** Rejected: the word the product uses stays out of the code a person writes.

## Reasoning

A type alias costs one line in `src/contracts/`, and at run time one more property pointing at an object that already
exists. It removes the pressure to rename later, which is the expensive change.

## Consequences

- The documentation shows two names for one object, and says so in one place.
- A Worker forwards `site` paths through the same proxy it uses for `app`, so identity holds in pages only.
- The type promises `site` before a runtime provides it: the runtime change follows straight after this one.

## Reversibility

- **Cost to reverse:** moderate. Removing a name once pages use it breaks them; adding it was cheap.
- **What would make us revisit:** a second name for the same object proving to confuse people writing sites more than it helps.
