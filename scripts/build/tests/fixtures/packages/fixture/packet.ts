// A package's packet as the build reads it, for the unit tests of the build: one page, one script bundled from its source, an icon and a manifest declaring one node.
import type { PacketContent } from '../../../../../../src/main/shipped-bundle/packet.js'

const ENTRY = 'node.html'

export const packet: PacketContent = {
  pages: {
    [`/${ENTRY}`]: '<!doctype html><meta charset="utf-8"><title>Fixture node</title><script src="/host.js"></script>\n',
    '/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>\n'
  },
  scripts: { '/host.js': 'scripts/build/tests/fixtures/packages/fixture/host.ts' },
  manifest: (paths) => JSON.stringify({
    orivonApiVersion: 0,
    id: 'orivon.fixture',
    name: 'Fixture package',
    version: '1.0.0',
    entry: ENTRY,
    assets: paths.filter((path) => path !== ENTRY),
    capabilities: {},
    package: { summary: 'Reads the fixture node.' },
    integrations: [{ type: 'network-node', id: 'node', name: 'Fixture node', hosting: 'page', entry: ENTRY, codes: ['BTC_NET_0_1'] }]
  }, null, 2)
}
