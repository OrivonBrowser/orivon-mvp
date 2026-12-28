# ADR-0258: A route instance seals and opens secrets under a key of its route's own

- **Status:** proposed
- **Date:** 2026-12-05
- **Type:** security
- **Decided by:** AI recommendation for the core-extraction batch; the owner has not ruled on it
- **Amends:** the `secrets` member of `OrivonIntegrationHost` (`src/contracts/integration-host.ts`), which said that one principal's host and panel open each other's ciphertext, and [ADR-0033](ADR-0033-an-app-may-hold-an-origin-bound-secret-in-the-os-keyring.md) for an integration's principal

## Decision

- **A route instance keys its secrets by its route.** An integration's instance on a tunnel's route (a copy of the integration that
  serves a site on its own tunnel) seals and opens `orivonIntegration.secrets` under a key derived from the principal and the route,
  `<principal>#route:<route>`. The integration's own host and its Account panel keep the key derived from the principal alone.
- **Nothing crosses.** A ciphertext sealed by the own host opens in no instance, one sealed by an instance opens in no other route's
  instance and not in the own host, and each is refused `'invalid'` as bytes the key did not produce. The grant, the size limit, the
  private-window rules and the control budget are the principal's, as before.
- **The route comes from main.** `spec.route` of the host's own spawn reaches the secrets door, and the door passes it to the broker's
  `secrets.encrypt` and `secrets.decrypt`. The page script names no route and cannot pick one.

## Context

The secrets door derived its key from the principal, which every route of an integration shares. A key held on one route therefore
opened what another route had sealed, and the integration's own server could link two routes by a ciphertext that opened on both.
An instance's page storage is already its own per route, so a sealed value kept in it was the one thing that crossed.

## Alternatives considered

- **Leave the key per principal.** Rejected: it links routes through the integration's own server, which is what a route's separate
  storage exists to prevent.
- **A grant per route.** Rejected: the grant says whether the integration may seal at all, and the person gave it once for the
  integration; the key is what separates the routes.
- **Let the instance name its route.** Rejected: a document that names its own route could seal under another's.

## Reasoning

A route's storage, cookies and sign-ins are separate so that no site on one tunnel is linked to a site on another. A secret the
integration keeps in that storage and opens with a key shared across routes undoes the separation for exactly the values the
integration cares most about. The key is derived in the broker, so main's word about the route is the only input.

## Consequences

- A value an integration sealed in its own host cannot be opened by its instance on a route: an integration that wants a secret on a
  route seals it there.
- The contracts comment on `secrets` says so; the type is unchanged, so `check:contracts-surface` is unaffected.
- A `### Changed for apps` line at release: an instance on a tunnel's route (a site on its own tunnel) seals and opens
  `secrets` under a key of its route's own; what the integration's own host sealed is `'invalid'` there, and the other way round.
- Security-model row at release: the key's scope is principal for the own host and panel, principal and route for an instance.

## Reversibility

- **Cost to reverse:** moderate. Reversing returns the shared key, and a value an instance sealed under the route's key opens in
  no host afterwards.
- **What would make us revisit:** an integration that must hand one secret to every route it serves, which would need a way for the
  integration to name that value as shared, still sealed under the principal's key.
