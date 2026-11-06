import { describe, expect, it } from 'vitest'
import { GNOSIS_IDLE_MS } from '../../../protocols/verifier-host/protocol.js'
import type { LightClientState } from '../../../protocols/verifier-host/protocol.js'
import { gnosisClientLog, gnosisClientView } from '../gnosis-view.js'
import { lightClientView } from '../status-view.js'
import type { VerifierFacts } from '../status-view.js'

const NOW = 1_000_000_000_000
const SYNCED = (over: Partial<Extract<LightClientState, { state: 'synced' }>> = {}): LightClientState => ({ state: 'synced', block: 38_000_123, at: NOW - 4_000, ...over })

describe('Gnosis Chain\'s light client in words', () => {
  it('is off most of the time, and says when it starts and when it stops again', () => {
    const view = gnosisClientView({ state: 'off' }, NOW)
    expect(view.state).toBe('off')
    expect(view.summary).toContain('starts when a page or the Swarm node reads Gnosis Chain')
    expect(view.summary).toContain(`${String(GNOSIS_IDLE_MS / 60_000)} minutes`)
  })

  it('says it is starting, and since when it has been catching up', () => {
    expect(gnosisClientView({ state: 'starting' }, NOW)).toEqual({ state: 'starting', summary: 'Starting.' })
    expect(gnosisClientView({ state: 'syncing', since: NOW - 3 * 60_000 }, NOW)).toEqual({ state: 'syncing', summary: 'Catching up with Gnosis Chain, since 3 minutes ago.' })
  })

  it('names the block it follows and how old it is', () => {
    const view = gnosisClientView(SYNCED(), NOW)
    expect(view.state).toBe('synced')
    expect(view.summary).toContain('block 38,000,123, produced just now')
  })

  it('calls a head that stopped advancing behind, as the Ethereum client does', () => {
    const view = gnosisClientView(SYNCED({ at: NOW - 20 * 60_000 }), NOW)
    expect(view.state).toBe('syncing')
    expect(view.summary).toBe('Behind Gnosis Chain: the newest block it has verified, 38,000,123, was produced 20 minutes ago.')
  })

  it('allows for a computer whose clock is behind the chain\'s', () => {
    expect(gnosisClientView(SYNCED({ at: NOW + 10 * 60_000, clockLeadMs: 10 * 60_000 }), NOW).state).toBe('synced')
  })

  it('says why it failed, and when it tries again', () => {
    expect(gnosisClientView({ state: 'failed', reason: 'no recent Gnosis Chain checkpoint could be fetched', retryAt: NOW + 12_300 }, NOW).summary).toBe('Failed: no recent Gnosis Chain checkpoint could be fetched. Trying again in 13 s.')
    expect(gnosisClientView({ state: 'failed', reason: 'x', retryAt: NOW - 1 }, NOW).summary).toBe('Failed: x. Trying again now.')
    expect(gnosisClientView({ state: 'failed', reason: 'x', retryAt: undefined }, NOW).summary).toBe('Failed: x.')
  })

  it('is part of the light client\'s view when the host has told main about it, and absent when it has not', () => {
    const base: VerifierFacts = {
      lightClient: { state: 'synced', block: 1, at: NOW }, hostAsleep: false, hostDown: undefined, switchedOff: false, checkpoint: undefined,
      endpoints: { executionRpcs: [], consensusRpc: 'https://beacon.example', ipfsGateways: [], ipnsNameServices: [], dnsOverHttps: [] }
    } as unknown as VerifierFacts
    expect(lightClientView(base, NOW)).not.toHaveProperty('gnosis')
    const status: LightClientState = { state: 'starting' }
    expect(lightClientView({ ...base, gnosis: { status, view: gnosisClientView(status, NOW) } }, NOW).gnosis).toEqual({ state: 'starting', summary: 'Starting.' })
  })
})

describe('Gnosis Chain\'s light client in the log', () => {
  it('says once that it synced, with the block, and not again at each refresh', () => {
    const log = gnosisClientLog()
    expect(log({ state: 'starting' })).toBeUndefined()
    expect(log(SYNCED())).toEqual({ level: 'log', text: 'Gnosis light client synced at block 38000123' })
    expect(log(SYNCED({ block: 38_000_124 }))).toBeUndefined()
  })

  it('says a failure once until its reason changes', () => {
    const log = gnosisClientLog()
    const failed = (reason: string): LightClientState => ({ state: 'failed', reason, retryAt: undefined })
    expect(log(failed('a'))).toEqual({ level: 'error', text: 'Gnosis light client failed: a' })
    expect(log(failed('a'))).toBeUndefined()
    expect(log(failed('b'))?.text).toBe('Gnosis light client failed: b')
  })

  it('says a sync again after a failure, and the stop when the idle time ended it', () => {
    const log = gnosisClientLog()
    log(SYNCED())
    log({ state: 'failed', reason: 'a', retryAt: undefined })
    expect(log(SYNCED())?.text).toBe('Gnosis light client synced at block 38000123')
    expect(log({ state: 'off' })).toEqual({ level: 'log', text: `Gnosis light client stopped: no read of Gnosis Chain for ${String(GNOSIS_IDLE_MS / 60_000)} minutes` })
    expect(log({ state: 'off' })).toBeUndefined()
  })

  it('says nothing of an off that no start came before', () => {
    expect(gnosisClientLog()({ state: 'off' })).toBeUndefined()
  })
})
