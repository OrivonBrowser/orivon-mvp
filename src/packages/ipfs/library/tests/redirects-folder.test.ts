// A rule that names a folder with no index.html answers with the folder's listing, as the folder's own address does.
import { expect, it } from 'vitest'
import { GatewayPool } from '../../../../protocols/gateways/gateways.js'
import { BlockSource } from '../blockstore.js'
import { DEFAULT_LIMITS } from '../limits.js'
import { openPath } from '../unixfs.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'

it.each(['/files/', '/files'])('lists the folder a 200 rule names as %s', async (to) => {
  const dag = await buildDag({ _redirects: `/old/* ${to} 200\n`, 'index.html': 'home', 'files/report.txt': 'text' })
  const source = new BlockSource(fakeGateways(dag.blocks).fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)
  const file = await openPath(source, dag.root, '/old/x', undefined, new AbortController().signal, () => {})
  const parts: Uint8Array[] = []
  for await (const part of file.body) parts.push(part)
  // Answered at `/old/x`, so a link to a file of the folder names the folder.
  expect(Buffer.concat(parts).toString()).toContain('href="/files/report.txt"')
})
