import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

// storage-session.ts imports `app` and `session` from 'electron' at module scope; the tests drive it through the
// source it takes, so the mock only has to let the import succeed.
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => '/nowhere') }, session: {} }))

const { storageSessionFor } = await import('../storage-session.js')
const { partitionFor } = await import('../../../broker/grants/origin-hash.js')

const ORIGIN = 'https://abc.ipfs.orivon'
const DEFAULT = { id: 'default' } as unknown as Session

function source (options: { pinned?: readonly string[], profile?: string }): {
  fromPartition: ReturnType<typeof vi.fn>
  value: Parameters<typeof storageSessionFor>[1]
} {
  const fromPartition = vi.fn((partition: string) => ({ partition }) as unknown as Session)
  return {
    fromPartition,
    value: {
      pinnedOrigins: async () => options.pinned ?? [],
      fromPartition,
      defaultSession: () => DEFAULT,
      websitePartition: () => options.profile
    }
  }
}

describe('storageSessionFor', () => {
  it('uses the app partition of an origin whose pin is on disk', async () => {
    const { fromPartition, value } = source({ pinned: [ORIGIN] })
    const found = await storageSessionFor(ORIGIN, value)
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith(partitionFor(ORIGIN))
    expect(found).toEqual({ partition: partitionFor(ORIGIN) })
  })

  it('uses the tunnel profile of a website that has one', async () => {
    const { fromPartition, value } = source({ profile: 'persist:site-profile' })
    expect(await storageSessionFor('https://example.com', value)).toEqual({ partition: 'persist:site-profile' })
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith('persist:site-profile')
  })

  it('falls back to the shared default session, and mints no partition for it', async () => {
    const { fromPartition, value } = source({ pinned: ['https://other.ipfs.orivon'] })
    expect(await storageSessionFor('https://example.com', value)).toBe(DEFAULT)
    expect(fromPartition).not.toHaveBeenCalled()
  })

  it('prefers the pin over a profile', async () => {
    const { fromPartition, value } = source({ pinned: [ORIGIN], profile: 'persist:site-profile' })
    await storageSessionFor(ORIGIN, value)
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith(partitionFor(ORIGIN))
  })
})
