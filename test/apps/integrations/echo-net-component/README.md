# `echo-net-component`: a network node that is a WebAssembly component

A fixture site for the end-to-end suite. `site.mjs` builds two sites from `files/`. The `node` site (served as the fixture `.eth`
name `echo-net-component.eth`) defines `ECHO_NET_0_1@echo-net-component.eth` and offers two network nodes that provide it from one
component, so the component's connections, its refusals (a local-network address, a listener, a datagram socket) and the files each
declaration keeps can be read from outside. The `logic` site (`echo-logic-net.eth`) declares the same component as a logic
integration, which an install refuses because the component asks for sockets.

[`BUILD.md`](BUILD.md) says how the binaries in `files/node/` were made and what their hashes are.
