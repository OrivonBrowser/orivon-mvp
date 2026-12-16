// The EthFS Web3site carries a bundle of this library (test/apps/integrations/ethfs-site/files/library/), made from the sources
// its second line lists and records a hash of: each file's path, a NUL, its text with line ends as \n, a NUL. The bundle is
// only a copy, so these tests are what notices a library that moved on without it, and a refusal the site tells the browser
// differently from the built-in EthFS.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// test:changed reads src/packages/ethfs/integration/library/ src/protocols/gateways/bounded.ts src/protocols/resolution/pointer-text.ts src/packages/ethfs/integration/node-row.ts

const root = new URL('../../../../../../', import.meta.url)
const textOf = (path: string): string => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')

const SITE = 'test/apps/integrations/ethfs-site/files/'

describe('the library bundled in the EthFS Web3site', () => {
  const recorded = /^\/\/ Source hash ([0-9a-f]{16}) of (.+)$/.exec(textOf(`${SITE}library/ethfs-library.js`).split('\n')[1] ?? '')

  it('records the sources it was made from', () => {
    expect(recorded, 'the second line of the bundle').not.toBeNull()
    expect((recorded?.[2] ?? '').split(' ')).toContain('packages/ethfs/integration/library/read.ts')
  })

  it('was made from the sources as they are now', () => {
    const files = (recorded?.[2] ?? '').split(' ').map((file) => `src/${file}`)
    const hash = createHash('sha256')
    for (const file of files) hash.update(`${file}\0${textOf(file)}\0`)
    expect(
      hash.digest('hex').slice(0, 16),
      'src/packages/ethfs/integration/library/ changed after the site\'s bundle was made: make it again with apps/ethfs/build/bundle-library.mjs of the ports repository and copy the site over the fixture'
    ).toBe(recorded?.[1])
  })
})

/** The `reason: 'code'` pairs of a `REFUSED_AS` table. */
function tableOf (source: string): Record<string, string> {
  const start = source.indexOf('const REFUSED_AS')
  const end = source.indexOf('\n}', start)
  expect(start, 'REFUSED_AS').toBeGreaterThan(-1)
  return Object.fromEntries([...source.slice(start, end).matchAll(/^\s+'?([a-z-]+)'?: '([a-z]+)',?$/gm)].map((match) => [match[1] ?? '', match[2] ?? '']))
}

describe('what the site\'s own EthFS tells the browser', () => {
  const site = tableOf(textOf(`${SITE}node/service.js`))

  it('tells every reason a read can be refused for, as the built-in EthFS does', () => {
    const reasons = [...textOf('src/packages/ethfs/integration/library/refused.ts').matchAll(/^\s+\| '([a-z-]+)'$/gm)].map((match) => match[1])
    expect(reasons.length).toBeGreaterThan(10)
    expect(Object.keys(site).sort()).toEqual([...reasons].sort())
    expect(site).toEqual(tableOf(textOf('src/packages/ethfs/integration/node-row.ts')))
  })
})
