import { bytesToHex } from '@noble/hashes/utils.js'
import { parseTransaction } from 'viem'
import { describe, expect, it, vi } from 'vitest'
import { call, nodeAnswers, recordingDoor, sendSeries, seriesOf, statusOf, transfer, untilEnds } from './series-support.js'
import { codeOf, MINED, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

/** What the fixture's node was handed to send, and a gate on the receipts: until it opens, no transaction is in a block. */
function watched (fixture: WalletFixture, options: { readonly open?: boolean } = {}): { readonly sent: Uint8Array[], readonly gate: { open: boolean } } {
  const sent: Uint8Array[] = []
  const gate = { open: options.open ?? true }
  nodeAnswers(fixture, {
    sendRawTransaction: (args: readonly unknown[]) => { sent.push(args[0] as Uint8Array); return `0x${bytesToHex(args[0] as Uint8Array).slice(-64)}` },
    getTransactionReceipt: () => gate.open ? MINED : null
  })
  return { sent, gate }
}

const nonceOf = (raw: Uint8Array): number => parseTransaction(`0x${bytesToHex(raw)}`).nonce as number
const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 40)) }

describe('what a site is answered of its series', () => {
  it('is the id, the state and each step\'s state, hash, block, cost and reason: never a signed transaction', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { sent } = watched(fixture)
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    const ended = await untilEnds(fixture, progress.id)
    expect(Object.keys(progress).sort()).toEqual(['chainId', 'id', 'state', 'steps'])
    expect(Object.keys(progress.steps[0] as object).sort()).toEqual(['block', 'check', 'cost', 'error', 'hash', 'reason', 'state'])
    const everything = JSON.stringify([progress, ended])
    for (const raw of sent) expect(everything).not.toContain(bytesToHex(raw))
    expect(ended).toMatchObject({ state: 'done', chainId: 1 })
    expect(ended.steps.map((step) => [step.state, step.block])).toEqual([['mined', 10], ['mined', 10]])
    expect(ended.steps[0]?.cost).toBe(`0x${(21_000n * 1_000_000_000n).toString(16)}`)
  })

  it('goes out in the order it was signed, each step after the receipt of the one before, and each transaction once', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { sent } = watched(fixture)
    const progress = await sendSeries(fixture, seriesOf([transfer(), call(), transfer('0x1')]))
    await untilEnds(fixture, progress.id)
    expect(sent.map(nonceOf)).toEqual([0, 1, 2])
    expect(new Set(sent.map((raw) => bytesToHex(raw))).size).toBe(3)
    const wire = fixture.netCalls.map((entry) => entry.fn).filter((fn) => fn === 'sendRawTransaction' || fn === 'getTransactionReceipt')
    expect(wire).toEqual(['sendRawTransaction', 'getTransactionReceipt', 'sendRawTransaction', 'getTransactionReceipt', 'sendRawTransaction', 'getTransactionReceipt'])
  })

  it('is listed for the wallet popover under the site it works for, and the person\'s stop reaches it through that list alone', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { gate } = watched(fixture, { open: false })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    const store = fixture.series as NonNullable<typeof fixture.series>
    expect(store.list().map((each) => [each.id, each.site, each.progress.state])).toEqual([[progress.id, SITE, 'sending']])
    // The words of the Crypto that read it, kept with the record for the popover.
    expect(store.list()[0]?.network).toEqual({ title: 'Ethereum', coin: 'ETH' })
    expect(store.stop(progress.id)).toBe(true)
    gate.open = true
    expect((await untilEnds(fixture, progress.id)).state).toBe('cancelled')
    expect(store.list()[0]?.stoppedBy).toBe('the person')
  })

  it('is its owner\'s alone: another site reads null and cannot stop it', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { gate } = watched(fixture, { open: false })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    const other = fixture.newTab(2, OTHER_SITE)
    expect(await fixture.call('ETH_0_1', 'seriesStatus', [progress.id], { tab: other, caller: OTHER_SITE })).toBeNull()
    expect(await fixture.call('ETH_0_1', 'seriesCancel', [progress.id], { tab: other, caller: OTHER_SITE })).toBe(false)
    expect((await statusOf(fixture, progress.id))?.state).toBe('sending')
    gate.open = true
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
  })
})

describe('a series that goes on after the call that asked', () => {
  it('goes on when its tab closes, and sends no transaction twice', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { sent, gate } = watched(fixture, { open: false })
    const tab = fixture.newTab(1)
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]), tab)
    await settle()
    tab.alive = false
    gate.open = true
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(sent.map(nonceOf)).toEqual([0, 1])
    expect(new Set(sent.map((raw) => bytesToHex(raw))).size).toBe(2)
  })

  it('sends nothing more once the site stops it: what is out is waited for, the rest is skipped, and the stop is told in a state', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { sent, gate } = watched(fixture, { open: false })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call(), call()]))
    await settle()
    expect(await fixture.call('ETH_0_1', 'seriesCancel', [progress.id], { tab: fixture.newTab(1) })).toBe(true)
    expect((await statusOf(fixture, progress.id))?.state).toBe('stopping')
    gate.open = true
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'skipped', 'skipped'])
    expect(sent.map(nonceOf)).toEqual([0])
  })

  it('stops at the next step when the person removes a remembered grant, and says so', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { sent, gate } = watched(fixture, { open: false })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    await settle()
    fixture.grant.remove()
    gate.open = true
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps[1]).toMatchObject({ state: 'skipped', reason: 'revoked' })
    expect(sent.map(nonceOf)).toEqual([0])
  })

  it('goes on to its end when the site\'s last page closes and takes a this-time grant with it: the person confirmed the whole series', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.grant.give('this-time')
    const { sent, gate } = watched(fixture, { open: false })
    const tab = fixture.newTab(1)
    const progress = await sendSeries(fixture, seriesOf([transfer(), call(), transfer('0x1')]), tab)
    await settle()
    tab.alive = false
    fixture.grant.closeLastPage()
    gate.open = true
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.state).toBe('done')
    expect(ended.steps.map((step) => [step.state, step.reason])).toEqual([['mined', null], ['mined', null], ['mined', null]])
    expect(sent.map(nonceOf)).toEqual([0, 1, 2])
  })

  it('stops at the next step when the person removes a this-time grant while a page of the site is open, and says so', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.grant.give('this-time')
    const { sent, gate } = watched(fixture, { open: false })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    await settle()
    fixture.grant.remove()
    gate.open = true
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps[1]).toMatchObject({ state: 'skipped', reason: 'revoked' })
    expect(sent.map(nonceOf)).toEqual([0])
  })

  it('stops all the same when the page closes after the person removed the grant and before the next step', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.grant.give('this-time')
    const { sent, gate } = watched(fixture, { open: false })
    const tab = fixture.newTab(1)
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]), tab)
    await settle()
    fixture.grant.remove()
    tab.alive = false
    fixture.grant.closeLastPage()
    gate.open = true
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.steps[1]).toMatchObject({ state: 'skipped', reason: 'revoked' })
    expect(sent.map(nonceOf)).toEqual([0])
  })

  it('listens to no grant for a series that could not start at the record', async () => {
    const real = (await walletFixture()).series as NonNullable<Awaited<ReturnType<typeof walletFixture>>['series']>
    const refusing: typeof real = { ...real, start: () => { throw Object.assign(new Error('limit'), { code: 'limit' }) } }
    const refused = await walletFixture({ series: refusing })
    refused.auto.answer = 'confirm'
    expect(await codeOf(sendSeries(refused, seriesOf([transfer(), call()])))).toBe('limit')
    expect(refused.grant.listening()).toBe(0)
  })

  it('listens to the grant while the series goes on and no longer once it is over', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { gate } = watched(fixture, { open: false })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    expect(fixture.grant.listening()).toBe(1)
    gate.open = true
    await untilEnds(fixture, progress.id)
    for (let turn = 0; turn < 50 && fixture.grant.listening() > 0; turn += 1) await settle()
    expect(fixture.grant.listening()).toBe(0)
    const refused = await walletFixture()
    refused.auto.answer = 'reject'
    expect(await codeOf(sendSeries(refused, seriesOf([transfer()])))).toBe('denied')
    expect(refused.grant.listening()).toBe(0)
  })

  it('sends nothing when the grant of the site cannot be read at all', async () => {
    const fixture = await walletFixture({ grantUnread: true })
    fixture.auto.answer = 'confirm'
    const { sent } = watched(fixture)
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps.map((step) => [step.state, step.reason])).toEqual([['skipped', 'revoked'], ['skipped', null]])
    expect(sent).toEqual([])
  })

  it('sends nothing more when the browser quits, and answers null after a restart', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { sent, gate } = watched(fixture, { open: false })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call()]))
    await settle()
    fixture.series?.stopAll()
    gate.open = true
    await settle()
    expect(sent.map(nonceOf)).toEqual([0])
    expect((await statusOf(fixture, progress.id))?.state).toBe('stopping')
    const restarted = await walletFixture()
    expect(await statusOf(restarted, progress.id)).toBeNull()
    expect(restarted.netCalls.filter((entry) => entry.fn === 'sendRawTransaction')).toEqual([])
  })

  it('sends nothing when the call that asked ended before the last signature was made', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door })
    fixture.auto.answer = 'confirm'
    const abandoned = new AbortController()
    fixture.operate.mockRestore()
    const real = fixture.account.accountOperate.bind(fixture.account)
    let signed = 0
    vi.spyOn(fixture.account, 'accountOperate').mockImplementation(async (...given) => {
      const done = await real(...given)
      signed += 1
      if (signed === 2) abandoned.abort()
      return done
    })
    const { sent } = watched(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'sendSeries', [seriesOf([transfer(), call()])], { tab: fixture.newTab(1) }, abandoned.signal))).toBe('closed')
    await settle()
    expect(sent).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1])
    expect(fixture.series?.kept(`${SITE}\n${SITE}`)).toBe(0)
  })
})

describe('a call that ended while the key was in use', () => {
  it('signs nothing more once the call that asked ended after the first signature', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door })
    fixture.auto.answer = 'confirm'
    const abandoned = new AbortController()
    fixture.operate.mockRestore()
    const real = fixture.account.accountOperate.bind(fixture.account)
    let signed = 0
    vi.spyOn(fixture.account, 'accountOperate').mockImplementation(async (...given) => {
      const done = await real(...given)
      signed += 1
      if (signed === 1) abandoned.abort()
      return done
    })
    const { sent } = watched(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'sendSeries', [seriesOf([transfer(), call(), call()])], { tab: fixture.newTab(1) }, abandoned.signal))).toBe('closed')
    await settle()
    expect(signed).toBe(1)
    expect(sent).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1, 2])
  })
})

describe('how many series a site may have', () => {
  it('keeps sixteen records for a site, and answers the next limit before any sheet is drawn', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const store = fixture.series as NonNullable<typeof fixture.series>
    // Sixteen series of the site that went out and were mined, started over the store itself: the site's reads are metered per second, and sixteen sheets are not what is under test.
    for (let count = 0; count < 16; count += 1) {
      store.start(`${SITE}\n${SITE}`, { chainId: 1, site: SITE, signer: `0x${String(count).padStart(40, '0')}`, nonces: [0], bytes: [Uint8Array.of(count)], checks: [[]], wire: { send: async () => `0x${'ab'.repeat(32)}`, receipt: async () => ({ status: 1 }) }, read: async () => null, granted: async () => true })
    }
    expect(store.kept(`${SITE}\n${SITE}`)).toBe(16)
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer()])))).toBe('limit')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('lets one series at a time send from an address: a second is limit, before any sheet, until the first is over', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const { gate } = watched(fixture, { open: false })
    const first = await sendSeries(fixture, seriesOf([transfer(), call()]))
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer()])))).toBe('limit')
    expect(fixture.sheets).toHaveLength(1)
    gate.open = true
    await untilEnds(fixture, first.id)
    expect((await sendSeries(fixture, seriesOf([transfer()]))).state).toBe('sending')
  })
})

describe('a browser that keeps no records of series', () => {
  it('answers a series unavailable before any sheet, a status null and a stop false', async () => {
    const fixture = await walletFixture({ series: null })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer()])))).toBe('unavailable')
    expect(await statusOf(fixture, 'a')).toBeNull()
    expect(await fixture.call('ETH_0_1', 'seriesCancel', ['a'], { tab: fixture.newTab(1) })).toBe(false)
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})
