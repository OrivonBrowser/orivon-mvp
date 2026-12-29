// No session an integration's host runs in is ever attributed to an origin: the broker's control channels refuse a sender that is
// not attributed, so a host, whatever document it holds, cannot speak as its site or as anything else through them.
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { partitionFor } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createSubsystemContext } from '../../registry.js'
import { hostPartition, isHostPartition } from '../../integration-host/host-partition.js'
import { isProfilePartition, profileOfPartition, profilePartition, allProfiles } from '../../route/site-partition.js'

const { served } = vi.hoisted(() => ({ served: new Set<string>() }))
vi.mock('../../../loader/electron/serve.js', () => ({ isOriginServedFromCacheSync: (origin: string) => served.has(origin) }))

const created = vi.hoisted(() => ({ current: undefined as undefined | ((event: unknown, contents: unknown) => void) }))
const { sessionsByPartition, DEFAULT_SESSION } = vi.hoisted(() => ({ sessionsByPartition: new Map<string, { name: string }>(), DEFAULT_SESSION: { name: 'default' } }))
vi.mock('electron', () => ({
  WebContentsView: vi.fn(),
  ipcMain: { on: vi.fn() },
  app: { on: (_event: string, listener: (event: unknown, contents: unknown) => void) => { created.current = listener } },
  session: {
    defaultSession: DEFAULT_SESSION,
    fromPartition: (partition: string) => {
      let made = sessionsByPartition.get(partition)
      if (made === undefined) { made = { name: partition }; sessionsByPartition.set(partition, made) }
      return made
    }
  }
}))

const { sessionAttributionSubsystem } = await import('../session-attribution.js')
const { session } = await import('electron')

const SITE = 'https://offer.example'
/** A sender whose document committed at `url`, as the process's own did-navigate would have recorded it. */
function committed (partition: string, url: string): { session: unknown, on: () => void } {
  let navigated: ((event: unknown, address: string) => void) | undefined
  const sender = { session: session.fromPartition(partition), on: (_event: string, handler: (event: unknown, address: string) => void) => { navigated = handler } }
  created.current?.({}, sender)
  navigated?.({}, url)
  return sender as never
}

const hex = (text: string): string => createHash('sha256').update(text).digest('hex')

function attribution (): (sender: unknown, origin: string) => boolean {
  const ctx = createSubsystemContext({} as never)
  sessionAttributionSubsystem.afterReady?.(ctx)
  if (ctx.senderAttributed === undefined) throw new Error('senderAttributed was not published')
  return ctx.senderAttributed
}

/** Every form of session an integration host may run in: persistent and in memory, installed and on the fly. */
const HOST_SESSIONS: ReadonlyArray<[string, string]> = [
  ['an installed host', hostPartition(SITE, 'resolver') ?? ''],
  ['an installed host of a plain-http origin, in memory', hostPartition('http://offer.example', 'resolver') ?? ''],
  ['an on-the-fly host', `integration-otf-${hex(`${SITE}#resolver`).slice(0, 32)}`]
]

describe('senderAttributed and the sessions of integration hosts', () => {
  it('names the partitions it is checked against', () => {
    expect(HOST_SESSIONS.map(([, partition]) => partition.replace(/[0-9a-f]{32}$/, '<hex>'))).toEqual(['persist:integration-<hex>', 'integration-<hex>', 'integration-otf-<hex>'])
  })

  for (const [what, partition] of HOST_SESSIONS) {
    it(`never attributes ${what} to its site, to its integration or to any origin, with or without a commit record`, () => {
      const attributed = attribution()
      const bare = { session: session.fromPartition(partition), on: () => {} }
      const recorded = committed(partition, `${SITE}/index.html`)
      for (const origin of [SITE, 'http://offer.example', integrationPrincipal(SITE, 'resolver') ?? '', 'https://other.example']) {
        expect(attributed(bare, origin), `${what} as ${origin}`).toBe(false)
        expect(attributed(recorded, origin), `${what} with a commit record as ${origin}`).toBe(false)
      }
    })

    it(`never attributes ${what} to a site served from its own cache either`, () => {
      served.add(SITE)
      try {
        expect(attribution()({ session: session.fromPartition(partition), on: () => {} }, SITE)).toBe(false)
      } finally {
        served.delete(SITE)
      }
    })
  }

  it('still attributes the site\'s own partition, so the refusal above is the host\'s and not a broken check', () => {
    served.add(SITE)
    try {
      expect(attribution()({ session: session.fromPartition(partitionFor(SITE)), on: () => {} }, SITE)).toBe(true)
    } finally {
      served.delete(SITE)
    }
  })

  it('tells a profile\'s partition and a host\'s apart, whichever way the question is asked', () => {
    const attributed = attribution()
    const profiles = allProfiles().flatMap((profile) => [profilePartition(profile, true), profilePartition(profile, false)])
    for (const name of [...profiles, 'persist:third-party-tunnel-profile', 'third-party-tunnel-profile-memory']) {
      expect(isHostPartition(name), name).toBe(false)
      expect(attributed({ session: session.fromPartition(name), on: () => {} }, SITE), name).toBe(false)
    }
    for (const [what, partition] of HOST_SESSIONS) {
      expect(profileOfPartition(partition), what).toBeUndefined()
      expect(isProfilePartition(partition), what).toBe(false)
    }
    expect(isHostPartition(hostPartition(SITE, 'resolver') ?? '')).toBe(true)
  })
})
