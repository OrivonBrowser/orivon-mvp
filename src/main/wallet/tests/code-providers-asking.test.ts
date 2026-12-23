import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { codeOf, ETH_ADDRESS_0, INTEGRATION, nextSheet, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const message = new TextEncoder().encode('sign me')
const TOKEN = '0x2222222222222222222222222222222222222222'
const SPENDER = '0x3333333333333333333333333333333333333333'
const word = (hex: string): string => hex.replace(/^0x/, '').padStart(64, '0')
const approve = (amount: bigint): Uint8Array => hexToBytes(`095ea7b3${word(SPENDER)}${word(amount.toString(16))}`)
const wait = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

describe('a call that is no longer wanted', () => {
  async function pressedLate (fixture: WalletFixture, end: () => void, expected: string, call: Promise<unknown>): Promise<void> {
    // The call's end is awaited from the start: a deadline that comes before a busy machine has opened the sheet rejects the call, and a rejection nobody awaits yet is an unhandled one.
    const outcome = codeOf(call)
    const sheet = await nextSheet(fixture)
    end()
    expect(await outcome).toBe(expected)
    sheet.answer('confirm')
    await wait(30)
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent()).toEqual([])
  }

  it('signs nothing and writes nothing when Confirm comes after the deadline, even from a sheet that did not end', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.ignoreAbort = true
    const tab = fixture.newTab(1)
    const call = fixture.call('ETH_0_1', 'signMessage', [message], { tab, deadlineMs: 120 })
    await pressedLate(fixture, () => {}, 'timeout', call)
  })

  it('signs nothing and writes nothing when Confirm comes after the page cancelled the call', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.ignoreAbort = true
    const tab = fixture.newTab(1)
    const cancel = new AbortController()
    const call = fixture.call('ETH_0_1', 'signMessage', [message], { tab }, cancel.signal)
    await pressedLate(fixture, () => { cancel.abort() }, 'closed', call)
  })

  it('closes its sheet when the call ends', async () => {
    const fixture = await walletFixture({ newPath: true })
    const tab = fixture.newTab(1)
    const cancel = new AbortController()
    const call = fixture.call('ETH_0_1', 'signMessage', [message], { tab }, cancel.signal)
    const sheet = await nextSheet(fixture)
    cancel.abort()
    expect(await codeOf(call)).toBe('closed')
    await wait(10)
    expect(sheet.finished).toBeGreaterThan(0)
  })

  it('signs nothing when the page left the site while the sheet was up', async () => {
    const fixture = await walletFixture({ newPath: true })
    const tab = fixture.newTab(1)
    const call = fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const sheet = await nextSheet(fixture)
    tab.origin = 'https://elsewhere.example'
    sheet.answer('confirm')
    expect(await codeOf(call)).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent()).toEqual([])
  })
})

describe('where a signature is asked', () => {
  it('asks a call with no live tab on the wallet\'s page, for an integration with no site at the root of its chain', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const signature = await fixture.call('ETH_0_1', 'signMessage', [message], { caller: INTEGRATION }) as Uint8Array
    expect(signature).toHaveLength(65)
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.anchored).toEqual({ kind: 'integration', principal: INTEGRATION })
    expect(fixture.sheets[0]?.spec.asker).toEqual({ kind: 'internal', label: 'The integration from https://attila.example' })
    expect(fixture.sheets[0]?.spec.onBehalfOf).toBeUndefined()
    expect(fixture.log.recent()[0]?.principal).toBe(INTEGRATION)
  })

  it('never anchors a site\'s call: with its tab gone, it is refused and nothing is opened', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    tab.alive = false
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('closed')
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { caller: SITE }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks an integration that works for a site on that site\'s tab, naming both', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(5)
    await fixture.call('ETH_0_1', 'signMessage', [message], { caller: INTEGRATION, onBehalfOf: SITE, sender: 5 })
    const [sheet] = fixture.sheets
    expect(sheet?.contents).toBe(tab)
    expect(sheet?.anchored).toBeUndefined()
    expect(sheet?.spec.asker).toEqual({ kind: 'internal', label: 'The integration from https://attila.example' })
    expect(sheet?.spec.onBehalfOf).toBe(SITE)
  })

  it('does not ask that integration\'s call on a tab that moved to another site', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(5)
    tab.origin = OTHER_SITE
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { caller: INTEGRATION, onBehalfOf: SITE, sender: 5 }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
  })

  it('keeps two tabs\' sheets apart: each carries its own caller and its own facts, and each answer signs its own request', async () => {
    const fixture = await walletFixture({ newPath: true })
    const first = fixture.newTab(1)
    const second = fixture.newTab(2, OTHER_SITE)
    const one = fixture.call('ETH_0_1', 'signMessage', [new TextEncoder().encode('first message')], { tab: first })
    const two = fixture.call('ETH_0_1', 'signMessage', [new TextEncoder().encode('second message')], { tab: second, caller: OTHER_SITE })
    const sheetOne = await nextSheet(fixture, 0)
    const sheetTwo = await nextSheet(fixture, 1)
    expect([sheetOne, sheetTwo].map((sheet) => [sheet.contents === first ? 'first' : 'second', sheet.spec.asker.kind === 'site' ? sheet.spec.asker.origin : ''])).toEqual([['first', SITE], ['second', OTHER_SITE]])
    expect(JSON.stringify(sheetOne.spec.facts)).toContain('first message')
    expect(JSON.stringify(sheetOne.spec.facts)).not.toContain('second message')
    expect(JSON.stringify(sheetTwo.spec.facts)).toContain('second message')
    sheetTwo.answer('confirm')
    sheetOne.answer('confirm')
    const [signatureOne, signatureTwo] = await Promise.all([one, two]) as [Uint8Array, Uint8Array]
    expect(signatureOne).not.toEqual(signatureTwo)
    expect(fixture.log.recent().map((line) => line.principal).sort()).toEqual([OTHER_SITE, SITE])
  })
})

describe('the score of what a request does', () => {
  const transaction = (to: string, data: Uint8Array): { to: string, data: Uint8Array } => ({ to, data })

  it('is the lower of the token\'s and the spender\'s for an approval, and never the token\'s alone', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    fixture.scores.set(`caip10:eip155:1:${TOKEN}`, 4)
    await fixture.call('ETH_0_1', 'signTransaction', [transaction(TOKEN, approve(1000n))], { tab })
    expect(fixture.sheets[0]?.spec.operationScore).toBe('not rated')
    expect(fixture.scored).toEqual(expect.arrayContaining([`caip10:eip155:1:${TOKEN}`, `caip10:eip155:1:${SPENDER}`]))
    fixture.scores.set(`caip10:eip155:1:${SPENDER}`, 2)
    await fixture.call('ETH_0_1', 'signTransaction', [transaction(TOKEN, approve(1000n))], { tab })
    expect(fixture.sheets[1]?.spec.operationScore).toEqual({ level: 2, provider: 'Attila' })
    fixture.scores.set(`caip10:eip155:1:${SPENDER}`, 4)
    fixture.scores.set(`caip10:eip155:1:${TOKEN}`, 3)
    await fixture.call('ETH_0_1', 'signTransaction', [transaction(TOKEN, approve(1000n))], { tab })
    expect(fixture.sheets[2]?.spec.operationScore).toEqual({ level: 3, provider: 'Attila' })
  })

  it('is severe for an approval with no practical limit, whatever it is rated', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    await fixture.call('ETH_0_1', 'signTransaction', [transaction(TOKEN, approve((1n << 256n) - 1n))], { tab })
    expect(fixture.sheets[0]?.spec.risk).toBe('severe')
  })

  it('is the contract\'s own for a call that gives nobody power', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    fixture.scores.set(`caip10:eip155:1:${TOKEN}`, 4)
    const transfer = hexToBytes(`a9059cbb${word(SPENDER)}${word('3e8')}`)
    await fixture.call('ETH_0_1', 'signTransaction', [transaction(TOKEN, transfer)], { tab })
    expect(fixture.sheets[0]?.spec.operationScore).toEqual({ level: 4, provider: 'Attila' })
  })

  it('is not asked for at all for a message', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab: fixture.newTab(1) })
    expect(fixture.scored).toEqual([])
    expect(ETH_ADDRESS_0).toMatch(/^0x/)
  })
})
