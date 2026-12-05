// test:changed reads resources/preinstalled-sites/ scripts/build/tests/fixtures/ src/packages/
import { describe, expect, it, vi } from 'vitest'
import { PREINSTALLED_SITES } from '../../../src/main/preinstalled/sites.js'

// The second read of a vendored site's manifest (the first is the snapshot check's, which has passed by then) answers that it cannot be read.
const reads = vi.hoisted(() => ({ calls: 0, failAt: 0 }))
vi.mock('../../../src/main/shipped-bundle/listed-files.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/main/shipped-bundle/listed-files.js')>()
  return {
    ...real,
    listedFiles: async (...args: Parameters<typeof real.listedFiles>) => {
      reads.calls += 1
      return reads.calls === reads.failAt ? { ok: false as const, reason: 'the manifest does not read' } : await real.listedFiles(...args)
    }
  }
})

const { builtPackets } = await import('../bundles/preinstalled-sites-bundle.js')

describe('a vendored site whose manifest cannot be read when its namespaces are taken', () => {
  const [site] = PREINSTALLED_SITES

  it('fails the build, rather than embedding no namespaces, which would leave a name resolver it adds open to DNS', async () => {
    reads.calls = 0
    reads.failAt = 2
    await expect(builtPackets(process.cwd(), { packets: [], sites: [site!] })).rejects.toThrow(`${site!.folder}: the manifest does not read`)
  })

  it('is built as it is when the manifest reads', async () => {
    reads.calls = 0
    reads.failAt = 0
    const [built] = await builtPackets(process.cwd(), { packets: [], sites: [site!] })
    expect(built?.site.folder).toBe(site!.folder)
    expect(Array.isArray(built?.namespaces)).toBe(true)
  })
})
