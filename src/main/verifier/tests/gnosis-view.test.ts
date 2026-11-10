import { describe, expect, it } from 'vitest'
import { GNOSIS_IDLE_MS } from '../../../protocols/verifier-host/protocol.js'
import type { LightClientState } from '../../../protocols/verifier-host/protocol.js'
import { gnosisClientLog, gnosisClientView } from '../gnosis-view.js'
import type { EthServers } from '../eth-servers.js'
import { lightClientView } from '../status-view.js'
import type { VerifierFacts } from '../status-view.js'

const NOW = 1_000_000_000_000
const ORIVONS: EthServers['own'] = { execution: false, consensus: false }
const SYNCED = (over: Partial<Extract<LightClientState, { state: 'synced' }>> = {}): LightClientState => ({ state: 'synced', block: 38_000_123, at: NOW - 4_000, ...over })

describe('Gnosis Chain\'s light client in words', () => {
  it('is off most of the time, and says when it starts and when it stops again', () => {
    const view = gnosisClientView({ state: 'off' }, NOW, ORIVONS)
    expect(view.state).toBe('off')
    expect(view.summary).toContain('starts when a page or the Swarm node reads Gnosis Chain')
    expect(view.summary).toContain(`${String(GNOSIS_IDLE_MS / 60_000)} minutes`)
  })

  it('says it is starting, and since when it has been catching up', () => {
    expect(gnosisClientView({ state: 'starting' }, NOW, ORIVONS)).toEqual({ state: 'starting', summary: 'Starting.' })
    expect(gnosisClientView({ state: 'syncing', since: NOW - 3 * 60_000 }, NOW, ORIVONS)).toEqual({ state: 'syncing', summary: "Catching up with Gnosis Chain through Orivon's servers, since 3 minutes ago." })
  })

  it('names the block it follows and how old it is', () => {
    const view = gnosisClientView(SYNCED(), NOW, ORIVONS)
    expect(view.state).toBe('synced')
    expect(view.summary).toContain("through Orivon's servers: block 38,000,123, produced just now")
  })

  it('calls a head that stopped advancing behind, as the Ethereum client does', () => {
    const view = gnosisClientView(SYNCED({ at: NOW - 20 * 60_000 }), NOW, ORIVONS)
    expect(view.state).toBe('syncing')
    expect(view.summary).toBe("Behind Gnosis Chain through Orivon's servers: the newest block it has verified, 38,000,123, was produced 20 minutes ago.")
  })

  it('allows for a computer whose clock is behind the chain\'s', () => {
    expect(gnosisClientView(SYNCED({ at: NOW + 10 * 60_000, clockLeadMs: 10 * 60_000 }), NOW, ORIVONS).state).toBe('synced')
  })

  it('says why it failed, and when it tries again', () => {
    expect(gnosisClientView({ state: 'failed', reason: 'no recent Gnosis Chain checkpoint could be fetched', retryAt: NOW + 12_300 }, NOW, ORIVONS).summary).toBe('Failed: no recent Gnosis Chain checkpoint could be fetched. Trying again in 13 s.')
    expect(gnosisClientView({ state: 'failed', reason: 'x', retryAt: NOW - 1 }, NOW, ORIVONS).summary).toBe('Failed: x. Trying again now.')
    expect(gnosisClientView({ state: 'failed', reason: 'x', retryAt: undefined }, NOW, ORIVONS).summary).toBe('Failed: x.')
  })

  describe('says which servers it asks', () => {
    const BOTH: EthServers['own'] = { execution: true, consensus: true }
    const FAILED = (over: Partial<Extract<LightClientState, { state: 'failed' }>> = {}): LightClientState => ({ state: 'failed', reason: 'http://127.0.0.1:8545/•••• timed out', retryAt: NOW + 12_300, ...over })

    it('Orivon\'s while the person named none, and theirs when they named both', () => {
      expect(gnosisClientView(SYNCED(), NOW, ORIVONS).summary).toContain("Following Gnosis Chain through Orivon's servers: block")
      expect(gnosisClientView(SYNCED(), NOW, BOTH).summary).toContain('Following Gnosis Chain through your own servers: block')
      expect(gnosisClientView({ state: 'syncing', since: NOW - 3 * 60_000 }, NOW, BOTH).summary).toBe('Catching up with Gnosis Chain through your own servers, since 3 minutes ago.')
      expect(gnosisClientView(SYNCED({ at: NOW - 20 * 60_000 }), NOW, BOTH).summary).toMatch(/^Behind Gnosis Chain through your own servers: /)
    })

    it('names the field that is theirs when only one is', () => {
      expect(gnosisClientView(SYNCED(), NOW, { execution: true, consensus: false }).summary).toContain('through your own Gnosis servers: block')
      expect(gnosisClientView(SYNCED(), NOW, { execution: false, consensus: true }).summary).toContain('through your own Gnosis beacon server: block')
    })

    it('puts a failure on the person\'s servers only when the client says they are why, and says Orivon\'s are not asked instead', () => {
      const theirs = gnosisClientView(FAILED({ ownServersFailed: true }), NOW, BOTH).summary
      expect(theirs).toBe("Failed: http://127.0.0.1:8545/•••• timed out. Trying again in 13 s. Orivon's servers are not asked instead, so Gnosis Chain cannot be read. Check the servers you set in Settings > Web3, or choose Orivon's servers there.")
      expect(gnosisClientView(FAILED(), NOW, BOTH).summary).not.toContain('not asked instead')
      expect(gnosisClientView(FAILED({ ownServersFailed: true }), NOW, ORIVONS).summary).not.toContain('not asked instead')
    })

    it('says nothing of the servers while it is off or starting', () => {
      expect(gnosisClientView({ state: 'starting' }, NOW, BOTH).summary).toBe('Starting.')
      expect(gnosisClientView({ state: 'off' }, NOW, BOTH).summary).not.toContain('your own')
    })
  })

  it('is part of the light client\'s view when the host has told main about it, and absent when it has not', () => {
    const base: VerifierFacts = {
      lightClient: { state: 'synced', block: 1, at: NOW }, hostAsleep: false, hostDown: undefined, switchedOff: false, checkpoint: undefined,
      endpoints: { executionRpcs: [], consensusRpc: 'https://beacon.example', ipfsGateways: [], ipnsNameServices: [], dnsOverHttps: [] }
    } as unknown as VerifierFacts
    expect(lightClientView(base, NOW)).not.toHaveProperty('gnosis')
    const status: LightClientState = { state: 'starting' }
    expect(lightClientView({ ...base, gnosis: { status, view: gnosisClientView(status, NOW, ORIVONS) } }, NOW).gnosis).toEqual({ state: 'starting', summary: 'Starting.' })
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
