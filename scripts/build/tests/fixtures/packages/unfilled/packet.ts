// A package's packet whose manifest lists a file the build reads as it is, for the unit tests of the build: the file is at the path it names, or is not.
import type { PacketContent } from '../../../../../../src/main/shipped-bundle/packet.js'

export const packet: PacketContent = {
  pages: { '/index.html': '<!doctype html><meta charset="utf-8"><title>Fixture</title>\n' },
  scripts: {},
  files: { '/data.bin': 'scripts/build/tests/fixtures/packages/unfilled/absent.bin' },
  manifest: (paths) => JSON.stringify({
    orivonApiVersion: 0,
    id: 'orivon.unfilled',
    name: 'Fixture package',
    version: '1.0.0',
    entry: 'index.html',
    assets: paths.filter((path) => path !== 'index.html'),
    capabilities: {},
    integrations: [{ type: 'extension', id: 'blocker', name: 'Blocker', crx: 'data.bin', hash: '0000000000000000000000000000000000000000000000000000000000000000' }]
  }, null, 2)
}
