# ADR-0223: A name resolver may answer with addresses, and the person may place it above the built-in engine for any top-level domain

- **Status:** accepted; built with [ADR-0225](ADR-0225-every-host-is-decided-by-the-orivon-name-resolver-while-the-browser-runs.md)
- **Date:** 2026-11-12
- **Type:** architecture / security
- **Decided by:** owner (the built-in engine shown as a name-resolution row, "Built in engine", that an integration can be placed above
  to replace how ordinary names are resolved, including for a top-level domain no resolver claims; a two-letter label that is
  not a country's may be claimed); AI recommendation for the shape below
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (a name resolver is a row of the profile's registry)

## Decision

- **Address records.** A new version of the names standard, `NAMES_0_3`, lets a resolver answer a name with addresses
  (`ipv4`, `ipv6`) besides content records. The browser takes an address only from a row that provides `NAMES_0_3`. It
  connects to that address with the name kept, so the site's own certificate is checked as for any site, and only after the
  public-address checks a DNS answer passes: no loopback, private or link-local address from a public name.
- **Any top-level domain, and every other name.** A name-resolution row may claim:
  - a top-level domain ICANN delegates (`.com`);
  - `*`, which stands for every top-level domain no other group claims (the group shown as "Every other name").

  Such a row is installed below the built-in engine's row of its group, where it is never asked. The person may move it
  above, after a confirmation that says, in plain words, that the integration will answer those names in place of the
  built-in engine, which looks them up on the internet's DNS or lets the person's proxy or tunnel do it.
- **The built-in engine is a row.** Every group of name resolvers holds a row for the built-in engine, "Orivon", tagged
  "Built in engine". It cannot be removed. Rows are asked in the person's order:
  - a row that is off is skipped;
  - a row of a stopped or revoked integration ends the chain with its own page;
  - a row that fails, rather than finding nothing, ends the chain with an error page and never falls through to the engine;
  - a name nobody above the engine answers takes the engine's path.

  Switched off in a group, the engine row keeps that group's names off every lookup it would have made: "Nothing here". In "Every other name" it can be
  switched off only while an integration row above it is on.
- **Placement at install.** A top-level domain ICANN does not delegate is installed above the engine row, so it works at once.
  A delegated one and `*` are installed below it. A label that ICANN delegates later moves below the engine row from the
  release whose list of delegated domains names it.
- **Two-letter labels.** A two-letter label may be claimed when ISO 3166-1 neither assigns nor reserves it and ICANN does not
  delegate it. ISO's assigned, exceptionally, transitionally and indeterminately reserved and user-assigned codes stay
  reserved, beside the special-use names and the shared address suffix.
- **Trust.** A page reached through an integration's answer, content or address, is capped at Level 2 until a Web3 Score
  provider judges that integration, as every integration's answer is.

## Context

Until now a name resolver could claim only a top-level domain the internet does not use, and could answer only content
records. Ordinary names went to Chromium, outside the integration system. The owner asked for the engine to be shown as the
row every other name falls back to, named Orivon and tagged "Built in engine", with its words saying who looks a name up by the site's route (Chromium's
resolver for a site that goes direct, the person's proxy or tunnel for one that goes through it), and for an integration placed above it to replace how those names are resolved, for a
delegated top-level domain as for every name no one else claims.

## Alternatives considered

- **Keep delegated top-level domains unclaimable.** Safe, but the built-in engine's place in the order would then never matter, and the
  owner asked for the replacement to be possible.
- **Accept address records from any resolver, on the existing standard.** A resolver installed for content would gain the
  power to send a name to any server without having declared it. A new version makes the power visible at install and in its
  permission words.
- **Let a delegated-domain resolver be installed above the engine.** It would take every name under that domain from DNS the
  moment it is installed. Below the engine it is inert until the person moves it, which is the decision the person sees.
- **Fall through to the engine on an integration's failure as well as on an empty answer.** A resolver that is down would
  quietly hand its names to DNS. A failure is shown instead.

## Reasoning

The person's order already decides which resolver answers a name; making the engine a row of that order lets the same control
decide whether DNS answers it at all. Address answers keep the site's own certificate in charge, so a resolver can send a name
to a server but cannot vouch for it. The public-address checks keep a public name from reaching this computer or its local
network through a resolver's answer.

## Consequences

- `src/contracts/integrations.ts` documents `*` and delegated domains for `namespaces`, and the names standard gains
  `NAMES_0_3`: a change apps see. The release owes the `### Changed for apps` line and the catalogue rows.
- The Integrations page shows the engine row in every name-resolution group and a group for every other name, and a move above
  the engine asks to be confirmed.
- A resolver above the engine for a delegated domain carries those names through Orivon's front: address answers and names
  falling through are dialled by main, not by Chromium.
- The list of ISO 3166-1 codes ships in the browser and changes when ISO assigns a code.
- A resolver above the engine for `*`, or for the top-level domain of a gateway, an Ethereum node or a DNS-over-HTTPS server Orivon reads, decides that
  server's name for the verifier host too: the host's requests take the front's road, and a resolver's address for the name is the one the
  front dials. A resolver that answers nothing for it leaves it to the built-in engine, and with Orivon off in the group the chain stops there and
  `.eth` and IPFS names stop opening.

## Reversibility

- **Cost to reverse:** moderate. Address records are a standard version that can be withdrawn; rows claiming delegated domains
  or `*` would be refused at the next start.
- **What would make us revisit:** a resolver above the engine misleading people in a way the certificate check and the trust
  cap do not catch, or ISO assigning a code that an installed resolver uses.
