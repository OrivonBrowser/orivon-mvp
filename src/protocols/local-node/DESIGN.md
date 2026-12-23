# Design notes: the local node host

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**Test seams.** `LoaderSeams` lets a test run a fixture component in a process with no JSPI by
default, as `@orivon/shim/wasi-p2/tests/support/` does; a kind is a plain object, so a test supplies its
own (`tests/service.test.ts` runs a second kind that is nothing like the Swarm node).

**A node's secret is never said.** A package page that runs a node on its own (Swarm, IPFS) starts it with the node's password in its arguments, so the node's log lines and the reasons the page reports for a failed start are taken through `secret-scrub.ts` (`scrubbedOf`) before anything says them: a report's condition carries the last log lines, and a password there would reach whoever reads the report.

**One address is tried for 2.5 s, not Node's 250 ms** (`../slow-connects.ts`, which main, the verifier host and the
local node's host call). Node gives up on an address after that long when a name has another, so on a line 600 ms away
every IPv4 address is given up in turn and every IPv6 one is unreachable, and no connection succeeds. A node run by a
page dials through the broker, whose staggered dial leaves each attempt running under one deadline, so it needs no such
setting.
