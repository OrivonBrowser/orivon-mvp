// A plain transfer that an installed facilitator offered: the browser builds, signs, sends and follows it itself, under the names that name no chain, and the service is asked nothing.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { DIRECT_TRANSFER_ID } from '../../../../payments/facilitators/direct-transfer.js'
import { confirmedLeg } from '../executor.js'
import type { ConfirmedLeg } from '../executor.js'
import { ask, BTC_PAYEE, ETH_ADDRESS, PAYEE, receiptOf, rig, USDC } from './rig.js'
import { transferExecutor } from './transfer-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const TOKEN = ethereumAsset('mainnet', 'USDC')
const AMOUNT = 25_000_000n

describe('a transfer an installed facilitator offered', () => {
  it.each([
    ['Ether', ETH, { kind: 'transfer', asset: 'ETH', to: PAYEE, amount: '25000000' }],
    ['a token', TOKEN, { kind: 'transfer', asset: 'USDC', to: PAYEE, amount: '25000000' }]
  ] as const)('signs %s once, says it by code and move, and is done when the chain shows the payee was paid', async (_name, asset, move) => {
    const r = rig()
    const asked: string[] = []
    const executor = transferExecutor(r, DIRECT_TRANSFER_ID, asked)
    const signed = await executor.start(await r.confirm(ask(asset, AMOUNT), PAYEE), r.signal)
    expect(signed).toMatchObject({ executor: 'facilitator-channel', phase: 'signed', code: 'ETH_0_1', move, from: ETH_ADDRESS, nonce: 5 })
    expect(r.eth.world.sent).toHaveLength(0)
    r.eth.world.receipts.set(signed.txid, { receipt: receiptOf(signed.txid, 1, asset === TOKEN ? { token: USDC, to: PAYEE, amount: AMOUNT } : undefined), verified: true })
    expect(await executor.advance(signed, r.signal)).toMatchObject({ phase: 'done', delivered: '25000000' })
    expect(r.eth.world.signs).toBe(1)
    expect(asked).toEqual([])
  })

  it('is failed when the token did not move, whatever the service would say', async () => {
    const r = rig()
    const asked: string[] = []
    const executor = transferExecutor(r, DIRECT_TRANSFER_ID, asked)
    const signed = await executor.start(await r.confirm(ask(TOKEN, AMOUNT), PAYEE), r.signal)
    r.eth.world.receipts.set(signed.txid, { receipt: receiptOf(signed.txid, 1), verified: true })
    expect((await executor.advance(signed, r.signal)).phase).toBe('failed')
    expect(asked).toEqual([])
  })

  it('pays bitcoin, and waits for a block', async () => {
    const r = rig()
    const asked: string[] = []
    const executor = transferExecutor(r, DIRECT_TRANSFER_ID, asked)
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, 100_000n), BTC_PAYEE), r.signal)
    expect(signed).toMatchObject({ executor: 'facilitator-channel', code: 'BTC_0_1', move: { kind: 'transfer', asset: 'BTC', to: BTC_PAYEE, amount: '100000' } })
    expect((await executor.advance(signed, r.signal)).phase).not.toBe('done')
    expect(asked).toEqual([])
  })

  it('signs a test asset only while test networks are on', async () => {
    const r = rig()
    r.settings.testNetworks = true
    r.eth.world.chain = 11_155_111
    const leg = await r.confirm(ask(ethereumAsset('sepolia', 'ETH'), AMOUNT), PAYEE)
    r.settings.testNetworks = false
    await expect(transferExecutor(r, DIRECT_TRANSFER_ID).start(leg, r.signal)).rejects.toMatchObject({ kind: 'refused' })
    expect(r.eth.world.signs).toBe(0)
    r.settings.testNetworks = true
    expect(await transferExecutor(r, DIRECT_TRANSFER_ID).start(leg, r.signal)).toMatchObject({ chainId: 11_155_111, move: { asset: 'ETH@sepolia' } })
  })

  it('refuses a transfer that asks for more than one, of another asset, or of another service, and signs nothing', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, AMOUNT), PAYEE)
    const over = (change: Partial<Pick<ConfirmedLeg, 'leg' | 'prepared'>>): ConfirmedLeg => confirmedLeg({ leg: leg.leg, prepared: leg.prepared, destination: leg.destination, payer: leg.payer, ...change })
    const executor = transferExecutor(r, DIRECT_TRANSFER_ID)
    for (const bad of [
      over({ prepared: { ...leg.prepared, deposit: { to: BTC_PAYEE } } }),
      over({ prepared: { ...leg.prepared, keep: 'a note' } }),
      over({ leg: { ...leg.leg, to: TOKEN } }),
      over({ leg: { ...leg.leg, facilitator: 'https://other.example#pay' } }),
      over({ prepared: { ...leg.prepared, target: USDC } })
    ]) await expect(executor.start(bad, r.signal)).rejects.toMatchObject({ kind: 'refused' })
    expect(r.eth.world.signs).toBe(0)
  })
})
