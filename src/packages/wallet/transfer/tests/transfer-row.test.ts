import { describe, expect, it } from 'vitest'
import { measureClonedBytes } from '../../../../broker/transport/use-validation.js'
import { USE_LIMITS } from '../../../../contracts/index.js'
import type { Integration, IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { readIntegrations } from '../../../../loader/manifest/integrations.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { createChannelFacilitator, createChannelMemory } from '../../../../main/payments/facilitator-channel.js'
import { ethereumAsset } from '../../../../payments/assets.js'
import { describeDeclaredLeg, readDeclaredLegs } from '../../../../payments/declared-legs.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import { pricesOver } from '../../../../main/payments/tests/prices.js'
import { ETHER_TRANSFER_GAS } from '../../eth/money/fees.js'
import type { AssetRef, Leg } from '../../../../payments/types.js'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import { BTC_ASSETS } from '../../btc/money/assets.js'
import { ETH_ASSETS } from '../../eth/money/assets.js'
import { TRANSFER_CHAIN_CODE, TRANSFER_DECLARATION, TRANSFER_LEGS } from '../declaration.js'
import { PAYEES } from '../../../../main/payments/tests/payees.js'
import { createTransferRow, QUOTE_LIFETIME_MS } from '../transfer-row.js'

const NOW = 1_800_000_000_000
const PAYEE = '0x2222222222222222222222222222222222222222'
const BTC_PAYEE = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const FEES = { maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }
const registry = createOfficialRegistry()
const ORIGIN = 'https://wallet.orivon.eth'

/** The row over a node on `chainId`, every answer held to the module's result schema. */
function rig (chainId: number | null = 1) {
  const used: unknown[] = []
  const context = {
    use: async (code: string) => {
      used.push(code)
      return chainId === null ? null : { chainId: async () => chainId }
    }
  } as unknown as IntegrationCallContext
  const row: IntegrationImplementation = createTransferRow(() => NOW)
  const call = async (fn: string, ...args: readonly unknown[]): Promise<any> => {
    const answer = await (row[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args)
    expect(registry.checkResult('FACILITATOR_0_2', fn, answer), fn).toMatchObject({ ok: true })
    expect(measureClonedBytes(answer, USE_LIMITS.resultBytes), `${fn}: the channel takes the reply as plain data`).not.toBeNull()
    return answer
  }
  const entry = { id: `${ORIGIN}#transfer`, type: 'payment', origin: ORIGIN, state: 'on', builtIn: false, declaration: TRANSFER_DECLARATION } as unknown as IntegrationEntry
  const facilitator: Facilitator = createChannelFacilitator({
    entry: () => entry,
    call: async (fn, args) => {
      expect(registry.checkCall('FACILITATOR_0_2', fn, args as unknown[]).ok, fn).toBe(true)
      return await call(fn, ...args)
    },
    payee: PAYEES,
    memory: createChannelMemory(() => NOW),
    now: () => NOW,
    strike: (reason) => { throw new Error(reason) },
    price: pricesOver({ ethereumFees: async () => FEES, bitcoinFeeRate: async () => 5 })('https://shop.eth')
  })
  return { used, call, facilitator }
}

const legFrom = async (facilitator: Facilitator, asset: AssetRef, amount: bigint): Promise<Leg> => {
  const [quoted] = await facilitator.quote({ from: asset, to: asset, amount }, undefined)
  if (quoted === undefined) throw new Error('no leg')
  const { timelockBlocks: _timelock, whoCanStop, ...rest } = quoted
  return { ...rest, whoCanStop, facilitator: facilitator.id, provider: ORIGIN, score: 'not-rated', inputs: { custody: quoted.custody, timelockBlocks: null, whoCanStop } } as unknown as Leg
}

describe('the declaration of the direct transfer', () => {
  it('offers each asset of the wallet\'s Cryptos to itself, on test networks too, and the manifest reader and the leg reader take every route', () => {
    expect(TRANSFER_LEGS).toEqual([...ETH_ASSETS, ...BTC_ASSETS].map(({ asset }) => `transfer:${asset}>${asset}`))
    expect(TRANSFER_LEGS).toContain('transfer:USDC@sepolia>USDC@sepolia')
    const read = readIntegrations({ integrations: [TRANSFER_DECLARATION as unknown as Integration] })
    expect(read).toMatchObject({ integrations: [{ type: 'payment', id: 'transfer', hosting: 'worker', legs: TRANSFER_LEGS }] })
    const legs = readDeclaredLegs(TRANSFER_LEGS)
    if (!legs.ok) throw new Error(`${legs.text}: ${legs.reason}`)
    expect(legs.legs.map(describeDeclaredLeg)).toContain('send USDC on the sepolia test network')
    expect(legs.legs.map(describeDeclaredLeg)).toContain('send Bitcoin')
  })

  it('uses the Ethereum read alone, and does without it', () => {
    expect(TRANSFER_DECLARATION.uses).toEqual([expect.objectContaining({ code: TRANSFER_CHAIN_CODE, optional: true })])
    expect(TRANSFER_DECLARATION).not.toHaveProperty('capabilities')
  })
})

describe('a transfer, read by the browser as any facilitator\'s leg', () => {
  it('states the fee of the browser\'s own send, whatever the row says, and prepares one transfer to the payee', async () => {
    const r = rig()
    const ether = ethereumAsset('mainnet', 'ETH')
    const leg = await legFrom(r.facilitator, ether, 1000n)
    expect(leg).toMatchObject({ mechanism: 'transfer', input: 1000n, output: 1000n, custody: 'none', whoCanStop: ['nobody'], expiresAt: NOW + QUOTE_LIFETIME_MS, fee: { asset: ether, amount: ETHER_TRANSFER_GAS * FEES.maxFeePerGas }, network: { kind: 'gas' } })
    expect(leg.networkFee).toBeUndefined()
    expect(await r.facilitator.checkDestination?.(leg, PAYEE)).toBeUndefined()
    expect(await r.facilitator.prepare(leg, { destination: PAYEE }, undefined)).toEqual({ input: 1000n, output: 1000n, fee: leg.fee, target: PAYEE })
  })

  it('names the token\'s contract as what is signed to, and reads Bitcoin\'s fee from the rate without asking the chain of Ethereum', async () => {
    const r = rig()
    const usdc = ethereumAsset('mainnet', 'USDC')
    const token = await legFrom(r.facilitator, usdc, 5n)
    expect(token.target).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')
    expect(token.fee.asset).toEqual(ethereumAsset('mainnet', 'ETH'))
    r.used.length = 0
    const bitcoin = { code: 'BTC_0_1', asset: 'BTC' }
    const sats = await legFrom(r.facilitator, bitcoin, 50_000n)
    expect(sats.fee.asset).toEqual(bitcoin)
    expect(sats.network).toEqual({ kind: 'coins', amount: 1_000n })
    expect(r.used).toEqual([])
    expect(await r.facilitator.prepare(sats, { destination: BTC_PAYEE }, undefined)).toMatchObject({ target: BTC_PAYEE })
  })

  it('offers an Ethereum asset only on the chain the node answers, and none when no node does', async () => {
    const sepolia = ethereumAsset('sepolia', 'ETH')
    expect(await rig(1).facilitator.quote({ from: sepolia, to: sepolia, amount: 1n }, undefined)).toEqual([])
    expect(await rig(11_155_111).facilitator.quote({ from: sepolia, to: sepolia, amount: 1n }, undefined)).toHaveLength(1)
    const ether = ethereumAsset('mainnet', 'ETH')
    expect(await rig(null).facilitator.quote({ from: ether, to: ether, amount: 1n }, undefined)).toEqual([])
  })
})

describe('the reply of a quote', () => {
  it('is plain data the channel takes even when the request names one object as both assets', async () => {
    const { call } = rig()
    const asset = { standard: 'ETH_0_1', asset: 'ETH' }
    const answer = await call('quote', { from: asset, to: asset, amount: '5' })
    expect(answer.legs).toHaveLength(1)
  })
})
