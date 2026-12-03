# Design notes: the local node host

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**Test seams.** `LoaderSeams` lets a test run a fixture component in a process with no JSPI by
default, as `@orivon/shim/wasi-p2/tests/support/` does; a kind is a plain object, so a test supplies its
own (`tests/service.test.ts` runs a second kind that is nothing like the Swarm node).
