# `src/broker/capabilities/`: why the code has its shape

Read it only when changing one of these decisions; [`README.md`](README.md) is the map.

## `web.ts`: why a timed-out `evaluate` makes `closed` reject

[`ADR-0019`](../../../docs/decisions/ADR-0019-an-app-may-run-code-at-an-origin-the-user-named.md)
names two `closed` outcomes: reject `'revoked'`, resolve on an idle close. A timed-out
`evaluate` is the broker killing a script that overran its budget, so `closed` rejects
`'timeout'`, the code `evaluate` itself rejects with. Resolving would file the one signal that a
script needs to be faster under routine recycling. A caller's shorter `timeoutMs` closes the
context the same way.
