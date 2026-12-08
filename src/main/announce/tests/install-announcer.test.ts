import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { publishingReading, setPublishingReader } from '../../diagnostics/publishing-hook.js'
import { installPublishGate } from '../../publish-scan/check-before-publish.js'
import { installAnnouncer } from '../install-announcer.js'
import type { ForgetNotices } from '../install-announcer.js'
import type { PublishingHold } from '../publishing-hold.js'

// What the process's announcer does when it is told that a Delete changed what the node keeps, or that cached data was cleared.

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PASSED = { ok: true, via: 'answered', warnings: [] } as const

afterEach(() => { setPublishingReader(() => ({ relaySet: false, reach: { portOpening: false, mapping: 'off' as const, reach: 'unknown' as const, reason: 'none' as const, via: 'none' as const, fellBack: 'none' as const }, announces: {}, withdrawals: {}, keys: {}, names: {}, lists: {}, puts: {}, kept: { names: 0, sites: 0 }, verdicts: {}, sheet: {}, keeping: { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } }, delete: {} })) })

function rig () {
  const listeners = { changed: new Set<() => void>(), cleared: new Set<() => void>() }
  const forgets: ForgetNotices = {
    onChanged: (listener) => { listeners.changed.add(listener); return () => { listeners.changed.delete(listener) } },
    onCleared: (listener) => { listeners.cleared.add(listener); return () => { listeners.cleared.delete(listener) } }
  }
  const unavailable = { ok: false, failure: 'unavailable', reason: 'off' } as const
  const verifier = {
    verifierIpfsPins: vi.fn(async (): Promise<HostReplies['ipfs-pins']> => unavailable),
    verifierIpfsPublish: vi.fn(async (): Promise<HostReplies['ipfs-publish']> => unavailable),
    verifierIpfsFolder: vi.fn(async () => unavailable),
    verifierIpfsGet: vi.fn(async () => unavailable)
  }
  const gate = installPublishGate(verifier as never, async () => { throw new Error('off') })
  const publishing = { refresh: vi.fn(async () => {}), forgotten: vi.fn(), reading: vi.fn(), held: () => false, settingsChanged: vi.fn(), resume: vi.fn(async () => {}) } satisfies PublishingHold as unknown as PublishingHold
  const tell = (kind: 'changed' | 'cleared'): void => { for (const listener of [...listeners[kind]]) listener() }
  return { forgets, verifier, gate, publishing, tell, listeners }
}

describe('what the announcer does when told of a Delete or a clear', () => {
  it('asks what the node keeps again after announces or lasting addresses were removed', () => {
    const { forgets, verifier, publishing, tell } = rig()
    installAnnouncer({ verifier, relaySet: () => true, publishing, forgets, log: () => {} })
    tell('changed')
    expect(publishing.refresh).toHaveBeenCalledTimes(1)
    expect(publishing.forgotten).not.toHaveBeenCalled()
  })

  it('forgets every yes and every answer given to the check when cached data is cleared, and lets the node go', () => {
    const { forgets, verifier, gate, publishing, tell } = rig()
    const announcer = installAnnouncer({ verifier, relaySet: () => true, publishing, forgets, log: () => {} })
    announcer.yes.remember('https://garden.example', CID)
    gate.answers.remember('https://garden.example', CID, 'publish', PASSED)
    expect(announcer.yes.size).toBe(1)
    expect(gate.answers.size).toBe(1)
    tell('cleared')
    expect(announcer.yes.size).toBe(0)
    expect(gate.answers.size).toBe(0)
    expect(publishing.forgotten).toHaveBeenCalledTimes(1)
  })

  it('keeps a yes when only announces were removed: the files are still there', () => {
    const { forgets, verifier, gate, publishing, tell } = rig()
    const announcer = installAnnouncer({ verifier, relaySet: () => true, publishing, forgets, log: () => {} })
    announcer.yes.remember('https://garden.example', CID)
    gate.answers.remember('https://garden.example', CID, 'publish', PASSED)
    tell('changed')
    expect(announcer.yes.size).toBe(1)
    expect(gate.answers.size).toBe(1)
  })

  it('clears the yes and the answers although nothing holds the node', () => {
    const { forgets, verifier, gate, tell } = rig()
    const announcer = installAnnouncer({ verifier, relaySet: () => true, forgets, log: () => {} })
    announcer.yes.remember('https://garden.example', CID)
    gate.answers.remember('https://garden.example', CID, 'publish', PASSED)
    tell('cleared')
    tell('changed')
    expect(announcer.yes.size).toBe(0)
    expect(gate.answers.size).toBe(0)
  })

  it('never fails a Delete because asking the node again did', () => {
    const { forgets, verifier, publishing, tell } = rig()
    vi.mocked(publishing.refresh).mockRejectedValue(new Error('the node is gone'))
    installAnnouncer({ verifier, relaySet: () => true, publishing, forgets, log: () => {} })
    expect(() => { tell('changed') }).not.toThrow()
  })

  it('subscribes to nothing when it was told nothing to listen to, and reports what Delete did as the counts it reads', () => {
    const { listeners, verifier } = rig()
    installAnnouncer({ verifier, relaySet: () => true, deletes: () => ({ dropped: 2 }), log: () => {} })
    expect(listeners.changed.size + listeners.cleared.size).toBe(0)
    expect(publishingReading().delete).toEqual({ dropped: 2 })
  })
})

describe('what the report says of how the node was started to be reached', () => {
  const reachOf = (reach: Record<string, unknown>): Record<string, unknown> => {
    const { verifier } = rig()
    installAnnouncer({ verifier, relaySet: () => false, port: { opens: () => true, yes: async () => {}, reach: { mapping: () => ({ state: 'none' }), tunnel: () => false, settled: () => true, port: () => 51_234, ...reach } }, log: () => {} })
    return publishingReading().reach as unknown as Record<string, unknown>
  }

  it('states the way the node was started and why it fell back from punching, from the port it was given', () => {
    expect(reachOf({ via: () => 'port', fellBack: () => 'no-public-relay' })).toMatchObject({ portOpening: true, mapping: 'none', via: 'port', fellBack: 'no-public-relay' })
  })

  it('states none for a port that says neither, as one that cannot punch does not', () => {
    expect(reachOf({})).toMatchObject({ via: 'none', fellBack: 'none' })
  })
})
