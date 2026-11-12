import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

// storage-session.ts imports `app` and `session` from 'electron' at module scope; the tests drive it through the
// source it takes, so the mock only has to let the import succeed.
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => '/nowhere') }, session: {} }))

const { storageSessionFor } = await import('../storage-session.js')
const { partitionFor } = await import('../../../broker/grants/origin-hash.js')

const ORIGIN = 'https://abc.ipfs.orivon'
const DEFAULT = { id: 'default' } as unknown as Session

function source (options: { pinned?: readonly string[], profile?: string, live?: string, website?: boolean }): {
  fromPartition: ReturnType<typeof vi.fn>
  ensure: ReturnType<typeof vi.fn>
  value: Parameters<typeof storageSessionFor>[1]
} {
  const fromPartition = vi.fn((partition: string) => ({ partition }) as unknown as Session)
  const ensure = vi.fn()
  return {
    fromPartition,
    ensure,
    value: {
      pinnedOrigins: async () => options.pinned ?? [],
      hasOwnPartition: () => options.website !== true,
      fromPartition,
      defaultSession: () => DEFAULT,
      livePartition: () => options.live ?? options.profile,
      ensure,
      runsAsWebsite: () => options.website === true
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

  it('uses the tunnel profile of a website that has one, prepared before it is used', async () => {
    const { fromPartition, ensure, value } = source({ profile: 'persist:site-profile' })
    expect(await storageSessionFor('https://example.com', value)).toEqual({ partition: 'persist:site-profile' })
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith('persist:site-profile')
    expect(ensure).toHaveBeenCalledExactlyOnceWith('persist:site-profile')
    expect(ensure.mock.invocationCallOrder[0]).toBeLessThan(fromPartition.mock.invocationCallOrder[0]!)
  })

  it('an origin served from the verifier with no pin on disk uses its app partition', async () => {
    const { fromPartition, value } = source({ pinned: [], live: partitionFor(ORIGIN) })
    expect(await storageSessionFor(ORIGIN, value)).toEqual({ partition: partitionFor(ORIGIN) })
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith(partitionFor(ORIGIN))
  })

  it('falls back to the shared default session, and mints no partition for it', async () => {
    const { fromPartition, ensure, value } = source({ pinned: ['https://other.ipfs.orivon'] })
    expect(await storageSessionFor('https://example.com', value)).toBe(DEFAULT)
    expect(fromPartition).not.toHaveBeenCalled()
    expect(ensure).not.toHaveBeenCalled()
  })

  it('uses the session websites run in for a pinned app that runs there, and the profile of the tunnel it has an entry for', async () => {
    const shared = source({ pinned: [ORIGIN], website: true })
    expect(await storageSessionFor(ORIGIN, shared.value)).toBe(DEFAULT)
    expect(shared.fromPartition).not.toHaveBeenCalled()
    const profiled = source({ pinned: [ORIGIN], website: true, live: 'persist:site-profile' })
    expect(await storageSessionFor(ORIGIN, profiled.value)).toEqual({ partition: 'persist:site-profile' })
    expect(profiled.fromPartition).toHaveBeenCalledExactlyOnceWith('persist:site-profile')
  })

  it('prefers the pin over a profile', async () => {
    const { fromPartition, value } = source({ pinned: [ORIGIN], profile: 'persist:site-profile' })
    await storageSessionFor(ORIGIN, value)
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith(partitionFor(ORIGIN))
  })

  it('an app that runs where websites run is in the shared session though its pin is on disk', async () => {
    const { fromPartition, value } = source({ pinned: [ORIGIN], website: true })
    expect(await storageSessionFor(ORIGIN, value)).toBe(DEFAULT)
    expect(fromPartition).not.toHaveBeenCalled()
  })

  it('an app that runs where websites run is in its tunnel profile when its entry names one', async () => {
    const { fromPartition, ensure, value } = source({ pinned: [ORIGIN], profile: 'persist:site-profile', website: true })
    expect(await storageSessionFor(ORIGIN, value)).toEqual({ partition: 'persist:site-profile' })
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith('persist:site-profile')
    expect(ensure).toHaveBeenCalledExactlyOnceWith('persist:site-profile')
  })
})
