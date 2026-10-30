# `component-node`: a network node that is a WebAssembly component, with tests an install runs

A fixture site for the end-to-end suite and the install's unit tests. `site.mjs` builds the site of the fixture `.eth` name
`component-logic.eth`: it defines `CALC_0_1@component-logic.eth`, a standard of kind `network-node` whose three test vectors state
what the component answers, and offers a network node that provides it. With `wrong` the same site states other answers for the
same component, so an install turns it away. The component answers one code, so both are the site of that code.

The component is [`component-logic`](../component-logic/README.md)'s: its binaries and their hashes are listed in that fixture's
[`BUILD.md`](../component-logic/BUILD.md), and this fixture adds none. The standard is written by `site.mjs` and hashed from its bytes.
