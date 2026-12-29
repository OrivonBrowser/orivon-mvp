// The wait on a send's payment is main's own: it takes no part of the long polls a page may have waiting, and a payment whose state cannot be read is never read as one that failed.
import { describe, expect, it } from 'vitest'
import type { PaymentReceipt } from '../../../contracts/index.js'
import type { OwnSendEnd } from '../../wallet/send-door.js'
import { createOwnSends } from '../own-send.js'
import { createPayRequests } from '../pay-request.js'
import type { PaymentEnd, PaymentSheetResult } from '../pay-sheet.js'
import { MAX_POLLS_PER_ORIGIN } from '../pay-records.js'
import { PAYEES } from './payees.js'
import { offeredAssets } from '../../wallet/tests/send-asset-rows.js'

const NOW = 1_800_000_000_000
const TXID = `0x${'ab'.repeat(32)}`
const ETH = offeredAssets(false)[0] as ReturnType<typeof offeredAssets>[number]
const accountOf = (n: number): string => `0x${n.toString(16).padStart(40, '0')}`

const tick = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }

/** The real gate and the real door, with `tabs` wallet tabs; each sheet is answered Pay at once and its payment ends when the test says. */
function rig (tabs: number) {
  const tabList = Array.from({ length: tabs }, (_, n) => ({ name: `wallet tab ${String(n)}` }))
  const ends: Array<(end: PaymentEnd) => void> = []
  let n = 0
  const requests = createPayRequests({
payee: () => PAYEES,     isTab: (sender) => tabList.includes(sender as never),
    watchDocument: () => () => {},
    servedUnprotected: async () => false,
    showsWallet: () => true,
    personInput: () => true,
    holdInput: () => () => () => {},
    sheet: {
      show: async () => {
        const completion = new Promise<PaymentEnd>((resolve) => { ends.push(resolve) })
        return { kind: 'confirmed', completion } satisfies PaymentSheetResult
      }
    },
    notify: async () => {},
    privateSession: false,
    now: () => NOW,
    randomId: () => `pay_${String(++n)}`,
    log: () => {}
  })
  const lines: string[] = []
  const door = createOwnSends({ payee: () => PAYEES, requests, now: () => NOW, stillOn: () => true, log: (line) => { lines.push(line) }, ethereumChain: async () => await Promise.resolve(1) })
  const begin = async (at: number) => await door.begin({ tab: tabList[at], asset: ETH, amount: '0.01', account: accountOf(0x5290 + at), facts: { rows: [], cautions: [], token: 'send-token' }, ends: new AbortController().signal })
  return { door, begin, ends, lines }
}

describe('the wait of a send on its payment', () => {
  it('holds for as many sends as there are, more than the long polls an origin may have waiting, and none reads failed while it pays', async () => {
    const w = rig(MAX_POLLS_PER_ORIGIN + 2)
    const began = []
    for (let at = 0; at < MAX_POLLS_PER_ORIGIN + 2; at++) {
      const one = await w.begin(at)
      if (!one.ok) throw new Error(`send ${String(at)} refused: ${one.reason}`)
      began.push(one)
    }
    await tick()
    const ended: Array<OwnSendEnd | undefined> = began.map(() => undefined)
    began.forEach((one, at) => { void one.ended.then((end) => { ended[at] = end }) })
    await tick()
    expect(ended).toEqual(began.map(() => undefined))
    const receipt: PaymentReceipt = { accepted: 0, txid: TXID }
    for (const end of w.ends) end({ kind: 'paid', receipt })
    await tick()
    expect(ended).toEqual(began.map(() => ({ status: 'paid', txid: TXID })))
  })
})
