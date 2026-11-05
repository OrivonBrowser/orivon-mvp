import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoltzDeps } from '../../../payments/facilitators/boltz.js'
import type { BoltzPorts } from '../executors/boltz-ports.js'

const captured: { deps: BoltzDeps | undefined } = { deps: undefined }

vi.mock('../../../payments/facilitators/boltz.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../payments/facilitators/boltz.js')>()
  return { ...original, createBoltzFacilitator: (deps: BoltzDeps) => { captured.deps = deps; return original.createBoltzFacilitator(deps) } }
})

const { boltzSource } = await import('../boltz-source.js')
type Deps = Parameters<typeof boltzSource>[0]

const KEY = new Uint8Array(33).fill(2)

function reserveWith (accountName: Deps['accountName'], refundAddress?: Deps['refundAddress']): Promise<unknown> {
  const ports = { sign: { refundKey: async () => KEY }, chain: { tip: async () => 1 } } as unknown as BoltzPorts
  const deps: Deps = {
    now: () => 0,
    network: 'mainnet',
    swaps: { takeIndex: () => 7 } as unknown as Deps['swaps'],
    portsFor: () => ports,
    clientFor: () => ({}) as ReturnType<Deps['clientFor']>,
    ...(accountName === undefined ? {} : { accountName }),
    ...(refundAddress === undefined ? {} : { refundAddress })
  }
  boltzSource(deps).create('https://shop.example')
  return captured.deps!.refundKeys.reserve()
}

describe('the refund key a Boltz swap reserves', () => {
  beforeEach(() => { captured.deps = undefined })

  it('carries the name of the Account it is of', async () => {
    expect(await reserveWith(async () => 'Savings')).toEqual({ index: 7, publicKey: KEY, account: 'Savings' })
  })

  it('carries no Account when the name cannot be read, is undefined, or the dependency is left out', async () => {
    const bare = { index: 7, publicKey: KEY }
    expect(await reserveWith(async () => { throw new Error('locked') })).toEqual(bare)
    expect(await reserveWith(async () => undefined)).toEqual(bare)
    expect(await reserveWith(undefined)).toEqual(bare)
  })

  it('carries the fresh address the wallet gave for the refund, and none when the dependency is left out', async () => {
    const payee = { address: 'bc1qfresh', path: "m/84'/0'/0'/0/7" }
    expect(await reserveWith(undefined, async () => payee)).toEqual({ index: 7, publicKey: KEY, payee })
    expect(await reserveWith(undefined)).toEqual({ index: 7, publicKey: KEY })
  })

  it('makes no swap when the wallet cannot give an address to refund to, and asks for it last', async () => {
    const order: string[] = []
    const ports = { sign: { refundKey: async () => { order.push('key'); return KEY } }, chain: { tip: async () => 1 } } as unknown as BoltzPorts
    const deps: Deps = {
      now: () => 0,
      network: 'mainnet',
      swaps: { takeIndex: () => 7 } as unknown as Deps['swaps'],
      portsFor: () => ports,
      clientFor: () => ({}) as ReturnType<Deps['clientFor']>,
      accountName: async () => { order.push('account'); return 'Savings' },
      refundAddress: async () => { order.push('address'); throw new Error('locked') }
    }
    boltzSource(deps).create('https://shop.example')
    await expect(captured.deps!.refundKeys.reserve()).rejects.toThrow('locked')
    expect(order).toEqual(['key', 'account', 'address'])
  })
})
