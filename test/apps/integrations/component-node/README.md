# `component-node`: a network node that is a WebAssembly component, with tests an install runs

A fixture site for the end-to-end suite and the install's unit tests. `site.mjs` builds two sites. The `good` site (served as the
fixture `.eth` name `component-node.eth`) defines `CALC_NET_0_1@component-node.eth`, a standard of kind `network-node` whose
three test vectors state what the component answers, and offers a network node that provides it. The `bad` site
(`component-bad-node.eth`) offers the same component with a standard whose vectors state other answers, so an install turns it away.

The component is [`component-logic`](../component-logic/README.md)'s: its binaries and their hashes are listed in that fixture's
[`BUILD.md`](../component-logic/BUILD.md), and this fixture adds none. The standard is written by `site.mjs` and hashed from its bytes.
