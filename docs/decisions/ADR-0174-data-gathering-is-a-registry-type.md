# ADR-0174: The registry of integrations owns the load order

- **Status:** accepted; amends [ADR-0146](ADR-0146-a-name-loads-from-several-records-in-the-order-the-person-sets.md) on where the order is kept
- **Date:** 2026-10-29
- **Type:** architecture
- **Decided by:** owner (one source of truth for what loads a name, in the registry of integrations); AI recommendation for the shape below, *provisional* where marked
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (one registry of integrations for each profile)

## Decision

The order a name's content is loaded in, and what each source does (On, Ask or Off), are the `data-gathering` rows of the
profile's registry of integrations. The setting `web3.loadOrder` is gone from the schema; nothing but the registry holds
the order.

- **One list over every record type.** The group of a `data-gathering` row is its record type, as before, but its
  `order` counts over all the rows of the type, so the single priority table lives in the registry and the order inside
  one record type is the relative order of its rows. An edit of one record type's rows refills the places those rows
  held; a move across record types is one command (`moveInList`) that takes a place among all the rows.
- **Built-in rows start in the recommended order.** `builtin:load-<source>` rows carry the mode and the place the
  recommended order gives them, so a new profile starts as the setting's default did. A person's choices are kept in
  `builtins.json` with the other built-ins, and a private window reads its copy.
- **Installed sources join the table.** A source an installed integration brings is a row `<origin>#<declarationId>`,
  and the load order text form (`id:mode`, space separated) accepts it beside the built-in ids. The words of an installed
  row come from the registry; the words of a built-in come from the table of built-ins.
- **Every reader and writer moves to the registry.** The Loading view sends its changes to the integrations domain
  (`setState`, `moveInList`, `arrangeLoading`); the Available networks switch for IPFS rewrites the node and gateways
  rows; the verifier host config, the per-site Load from choice and the second source of a cross-check are built from
  the registry's rows; the verifier re-reads the order when the registry's load order changes, and not for any other
  change of the registry. Settings > Web3 shows the order as one line, read from the web3 domain.
- **An endpoint source is a new egress.** A data-gathering declaration's `endpoint` is a verifier-host egress reached only
  through its registry row. It is fenced like CCIP-Read and `checkUrl`: https only, public unicast addresses, no
  credentials, loopback only in test builds, and under the per-row sub-deadline. The endpoint learns the content id of
  each block it is asked for.
- **The old setting is migrated, once per start while it exists.** A profile whose `settings.json` holds
  `web3.loadOrder` (or the older `web3.ipfsSource`) has its order and modes written to the registry; the key is dropped
  once the registry has kept the result, and nothing is written in a private window. The key is read through the
  retired-key passthrough, so a file that carries it keeps working, and `web3.ipfsSource` is read by the IPFS package's carry of its rows and dropped with them.

## Context

The load order began as one setting with a text value, written by Settings alone. Integrations later made the sources of
a record type rows of one registry, and each new reader (the Loading view, the networks switch, the site info Load from
page, the cross-check) had to choose between the registry and the setting. Two places holding the same fact disagree
the first time one of them is written without the other.

## Alternatives considered

- **Keep the setting and mirror it into the registry.** Rejected: every writer would have to write both, and a mirror
  written from the setting drops what the registry holds that the setting cannot spell, the rows installed sources add.
- **One ordered list for each record type, and a fixed sequence of the types.** Rejected: the table the person edits is
  one list over all the types (the owner record, then the nodes, then HTTPS), and a fixed sequence cannot say that a
  Swarm source comes before an IPFS one.
- **A new group kind for a cross-type list.** Rejected: the three kinds describe what one switch does to the group, and
  the difference here is only which rows an order counts over; one table of types that count over all their rows says it
  without a fourth kind.

## Reasoning

A fact the browser acts on and the person edits belongs in one place. The registry already holds the order of every other
kind of integration, keeps the choice for private windows, and tells every surface when it changes.

## Consequences

- A build from before this change does not read the order from the registry and falls back to the default order.
- The installed rows of the type are part of the order: a source a site brought sits in the table and can be moved above
  or below the built-ins. Whether such a source's endpoint is reached follows the endpoint bullet of the Decision.
- The text form accepts ids that contain `:` and `#`, so the parser splits at the last `:`; a row id longer than 512
  characters, and a list longer than 8192, are refused.
- Tests that seed `web3.loadOrder` in a profile keep working through the retired-key path; tests that read the order
  read the registry file.

## Reversibility

- **Cost to reverse:** moderate. The registry file holds the order; restoring the setting means writing the registry's
  rows back into the key and teaching each reader to read it again.
- **What would make us revisit:** a source kind that needs more than a place and a mode in the table, or a person-visible
  order too large to hold as one list.
