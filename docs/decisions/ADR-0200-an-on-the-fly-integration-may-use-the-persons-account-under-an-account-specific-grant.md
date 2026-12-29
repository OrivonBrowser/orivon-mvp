# ADR-0200: A site's own integration may use the person's Account for that site alone, under a grant that is its own and is severe

- **Status:** proposed
- **Date:** 2026-11-03
- **Type:** security
- **Decided by:** AI recommendation accepted by default; the wording of the risk ("can derive every address") and the severity are the owner's, from the Integrations specification
- **Builds on:** [ADR-0178](ADR-0178-on-the-fly-integrations.md) (an integration a site runs for itself), [ADR-0168](ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md) (the Account is the browser's alone), [ADR-0190](ADR-0190-a-site-connection-is-a-wallet-code-grant-made-silently-only-at-level-4.md) (the question's softening)

## Decision

A Crypto that a site runs on the fly for itself, for a coin the site's own standard defines, may use one Account of the person, for
that site alone, after the person answers a question named "Account (specific)". Nothing else may use it this way: an installed
integration cannot, and neither can an on-the-fly integration of any type but Crypto.

The use is a door in the host's channel, not a code grant. `ACCOUNT_0_1` stays the browser's own and the broker still never lets an
integration use it; the host's channel answers a use of it, and the calls that follow, for a running on-the-fly integration only, and
the answer is read from the chain's root: the site the integration runs for, never the nearest caller. What the integration can ask is two
calls of the Account's module: a public key at any path of the account the person picked, and a signature of a payload.

The grant is kept apart from every code grant, in `integrations/account-specific.json`, by (principal, scoped origin). It records the
account, the hash of the declaration the person was asked about, whether the load was checked, and whether it was given for this time or
remembered. A site that declares the integration differently is asked again. Adding the same integration to the browser never carries
the grant over, since the installed integration answers for every site and the grant was given for one.

The question has one row, rated by the one table at `BROAD_RISK` (8) and shown through the same softening every high row has: amber with
one press when the site's first-priority score provider shows Level 4 and none warns, red with two presses otherwise. The row says what the
integration learns, "it can derive every address of the account you pick, so it can see all your balances and activity", in both cases,
and lists the accounts to pick from. Every signature is still confirmed, each time, on the site's tab.

A signature the browser cannot read is severe. The coin is the site's, so Orivon has no decoder it can trust for it: the sheet says
"Orivon cannot read what this asks you to sign", rates it severe and shows the bytes. The integration cannot ask for what only a coin of
Orivon's own may build: no payload type any official coin uses, no digest at a key path an official coin derives. What is left is a digest
signed under a path that belongs to the site's own coin.

Without an Account to ask about (a private window where none is allowed, or none made) the first use shows a notice in the question's place,
and the call fails as a Not now does, once the person closed it. The next uses of the visit fail at once.

Delete forgets the grants of the site's integrations in a step named after them. Clear data forgets every one. A grant given for this time,
and a decline, end with the site's last page. Site info names the integration under what the site brings, with the account it uses and a
switch that takes the grant back.

## Context

A coin a site defines has no Crypto in the browser, so the site's own Crypto must derive its keys and ask for its signatures from an Account.
The Account's module is the browser's alone because it can derive every address the person has; nothing between a site and the person's
keys was meant to be an integration the site wrote. The Integrations specification lists the grant, "Account (specific)", at the risk of
8 with the fact that makes it risky written on the row.

## Alternatives considered

- **A code grant of `ACCOUNT_0_1` to the principal.** Rejected: it would make the grant indistinguishable from the browser's own use, a
  site's installed integration would inherit it, and Delete would have to tell the two apart by principal. The door keeps the Account
  unreachable by the broker.
- **Let the integration ask for any payload type and decode it with the site's own decoder.** Rejected: the site wrote both the coin and the
  decoder, so a decoder that lies shows the person what the site wants. The sheet says it cannot read the request.
- **Allow it for installed integrations as well.** Rejected: an installed integration answers every site, so one grant would reach all of
  them. The grant is per site because the privacy cost is the account's, and the person is asked for one site at a time.
- **Ask once per signature instead of once per grant.** Rejected: key derivation at any path is the cost, and it is the same question for
  every call. The signature still comes to the person each time.

## Reasoning

The door keeps three things the code grant would blur: whose it is (the site the integration runs for, read at the root of the chain), that
the Account stays the browser's, and that a grant dies with the site's data. The severity of the sheet is the honest answer for a request no
trusted decoder read. The refusal of official payload types and paths is the one thing that stops a site from using its coin as a way to ask
for an Ethereum transaction under the person's key.

## Consequences

- A site can learn every public key of the account the person picked, so it can see the balances and activity of all of its addresses.
  The question says so, and the person can refuse or give it for this time only.
- A coin a site defines is always a severe sheet until Orivon can run the site's decoder where the person cannot be told something else.
- The channel grows a seam the wallet fills; a host with no wallet answers the Account as it did before.
- The hold of a site that loads from a server nothing can check counts this grant with the broad ones.

## Reversibility

- **Cost to reverse:** cheap to remove the door (one seam in the channel, one store); moderate once sites rely on it.
- **What would make us revisit:** a decoder for a site's coin that Orivon can run and trust, which would let the sheet read; or a site
  that obtained a signature the person did not mean through the severe sheet.
