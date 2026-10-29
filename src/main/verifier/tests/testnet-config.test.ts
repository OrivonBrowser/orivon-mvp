import { describe, expect, it } from 'vitest'
import hoodiShipped from '../hoodi-checkpoint.json'
import sepoliaShipped from '../sepolia-checkpoint.json'
import { MAX_CHECKPOINT_AGE_SECONDS, parseCheckpoint } from '../checkpoint.js'
import { TESTNET_ENDPOINTS } from '../endpoints.js'
import { ethTestnetsConfig } from '../testnet-config.js'
import type { EthTestSeam } from '../test-seam.js'

const DAY = 86_400
const seam = (extra: Partial<EthTestSeam> = {}): EthTestSeam => ({ fixtures: {}, gateways: undefined, swarmEndpoints: undefined, dnsOverHttps: undefined, ...extra })

describe('the checkpoints a release ships for the test networks', () => {
  it.each([['sepolia', sepoliaShipped], ['hoodi', hoodiShipped]] as const)('%s is a well formed finalized block root with its slot time', (_network, shipped) => {
    expect(parseCheckpoint(shipped)).toEqual({ root: shipped.root, timestamp: shipped.timestamp })
    expect(shipped.slot).toBeGreaterThan(0)
  })

  it('differ, since each is a block of its own chain', () => {
    expect(sepoliaShipped.root).not.toBe(hoodiShipped.root)
  })
})

describe('ethTestnetsConfig', () => {
  const fresh = (shipped: { timestamp: number }): number => shipped.timestamp + 2 * DAY

  it('gives each network a light client over the servers of its own and the checkpoint the release ships', () => {
    const config = ethTestnetsConfig({ switchedOff: false, seam: undefined, nowSeconds: fresh(sepoliaShipped) })
    expect(config.clients.sepolia).toEqual({ executionRpcs: [...TESTNET_ENDPOINTS.sepolia.executionRpcs], consensusRpc: TESTNET_ENDPOINTS.sepolia.consensusRpc, checkpoint: sepoliaShipped.root, network: 'sepolia' })
    expect(config.clients.hoodi).toEqual({ executionRpcs: [...TESTNET_ENDPOINTS.hoodi.executionRpcs], consensusRpc: TESTNET_ENDPOINTS.hoodi.consensusRpc, checkpoint: hoodiShipped.root, network: 'hoodi' })
    expect(config.off).toBeUndefined()
    expect(config.fixtureRpcs).toBeUndefined()
  })

  it('names no server of the person\'s, which are mainnet\'s, and none of mainnet\'s own', () => {
    const config = ethTestnetsConfig({ switchedOff: false, seam: undefined, nowSeconds: fresh(sepoliaShipped) })
    for (const client of Object.values(config.clients)) {
      expect(client.ownServers).toBeUndefined()
      expect(client.localEndpoints).toBeUndefined()
      expect([...client.executionRpcs, client.consensusRpc].filter((server) => server.includes('eth.drpc.org') || server.includes('ethereum-beacon-api'))).toEqual([])
    }
  })

  it('gives a network no client, and says why, when the checkpoint it ships is past the age a checkpoint may be', () => {
    const now = sepoliaShipped.timestamp + MAX_CHECKPOINT_AGE_SECONDS + 3 * DAY
    const config = ethTestnetsConfig({ switchedOff: false, seam: undefined, nowSeconds: now })
    expect(config.clients.sepolia).toBeUndefined()
    expect(config.off?.sepolia).toMatch(/sepolia checkpoint this release ships is \d+ days old, past the 14 days a checkpoint may be/)
    expect(config.off?.sepolia).toMatch(/newer release/)
  })

  it('keeps the network whose checkpoint is still recent when the other\'s is not', () => {
    const now = 100 * DAY
    const shipped = { sepolia: { root: sepoliaShipped.root, timestamp: now - 30 * DAY }, hoodi: { root: hoodiShipped.root, timestamp: now - DAY } }
    const config = ethTestnetsConfig({ switchedOff: false, seam: undefined, nowSeconds: now, shipped })
    expect(config.clients.sepolia).toBeUndefined()
    expect(config.off?.sepolia).toMatch(/30 days old/)
    expect(config.clients.hoodi?.checkpoint).toBe(hoodiShipped.root)
    expect(config.off?.hoodi).toBeUndefined()
  })

  it('says a clock behind the checkpoint cannot judge its age, rather than call it old', () => {
    const config = ethTestnetsConfig({ switchedOff: false, seam: undefined, nowSeconds: sepoliaShipped.timestamp - DAY })
    expect(config.clients.sepolia).toBeUndefined()
    expect(config.off?.sepolia).toMatch(/clock is behind the sepolia checkpoint/)
  })

  it('gives no client when the light client is switched off, and says so for both networks', () => {
    const config = ethTestnetsConfig({ switchedOff: true, seam: undefined, nowSeconds: fresh(sepoliaShipped) })
    expect(config.clients).toEqual({})
    expect(config.off?.sepolia).toMatch(/light client is switched off/)
    expect(config.off?.hoodi).toBe(config.off?.sepolia)
  })

  it('passes on the endpoints a test build names for a network, whether or not the light client is on', () => {
    const named = seam({ testnetRpcs: { sepolia: 'http://127.0.0.1:8546' } })
    expect(ethTestnetsConfig({ switchedOff: true, seam: named, nowSeconds: fresh(sepoliaShipped) }).fixtureRpcs).toEqual({ sepolia: 'http://127.0.0.1:8546' })
    expect(ethTestnetsConfig({ switchedOff: false, seam: named, nowSeconds: fresh(sepoliaShipped) }).fixtureRpcs).toEqual({ sepolia: 'http://127.0.0.1:8546' })
    expect(ethTestnetsConfig({ switchedOff: false, seam: seam(), nowSeconds: fresh(sepoliaShipped) }).fixtureRpcs).toBeUndefined()
  })
})
