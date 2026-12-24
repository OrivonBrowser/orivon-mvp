import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ENDPOINTS } from '../endpoints.js'
import { effectiveEthServers } from '../eth-servers.js'
import { lightClientConfig } from '../light-client-config.js'
import type { CheckpointChoice } from '../checkpoint.js'

const ROOT = `0x${'a'.repeat(64)}`
const ok: CheckpointChoice = { ok: true, checkpoint: { root: ROOT, timestamp: 0 }, source: 'release', ageSeconds: 3600 }
const orivon = effectiveEthServers({ choice: 'orivon', rpcs: '', beacon: '' })
const renewal = (choice: CheckpointChoice, problem?: 'no-bootstrap') => ({ chooseForStart: () => choice, problem: () => problem, clockLeadMs: () => undefined })

afterEach(() => { vi.restoreAllMocks() })

describe('lightClientConfig', () => {
  it('gives Orivon\'s servers and the checkpoint, and says nothing of a person\'s servers, while the person named none', async () => {
    const config = await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(ok), servers: orivon })
    expect(config).toEqual({ lightClient: { executionRpcs: DEFAULT_ENDPOINTS.executionRpcs, logRpcs: DEFAULT_ENDPOINTS.logRpcs, consensusRpc: DEFAULT_ENDPOINTS.consensusRpc, consensusFallbackRpcs: DEFAULT_ENDPOINTS.consensusFallbackRpcs, checkpoint: ROOT } })
  })

  it('hands the host the lead main has measured, and none when the clock is right or nothing was measured', async () => {
    const config = async (lead: number | undefined) => (await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: { ...renewal(ok), clockLeadMs: () => lead }, servers: orivon })).lightClient
    expect((await config(-3_599_000))?.clockLeadMs).toBe(-3_599_000)
    for (const lead of [0, undefined]) expect(await config(lead)).not.toHaveProperty('clockLeadMs')
  })

  it('gives the person\'s servers in place of Orivon\'s, names which fields are theirs, and names the local ones', async () => {
    const servers = effectiveEthServers({ choice: 'custom', rpcs: 'https://rpc.example.com/x\nhttp://127.0.0.1:8545', beacon: 'http://192.168.1.20:5052' })
    const config = await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(ok), servers })
    expect(config.lightClient).toEqual({
      executionRpcs: ['https://rpc.example.com/x', 'http://127.0.0.1:8545'],
      consensusRpc: 'http://192.168.1.20:5052',
      checkpoint: ROOT,
      localEndpoints: ['http://127.0.0.1:8545', 'http://192.168.1.20:5052'],
      ownServers: { execution: true, consensus: true }
    })
  })

  it('leaves out localEndpoints when none is local, and ownServers when none is the person\'s', async () => {
    const config = await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(ok), servers: effectiveEthServers({ choice: 'custom', rpcs: 'https://rpc.example.com/x', beacon: '' }) })
    expect(config.lightClient).not.toHaveProperty('localEndpoints')
    expect(config.lightClient).toHaveProperty('ownServers', { execution: true, consensus: false })
  })

  it('starts nothing, and says why, while the person has the light client off', async () => {
    const config = await lightClientConfig({ switchedOff: true, renewing: undefined, renewal: renewal(ok), servers: orivon })
    expect(config).toEqual({ lightClient: undefined, lightClientOff: 'the Ethereum light client is switched off, so no .eth or .og name can be verified' })
  })

  it('waits for a checkpoint being renewed before it chooses one', async () => {
    let renewed = false
    const renewing = Promise.resolve().then(() => { renewed = true })
    let choseAfter = false
    await lightClientConfig({ switchedOff: false, renewing, renewal: { chooseForStart: () => { choseAfter = renewed; return ok }, problem: () => undefined, clockLeadMs: () => undefined }, servers: orivon })
    expect(choseAfter).toBe(true)
  })

  it('starts nothing when no checkpoint can be used, naming the person\'s beacon server when it is the one that refused', async () => {
    const refused: CheckpointChoice = { ok: false, problem: 'not-served', source: 'release', ageSeconds: 3600 }
    const mine = effectiveEthServers({ choice: 'custom', rpcs: '', beacon: 'https://beacon.example.com' })
    expect((await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(refused), servers: orivon })).lightClientOff).toMatch(/^the Ethereum light client cannot start: the beacon server would not start/)
    expect((await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(refused), servers: mine })).lightClientOff).toMatch(/^the Ethereum light client cannot start: your beacon server would not start/)
  })

  it('logs one masked line naming the person\'s servers, and none for Orivon\'s', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(ok), servers: orivon })
    expect(log).not.toHaveBeenCalled()
    await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(ok), servers: effectiveEthServers({ choice: 'custom', rpcs: 'https://mainnet.infura.io/v3/FAKE-KEY-0123456789', beacon: '' }) })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith("[verifier] light client asks your own servers: https://mainnet.infura.io/••••; Orivon's beacon server")
  })

  it('logs nothing while the light client is off', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await lightClientConfig({ switchedOff: true, renewing: undefined, renewal: renewal(ok), servers: effectiveEthServers({ choice: 'custom', rpcs: 'https://rpc.example.com/x', beacon: '' }) })
    expect(log).not.toHaveBeenCalled()
  })

  it('says when a checkpoint may be had later, and nothing of the kind for a clock too far off or a client switched off', async () => {
    const later = (problem?: 'clock-off') => ({ chooseForStart: () => ({ ok: false as const, problem: 'clock-behind' as const }), problem: () => problem, clockLeadMs: () => undefined, retryAt: () => 1234 })
    expect((await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: later(), servers: orivon })).lightClientOffRetryAt).toBe(1234)
    expect((await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: later('clock-off'), servers: orivon })).lightClientOffRetryAt).toBeUndefined()
    expect((await lightClientConfig({ switchedOff: true, renewing: undefined, renewal: later(), servers: orivon })).lightClientOffRetryAt).toBeUndefined()
  })

  it('says that the network cuts answers short, and which server was found to be cut', async () => {
    const cut = { chooseForStart: () => ({ ok: false as const, problem: 'clock-behind' as const }), problem: () => 'cut-short' as const, clockLeadMs: () => undefined }
    expect((await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: cut, servers: orivon })).lightClientOffCut).toBe(true)
    expect((await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(ok), servers: orivon, beaconCut: () => true })).lightClient?.consensusCut).toBe(true)
    expect((await lightClientConfig({ switchedOff: false, renewing: undefined, renewal: renewal(ok), servers: orivon, beaconCut: () => false })).lightClient?.consensusCut).toBeUndefined()
  })
})
