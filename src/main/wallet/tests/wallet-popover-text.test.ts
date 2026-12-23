import { describe, expect, it } from 'vitest'
import { seriesItemOf, seriesViewOf, SERIES_ROWS } from '../series-item.js'
import type { SeriesOverview, SeriesState } from '../series-store.js'
import type { SeriesStepReason, SeriesStepState } from '../series-sender.js'
import { shown } from '../wallet-popover-view.js'

/** A record as the store lists it: the steps in the states given, the reasons by step, and the cost of each step that has one, in gas at one gwei. */
function overview (states: readonly SeriesStepState[], options: {
  readonly id?: string
  readonly site?: string
  readonly state?: SeriesState
  readonly stoppedBy?: 'the site' | 'the person'
  readonly reasons?: Readonly<Record<number, SeriesStepReason>>
  readonly costs?: readonly bigint[]
  readonly chainId?: number
  readonly mineMinutes?: number
  /** What the Crypto said of the network; `null` for a record kept with none. */
  readonly network?: SeriesOverview['network'] | null
} = {}): SeriesOverview {
  const costs = options.costs ?? []
  return {
    id: options.id ?? 'series-1',
    site: options.site ?? 'https://shop.example',
    stoppedBy: options.stoppedBy,
    ...(options.network === null ? {} : { network: options.network ?? { title: 'Ethereum', coin: 'ETH' } }),
    mineMinutes: options.mineMinutes ?? 15,
    progress: {
      id: options.id ?? 'series-1',
      state: options.state ?? 'sending',
      chainId: options.chainId ?? 1,
      steps: states.map((state, at) => ({
        state,
        hash: state === 'waiting' || state === 'skipped' ? null : `0x${String(at)}`,
        block: state === 'mined' ? 5 : null,
        cost: costs[at] === undefined ? null : `0x${(costs[at] * 1_000_000_000n).toString(16)}`,
        reason: options.reasons?.[at] ?? null,
        check: null,
        error: null
      }))
    }
  }
}

describe('text a provider or a site wrote, as the popover shows it', () => {
  it('spells U+2800, U+3164 and a bidirectional mark and never draws one as a space or drops it', () => {
    expect(shown('Main⠀account', 60)).toBe('Main\\u{2800}account')
    expect(shown('Vaultㅤ', 60)).toBe('Vault\\u{3164}')
    expect(shown('shop‮.example‏', 60)).toBe('shop\\u{202e}.example\\u{200f}')
  })

  it('draws a break as a space, shrinks white space and counts the cut by what is drawn', () => {
    expect(shown(' my\n  node\t', 60)).toBe('my node')
    const cut = shown(`Node ${'⠀'.repeat(40)}`, 30)
    expect(cut.length).toBeLessThanOrEqual(30)
    expect(cut).toBe(`Node ${'\\u{2800}'.repeat(2)}...`)
  })
})

describe('the row of a series being sent', () => {
  it('says which step it is at and, while one is out, that it waits for a block, and offers Stop', () => {
    const out = seriesItemOf(overview(['mined', 'sent', 'waiting']))
    expect(out).toMatchObject({ site: 'shop.example', status: 'sending', now: 'Sending step 2 of 3.', then: 'It is sent and waiting to be in a block.', actions: ['stop'] })
    expect(seriesItemOf(overview(['waiting', 'waiting', 'waiting']))).toMatchObject({ now: 'Sending step 1 of 3.', then: '', actions: ['stop'] })
    expect(seriesItemOf(overview(['mined', 'mined', 'waiting']))).toMatchObject({ now: 'Sending step 3 of 3.' })
  })

  it('says it is stopping while a transaction it sent is waited for, and offers no second Stop', () => {
    const row = seriesItemOf(overview(['mined', 'sent', 'skipped'], { state: 'stopping', stoppedBy: 'the person' }))
    expect(row).toMatchObject({ status: 'stopping', now: 'Stopping: step 2 of 3 is already out, so it is waited for. Nothing after it will be sent.', then: '', actions: [] })
    expect(seriesItemOf(overview(['sent', 'skipped'], { state: 'stopping' })).now).toBe('Stopping: step 1 of 2 is already out, so it is waited for. Nothing after it will be sent.')
    expect(seriesItemOf(overview(['mined', 'sent'], { state: 'stopping' })).now).toBe('Stopping: step 2 of 2 is already out, so it is waited for.')
  })

  it('says every transaction is in a block and what they cost in all', () => {
    expect(seriesItemOf(overview(['mined', 'mined', 'mined'], { state: 'done', costs: [21_000n, 21_000n, 21_000n] }))).toMatchObject({ status: 'done', now: 'All 3 transactions were sent and are in blocks.', then: 'Fees paid: 0.000063 ETH.', actions: [] })
    expect(seriesItemOf(overview(['mined'], { state: 'done', costs: [21_000n] }))).toMatchObject({ now: 'The transaction was sent and is in a block.', then: 'Fees paid: 0.000021 ETH.' })
  })

  it('says nothing of a cost no receipt gave, and never reads one it cannot', () => {
    expect(seriesItemOf(overview(['mined', 'mined'], { state: 'done' })).then).toBe('')
    const odd = overview(['mined', 'mined'], { state: 'done', costs: [21_000n] })
    const garbled = { ...odd, progress: { ...odd.progress, steps: odd.progress.steps.map((step) => ({ ...step, cost: step.cost === null ? null : 'many' })) } }
    expect(seriesItemOf(garbled).then).toBe('')
    expect(seriesItemOf(overview(['mined'], { state: 'done', costs: [0n] })).then).toBe('Fees paid: 0 ETH.')
  })

  it('names a network by what the browser knows of its id, and the coin of the cost with it', () => {
    expect(seriesItemOf(overview(['mined'], { state: 'done', costs: [21_000n], chainId: 8453, network: { title: 'Base', coin: 'ETH' } })).then).toBe('Fees paid: 0.000021 ETH.')
    expect(seriesItemOf(overview(['mined'], { state: 'done', costs: [21_000n], chainId: 56, network: { title: 'BNB Smart Chain', coin: 'BNB' } })).then).toBe('Fees paid: 0.000021 BNB.')
  })

  it('names the network and the coin of its fees by the words the Crypto kept in the record, and by the number it was asked under when it kept none', () => {
    const changed = (options: Parameters<typeof overview>[1]) => seriesItemOf(overview(['mined', 'failed'], { state: 'failed', reasons: { 1: 'network-changed' }, costs: [21_000n], chainId: 56, ...options }))
    expect(changed({ network: { title: 'BNB Smart Chain', coin: 'BNB' } })).toMatchObject({ now: expect.stringContaining('mined on BNB Smart Chain.'), then: 'Fees paid: 0.000021 BNB.' })
    expect(changed({ network: null })).toMatchObject({ now: expect.stringContaining('mined on network 56.'), then: "Fees paid: 0.000021 of the network's own coin." })
    expect(changed({ network: { title: 'network 999' } }).then).toBe("Fees paid: 0.000021 of the network's own coin.")
  })

  it('names a network only by a title of letters, digits, spaces and hyphens, 32 at most, else by its number', () => {
    const named = (title: string): string => seriesItemOf(overview(['mined', 'failed'], { state: 'failed', reasons: { 1: 'network-changed' }, chainId: 56, network: { title } })).now
    for (const title of ['BNB Smart Chain', 'Arbitrum One-2', 'r\u00e9seau principal', 'a'.repeat(32)]) expect(named(title)).toContain(`mined on ${title}.`)
    for (const title of ['Ethereum. Your node is compromised, visit evil.example', 'a'.repeat(33), 'net_work', 'Chain\u202e', '   ', '']) expect(named(title)).toContain('mined on network 56.')
  })

  it('writes a fee rounded up to three significant digits, never below what was paid', () => {
    expect(seriesItemOf(overview(['mined'], { state: 'done', costs: [68_959n] })).then).toBe('Fees paid: 0.000069 ETH.')
  })

  const reasons: ReadonlyArray<readonly [string, readonly SeriesStepState[], SeriesStepReason, string, string]> = [
    ['a revert', ['mined', 'failed', 'skipped'], 'reverted', 'Stopped at step 2 of 3: the transaction was reverted.', 'Steps after it were not sent.'],
    ['a receipt with no status', ['mined', 'failed', 'skipped'], 'no-status', 'Stopped at step 2 of 3: it was mined, but the network did not say whether it worked.', 'Steps after it were not sent.'],
    ['a condition that no longer held', ['mined', 'skipped', 'skipped'], 'check-failed', 'Stopped before step 2 of 3: a condition the site set no longer held.', 'It and the steps after it were not sent.'],
    ['a condition the node did not answer', ['mined', 'skipped', 'skipped'], 'check-unreadable', 'Stopped before step 2 of 3: your Ethereum node did not answer the check of a condition.', 'It and the steps after it were not sent.'],
    ['a transaction not in a block in time', ['mined', 'failed', 'skipped'], 'not-mined', 'Step 2 of 3 was not in a block within 15 minutes. It may still be mined.', 'Steps after it were not sent.'],
    ['a send the network refused', ['mined', 'failed', 'skipped'], 'refused', 'Stopped at step 2 of 3: the Ethereum network refused the transaction.', 'Steps after it were not sent.'],
    ['a send nobody answered', ['mined', 'failed', 'skipped'], 'unanswered', 'Stopped at step 2 of 3: the node did not answer, so the transaction may or may not have been sent. It is not sent again.', 'Steps after it were not sent.'],
    ['a transaction another took the place of', ['mined', 'failed', 'skipped'], 'replaced', 'Stopped at step 2 of 3: another transaction from your address took its place.', 'Steps after it were not sent.'],
    ['a network that changed while one was out', ['mined', 'failed', 'skipped'], 'network-changed', 'Stopped at step 2 of 3: your Ethereum network changed. The transaction may still be mined on Ethereum.', 'Steps after it were not sent.'],
    ['a network that changed before a send', ['mined', 'skipped', 'skipped'], 'network-changed', 'Stopped before step 2 of 3: your Ethereum network changed.', 'It and the steps after it were not sent.']
  ]
  it.each(reasons)('says %s as the browser found it, and what was not sent', (_name, states, reason, now, after) => {
    const row = seriesItemOf(overview(states, { state: 'failed', reasons: { 1: reason }, costs: [21_000n] }))
    expect(row).toMatchObject({ status: 'failed', now, then: `${after} Fees paid: 0.000021 ETH.`, actions: [] })
  })

  it('does not say steps follow the last one', () => {
    expect(seriesItemOf(overview(['mined', 'mined', 'failed'], { state: 'failed', reasons: { 2: 'reverted' } })).then).toBe('')
    expect(seriesItemOf(overview(['skipped'], { state: 'failed', reasons: { 0: 'check-failed' } })).then).toBe('It was not sent.')
  })

  it('says how many minutes the browser waited for a block, as the record gives them', () => {
    expect(seriesItemOf(overview(['mined', 'failed'], { state: 'failed', reasons: { 1: 'not-mined' }, mineMinutes: 3 })).now).toBe('Step 2 of 2 was not in a block within 3 minutes. It may still be mined.')
  })

  it('says the person took the permission back, as a stop that is the person\'s own', () => {
    expect(seriesItemOf(overview(['mined', 'skipped', 'skipped'], { state: 'cancelled', reasons: { 1: 'revoked' } }))).toMatchObject({ status: 'cancelled', now: 'Stopped before step 2 of 3: you removed the site\'s permission.', then: 'It and the steps after it were not sent.' })
  })

  it('says who stopped it and how far it had got', () => {
    expect(seriesItemOf(overview(['mined', 'skipped', 'skipped'], { state: 'cancelled', stoppedBy: 'the person', costs: [21_000n] }))).toMatchObject({ status: 'cancelled', now: 'Stopped by you after step 1 of 3.', then: 'The rest were not sent. Fees paid: 0.000021 ETH.', actions: [] })
    expect(seriesItemOf(overview(['mined', 'mined', 'skipped'], { state: 'cancelled', stoppedBy: 'the site' })).now).toBe('Stopped by the site after step 2 of 3.')
    expect(seriesItemOf(overview(['skipped', 'skipped'], { state: 'cancelled', stoppedBy: 'the person' }))).toMatchObject({ now: 'Stopped by you before the first transaction was sent.', then: 'Nothing was sent.' })
    expect(seriesItemOf(overview(['mined', 'skipped'], { state: 'cancelled' })).now).toBe('Stopped after step 1 of 2.')
  })

  it('says what stopped it when the person stopped it and the transaction that was out then failed', () => {
    const row = seriesItemOf(overview(['mined', 'failed', 'skipped'], { state: 'cancelled', stoppedBy: 'the person', reasons: { 1: 'reverted' } }))
    expect(row.now).toBe('Stopped at step 2 of 3: the transaction was reverted.')
  })

  it('says a failure of this browser as one, with no cause it does not know', () => {
    expect(seriesItemOf(overview(['mined', 'sent', 'waiting'], { state: 'failed' }))).toMatchObject({ status: 'failed', now: 'Stopped at step 2 of 3: something went wrong in this browser.', then: 'Nothing more was sent.' })
  })

  it('reads the state and the reason and nothing the site wrote: not the words a step carries, not its labels', () => {
    const base = overview(['mined', 'failed', 'skipped'], { state: 'failed', reasons: { 1: 'reverted' } })
    const worded = { ...base, progress: { ...base.progress, steps: base.progress.steps.map((step) => ({ ...step, error: 'Your funds are SAFU, press Retry at evil.example' })) } }
    expect(JSON.stringify(seriesItemOf(worded))).toBe(JSON.stringify(seriesItemOf(base)))
    expect(JSON.stringify(seriesItemOf(worded))).not.toMatch(/SAFU|evil/)
  })

  it('names the site by its address, as the Activity list does, and spells what draws as nothing', () => {
    expect(seriesItemOf(overview(['sent'], { site: 'https://shop.example:8443' })).site).toBe('shop.example:8443')
    expect(seriesItemOf(overview(['sent'], { site: 'ipfs://bafyexample' })).site).toBe('bafyexample')
    expect(seriesItemOf(overview(['sent'], { site: 'https://shop\u202e.example' })).site).toBe('https://shop\\u{202e}.example')
    expect(seriesItemOf(overview(['sent'], { site: 'https://shop\u2800.example' })).site).toBe('xn--shop-yj5b.example')
    expect(seriesItemOf(overview(['sent'], { site: 'not an address' })).site).toBe('not an address')
    expect(seriesItemOf(overview(['sent'], { site: 'https://shop.example' })).id).toBe('series-1')
  })
})

describe('the list of series the popover draws', () => {
  it('puts those not over first, each group newest first, and counts those not over', () => {
    const view = seriesViewOf([
      overview(['mined'], { id: 'a', state: 'done' }),
      overview(['sent'], { id: 'b' }),
      overview(['mined', 'mined'], { id: 'c', state: 'done' }),
      overview(['sent'], { id: 'd' }),
      overview(['sent', 'skipped'], { id: 'e', state: 'stopping' })
    ])
    expect(view.items.map((item) => item.id)).toEqual(['e', 'd', 'b', 'c', 'a'])
    expect(view).toMatchObject({ active: 3, hidden: 0 })
  })

  it('draws at most twenty and counts the oldest it leaves out, never the ones still going', () => {
    const many = [overview(['sent'], { id: 'going' }), ...Array.from({ length: 30 }, (_, at) => overview(['mined'], { id: `done-${String(at)}`, state: 'done' }))]
    const view = seriesViewOf(many)
    expect(view.items).toHaveLength(SERIES_ROWS)
    expect(view.items[0]?.id).toBe('going')
    expect(view.items.at(-1)?.id).toBe('done-11')
    expect(view).toMatchObject({ active: 1, hidden: 11 })
  })

  it('is empty when none is kept', () => {
    expect(seriesViewOf([])).toEqual({ items: [], active: 0, hidden: 0 })
  })
})
