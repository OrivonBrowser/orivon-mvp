// A payment of a test asset is priced, built, placed and followed through the Sepolia nodes while the person's Ethereum nodes are on mainnet, and through the Ethereum nodes when they are on Sepolia
// themselves. A payment of mainnet never leaves the Ethereum nodes, and a site's own transaction is held to the chain its reads answer on.
import { describe, expect, it } from 'vitest'
import { readSignedTransaction } from '../../../../../wallet/eth/eth-signed.js'
import { decodePlain, encodePlain } from '../../../../../wallet/plain-wire.js'
import { privateKeyToAccount } from 'viem/accounts'
import { chain, FROM, hex, moneyOver, PAYEE, PAYER } from './support.js'
import type { Chain } from './support.js'

const SEPOLIA = 11_155_111
const TEST_ETHER = { kind: 'transfer', asset: 'ETH@sepolia', to: PAYEE, amount: '1000' }
const ETHER = { ...TEST_ETHER, asset: 'ETH' }

/** Mainnet nodes beside Sepolia nodes, whose address has sent 40 transactions there. */
function both (): Chain {
  const world = chain({ getTransactionReceipt: () => null, getTransaction: () => null })
  world.of['SEPOLIA_NET_0_1_READONLY'] = { ...world.answers, chainId: () => SEPOLIA, getTransactionCount: () => 40, getBalance: () => hex(7n * 10n ** 18n) }
  return world
}
const signed = async (chainId: number): Promise<string> => (await privateKeyToAccount(`0x${'11'.repeat(32)}`).signTransaction({ type: 'eip1559', chainId, nonce: 40, to: PAYEE, value: 1000n, gas: 21_000n, maxFeePerGas: 10n, maxPriorityFeePerGas: 1n })).slice(2)
const codesAsked = (world: Chain, fn: string): string[] => [...new Set(world.calls.filter((call) => call.fn === fn).map((call) => call.code))]
const signTransaction = (fields: Record<string, unknown>): string => encodePlain({ name: 'signTransaction', args: [{ from: PAYER, ...fields }] } as never, 262_144) as string

describe('a payment of a test asset', () => {
  it('is built at the numbers of the Sepolia nodes, and signed for Sepolia', async () => {
    const world = both()
    const built = await moneyOver(world)('build', 'ETH_0_1', TEST_ETHER, FROM, 40, [], null) as { ok: boolean, operation: string }
    expect(built.ok).toBe(true)
    expect(decodePlain(built.operation, 262_144)).toMatchObject({ name: 'signTransaction', args: [{ chainId: SEPOLIA, nonce: 40, value: '0x3e8' }] })
    for (const fn of ['estimateGas', 'getBalance', 'gasPrice']) expect(codesAsked(world, fn), fn).toEqual(['SEPOLIA_NET_0_1_READONLY'])
  })

  it('is priced, counted and placed there', async () => {
    const world = both()
    const ask = moneyOver(world)
    expect(await ask('cost', 'ETH_0_1', [TEST_ETHER], FROM)).toMatchObject({ ok: true })
    expect(await ask('holdings', 'ETH_0_1', [{ path: FROM.path, address: PAYER }], ['ETH', 'ETH@sepolia'])).toMatchObject([{ asset: 'ETH', units: (10n ** 18n).toString() }, { asset: 'ETH@sepolia', units: (7n * 10n ** 18n).toString() }])
    expect(await ask('place', 'ETH_0_1', signTransaction({ chainId: SEPOLIA }), FROM)).toEqual({ key: `eip155:${String(SEPOLIA)}`, next: 40 })
    expect(await ask('place', 'ETH_0_1', signTransaction({}), FROM)).toEqual({ key: 'eip155:1', next: 5 })
  })

  it('is placed with no next number when its count cannot be read, and keeps the number the caller named', async () => {
    const world = both()
    delete world.of['SEPOLIA_NET_0_1_READONLY']?.['getTransactionCount']
    delete world.answers['getTransactionCount']
    const ask = moneyOver(world)
    expect(await ask('place', 'ETH_0_1', signTransaction({ chainId: SEPOLIA, nonce: 7 }), FROM)).toEqual({ key: `eip155:${String(SEPOLIA)}`, given: 7 })
    expect(await ask('place', 'ETH_0_1', signTransaction({}), FROM)).toEqual({ key: 'eip155:1' })
  })

  it.each([[SEPOLIA, TEST_ETHER, 'SEPOLIA_NET_0_1_READONLY'], [1, ETHER, 'ETH_NET_0_1_READONLY']] as const)('is followed on the chain its bytes are signed for, %s, and nowhere else', async (chainId, move, code) => {
    const world = both()
    const raw = await signed(chainId)
    const id = readSignedTransaction(Uint8Array.from(Buffer.from(raw, 'hex')))?.txid
    expect(await moneyOver(world)('look', 'ETH_0_1', id, raw, move)).toMatchObject({ state: 'none' })
    expect(codesAsked(world, 'getTransactionReceipt')).toEqual([code])
  })

  it('is read through a code that can send nothing, whatever is asked', async () => {
    const world = both()
    const ask = moneyOver(world)
    const raw = await signed(SEPOLIA)
    await ask('build', 'ETH_0_1', TEST_ETHER, FROM, 40, [], null)
    await ask('cost', 'ETH_0_1', [TEST_ETHER], FROM)
    await ask('look', 'ETH_0_1', readSignedTransaction(Uint8Array.from(Buffer.from(raw, 'hex')))?.txid, raw, TEST_ETHER)
    expect([...new Set(world.calls.map((call) => call.code))].filter((each) => !each.endsWith('_READONLY'))).toEqual([])
  })

  it('goes through the Ethereum nodes when they are on Sepolia', async () => {
    const world = both()
    Object.assign(world.answers, { chainId: () => SEPOLIA })
    expect(await moneyOver(world)('build', 'ETH_0_1', TEST_ETHER, FROM, 5, [], null)).toMatchObject({ ok: true })
    expect(codesAsked(world, 'estimateGas')).toEqual(['ETH_NET_0_1_READONLY'])
  })
})

describe('the request for the signature', () => {
  const PLACED = { to: PAYEE, value: '0x3e8', nonce: 40, gas: 21_000, maxFeePerGas: '0x10', maxPriorityFeePerGas: '0x1', chainId: SEPOLIA }
  it('of the browser\'s own payment is for the chain it names; a site\'s stays held to the chain its reads answer on', async () => {
    const ask = moneyOver(both())
    expect(await ask('prepare', 'ETH_0_1', signTransaction(PLACED), FROM, null, { internal: true })).toMatchObject({ ok: true })
    expect(await ask('prepare', 'ETH_0_1', signTransaction(PLACED), FROM, null, { origin: 'https://shop.eth' })).toMatchObject({ ok: false })
    expect(await ask('build', 'ETH_0_1', ETHER, FROM, 5, [], null)).toMatchObject({ ok: true })
  })
})
