# `test/apps/swarm-gateway/`: a Swarm node for the suite

[`gateway.mjs`](gateway.mjs) holds the chunks of the sites and feeds a test builds and serves them
the way a Bee node does: `/chunks/<hex>`, and `/feeds/<owner>/<topic>` with the newest index in a
`swarm-feed-index` header when the test asks for it (otherwise a 501, as a node without that route
answers). `addSite` stores a site's files as a Mantaray manifest over a chunk tree and returns its
reference; `addFeed` returns a feed's manifest and a `publish` that stores the next signed update.
It logs every request, so a test can count what the verifier asked for; `tamper` and `setTamperAll`
flip a byte of the chunks they name, so a test can watch the verifier refuse them; `redirect`
answers a chunk with a redirect, as a content filter does; `holdChunks` keeps every chunk answer back until `releaseChunks()`, as a node that is slow to answer does, so a load stays open as long as a test needs and `answeredChunks()` proves nothing was read meanwhile. It listens on loopback on a port the OS
picks unless a test names one, so by default it can never collide with the fixed ports other fixtures and `orivon-ports` hold.

[`encode.mjs`](encode.mjs) is the second implementation of the formats it serves, written from the
formats alone and importing nothing from `src/`: chunk addresses, Bee's left-filled file tree (with
an optional redundancy level and fake parity references), Mantaray 0.2 manifests and signed feed
updates. The unit tests under `src/packages/swarm/library/tests/` use it to check the product's parsers
against it.

A test build of the shell reaches it through the Swarm package's own reader, at the port the package's declaration lists for the node (`SWARM_API_PORT`, never Bee's default 1633): a spec lists the fixture packet of
`test/support/swarm-fixture.ts` in place of the package (its node page answers the reads of `SWARM_0_1` with the package's own verifying reader and starts no node) and starts this fixture
on that port, `startSwarmFixture({ port })`. `.eth` names reach `bzz://` references through the verifier's test seam (`ORIVON_TEST_ETH_FIXTURES`). `hold()` keeps every chunk answer back from then on, for a load that must stay open.
