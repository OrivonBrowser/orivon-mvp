import { afterEach, describe, expect, it, vi } from 'vitest'
import { publishingReading, setPublishingReader } from '../../diagnostics/publishing-hook.js'
import { installPublishGate } from '../../publish-scan/check-before-publish.js'
import { installPublishing } from '../install-publishing.js'
import type { ForgetNotices } from '../install-publishing.js'

// What the process's publishing does when it is told that cached data was cleared, and what the report states of it.

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PASSED = { ok: true, via: 'answered', warnings: [] } as const

afterEach(() => { setPublishingReader(() => ({ relaySet: false, reach: { portOpening: false, mapping: 'off' as const, via: 'none' as const, fellBack: 'none' as const } })) })

function rig () {
  const cleared = new Set<() => void>()
  const forgets: ForgetNotices = { onCleared: (listener) => { cleared.add(listener); return () => { cleared.delete(listener) } } }
  const unavailable = { ok: false, failure: 'unavailable', reason: 'off' } as const
  const verifier = {
    verifierIpfsPins: vi.fn(async () => unavailable),
    verifierIpfsFolder: vi.fn(async () => unavailable),
    verifierIpfsGet: vi.fn(async () => unavailable)
  }
  const gate = installPublishGate(verifier as never, async () => { throw new Error('off') })
  const tell = (): void => { for (const listener of [...cleared]) listener() }
  return { forgets, gate, tell, cleared }
}

describe('what publishing does when told that cached data was cleared', () => {
  it('forgets every yes and every answer given to the check', () => {
    const { forgets, gate, tell } = rig()
    const { yes } = installPublishing({ relaySet: () => true, forgets })
    yes.remember('https://garden.example', CID)
    gate.answers.remember('https://garden.example', CID, 'publish', PASSED)
    expect(yes.size).toBe(1)
    expect(gate.answers.size).toBe(1)
    tell()
    expect(yes.size).toBe(0)
    expect(gate.answers.size).toBe(0)
  })

  it('subscribes to nothing when it was told nothing to listen to', () => {
    const { cleared } = rig()
    installPublishing({ relaySet: () => true })
    expect(cleared.size).toBe(0)
  })
})

describe('what the report says of how the node was started to be reached', () => {
  const reachOf = (reach: Record<string, unknown>): Record<string, unknown> => {
    installPublishing({ relaySet: () => false, port: { opens: () => true, reach: { mapping: () => ({ state: 'none' }), ...reach } } })
    return publishingReading().reach as unknown as Record<string, unknown>
  }

  it('states the way the node was started and why it fell back from punching, from the port it was given', () => {
    expect(reachOf({ via: () => 'port', fellBack: () => 'no-public-relay' })).toMatchObject({ portOpening: true, mapping: 'none', via: 'port', fellBack: 'no-public-relay' })
  })

  it('states none for a port that says neither, as one that cannot punch does not', () => {
    expect(reachOf({})).toMatchObject({ via: 'none', fellBack: 'none' })
  })
})
