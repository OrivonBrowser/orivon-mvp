// A leg that failed because its lockup was not on the chain, and a Bitcoin send the network did not show, are kept: the first is watched at every start and once an hour
// and goes on to its refund when the coins appear, and both are named by the panel and the problem list until the person dismisses them.
import { describe, expect, it } from 'vitest'
import { endedAs, LegError, MAY_ARRIVE_FAILURE, NOT_SENT_FAILURE, SUPERSEDED_FAILURE, WATCH_INTERVAL_MS } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import { bitcoinHeld, ID, launch, paymentWith, TXID, unresolvedHeld, watchedHeld } from './runner-launch.js'

const moved = (state: LegState, phase: LegState['phase'] = 'refund-pending'): LegState => { const { failure: _gone, ending: _end, ...rest } = state; return { ...rest, phase } }

describe('the watch of a lockup that was given up, driven by the runner', () => {
  it('watches at the start of the launch and again every WATCH_INTERVAL_MS, however many hours pass', async () => {
    const { runner, executor, pending, hour } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    expect(executor.watched).toHaveLength(1)
    expect(pending().map((timer) => timer.ms)).toEqual([WATCH_INTERVAL_MS])
    for (let at = 2; at <= 5; at++) {
      await hour()
      expect(executor.watched).toHaveLength(at)
    }
    expect(pending().map((timer) => timer.ms)).toEqual([WATCH_INTERVAL_MS])
  })

  it('goes on to the refund when the watch finds the coins, runs it once, and watches that leg no more', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(watchedHeld())], { watch: (state, call) => call === 1 ? moved(state) : state, refund: (state) => ({ ...state, phase: 'refunded' }) })
    runner.resume()
    await runner.settled()
    expect(executor.refunds).toHaveLength(1)
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'refunded' })
    expect(file().payments[0]?.legs[0]?.stop).toBeUndefined()
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(executor.refunds).toHaveLength(1)
  })

  it('asks the refund of each of two watched swaps once, whatever the number of hours that pass', async () => {
    const second = { ...paymentWith(watchedHeld()), id: '00000000000000a2' }
    const { runner, executor, hour } = launch([paymentWith(watchedHeld()), second], { watch: (state) => moved(state), refund: () => { throw new LegError('declined', 'no') } })
    runner.resume()
    await runner.settled()
    await hour()
    await hour()
    expect(executor.watched).toHaveLength(2)
    expect(executor.refunds).toHaveLength(2)
  })

  it('does not ask a refund the person declined again by a later hour, nor read the lockup for it again, until the person asks from the panel', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(watchedHeld())], { watch: (state) => moved(state), refund: () => { throw new LegError('declined', 'no') } })
    runner.resume()
    await runner.settled()
    expect(executor.refunds).toHaveLength(1)
    expect(file().payments[0]?.legs[0]?.state).toBe('refund-pending')
    await hour()
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(executor.refunds).toHaveLength(1)
    // The refund is asked again from the panel, by the person, and only then.
    expect(runner.askAgain(ID)).toBe(true)
    await runner.settled()
    expect(executor.refunds).toHaveLength(2)
    expect(executor.watched).toHaveLength(1)
  })

  it('ends the payment paid, leaving no record, when the watch finds the service claimed the coins', async () => {
    const { runner, file } = launch([paymentWith(watchedHeld())], { watch: (state) => ({ ...state, phase: 'done', delivered: '100000' }) })
    runner.resume()
    await runner.settled()
    expect(file().payments).toEqual([])
    expect(runner.view().items).toEqual([])
  })

  it.each([
    ['lockup-spent-elsewhere' as const, /neither the service's claim nor your refund/, 'lockup-spent-elsewhere'],
    ['lockup-refunded' as const, /took the coins sent to the swap at .* back to your wallet/, 'lockup-refunded'],
    ['watch-ended' as const, /no longer reads the chain for its coins/, 'watch-ended'],
    ['swap-settled' as const, /settled in Orivon's records, so Orivon no longer reads the chain for its coins/, 'swap-settled'],
    ['superseded' as const, /spent by another payment of yours that a block holds/, 'superseded']
  ])('keeps the leg failed as %s, with its own words and problem reason, and no longer watches it', async (ending, words, reason) => {
    const { runner, executor, hour, file, logs } = launch([paymentWith(watchedHeld())], { watch: (state) => endedAs(state, ending) })
    runner.resume()
    await runner.settled()
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'failed', held: { ending } })
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(runner.problems()).toMatchObject([{ reason }])
    expect(runner.view().items[0]?.now).toMatch(words)
    expect(runner.view().items[0]?.now).not.toMatch(/keeps watching/)
    expect(runner.view().items[0]?.now).not.toMatch(/the network did not carry a step/)
    // Each end that is over tells the person what to do: dismiss the note, and where to look.
    expect(runner.view().items[0]?.ifItStops).toMatch(/Dismiss|dismiss|Your funds are back|nothing is locked|Nothing was taken/)
    expect(logs.join('\n')).not.toMatch(/keeps watching/)
  })

  it('tells the executor of a leg the watch reopened, and of one it ended after a refund took its coins back, so that the coins they spent are known to be spent', async () => {
    const reopened = launch([paymentWith(watchedHeld())], { watch: (state) => moved(state), refund: () => { throw new LegError('declined', 'no') } })
    reopened.runner.resume()
    await reopened.runner.settled()
    expect(reopened.executor.adopted.at(-1)).toMatchObject({ phase: 'refund-pending' })
    expect(reopened.executor.adopted).toHaveLength(2)
    const refunded = launch([paymentWith(watchedHeld())], { watch: (state) => endedAs(state, 'lockup-refunded') })
    refunded.runner.resume()
    await refunded.runner.settled()
    expect(refunded.executor.adopted.at(-1)).toMatchObject({ phase: 'failed', ending: 'lockup-refunded' })
    expect(refunded.executor.adopted).toHaveLength(2)
  })

  it('does not watch a failed leg that was not given up as a watched lockup', async () => {
    const other = bitcoinHeld({ failure: 'the network did not accept the payment' })
    const { runner, executor } = launch([paymentWith(other)], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    expect(executor.watched).toEqual([])
  })

  it('ends the watch when the person dismisses the payment, and the hour that follows reads nothing', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    expect(runner.dismiss(ID)).toBe(true)
    expect(file().payments).toEqual([])
    await hour()
    expect(executor.watched).toHaveLength(1)
    expect(executor.released).toHaveLength(1)
  })

  it.each([
    ['a send a node now shows', 'confirming', 'dismissed while a step found its send shown'],
    ['a swap that is paid', 'done', 'dismissed while a step found its send shown'],
    ['a lockup whose refund is due', 'refund-pending', 'dismissed while a step found its refund due']
  ] as const)('says in the log that a read of the chain which outlasted the Dismiss found %s, and acts on nothing', async (_name, phase, words) => {
    const { runner, executor, logs, file } = launch([paymentWith(watchedHeld())], {})
    let open: () => void = () => {}
    const answer = new Promise<void>((resolve) => { open = resolve })
    let reach: () => void = () => {}
    const reached = new Promise<void>((resolve) => { reach = resolve })
    executor.watch = async (state) => { reach(); await answer; return moved(state, phase) }
    runner.resume()
    await reached
    const adopted = executor.adopted.length
    expect(runner.dismiss(ID)).toBe(true)
    open()
    await runner.settled()
    expect(logs).toContain(`[payments] payment ${ID}: ${words}`)
    expect(file().payments).toEqual([])
    expect(executor.refunds).toEqual([])
    expect(executor.adopted).toHaveLength(adopted)
  })

  it('logs nothing of the kind when the read of the chain that outlasted the Dismiss found nothing new', async () => {
    const { runner, executor, logs } = launch([paymentWith(watchedHeld())], {})
    let open: () => void = () => {}
    const answer = new Promise<void>((resolve) => { open = resolve })
    let reach: () => void = () => {}
    const reached = new Promise<void>((resolve) => { reach = resolve })
    executor.watch = async (state) => { reach(); await answer; return state }
    runner.resume()
    await reached
    expect(runner.dismiss(ID)).toBe(true)
    open()
    await runner.settled()
    expect(logs.filter((line) => /dismissed while a step/.test(line))).toEqual([])
  })

  it('stops the hour\'s timer with the runner, and watches nothing after it', async () => {
    const { runner, executor, pending } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    runner.stop()
    expect(pending()).toEqual([])
    expect(executor.watched).toHaveLength(1)
  })

  it('names the watched swap in the panel and the problem list, and says nothing hourly in the report\'s log', async () => {
    const { runner, logs } = launch([paymentWith(watchedHeld())], { watch: (state) => state })
    runner.resume()
    await runner.settled()
    const item = runner.view().items[0]
    expect(item?.now).toContain('bc1pswapaddr')
    expect(item?.now).toMatch(/keeps watching/)
    expect(item?.ifItStops).toMatch(/Dismissing this ends the watch: coins that appear later are not taken back/)
    expect(runner.problems()).toMatchObject([{ paymentId: ID, reason: 'watched-swap' }])
    expect(logs.join('\n')).not.toMatch(/keeps watching/)
  })
})

describe('a Bitcoin send the network did not show for three days, kept by the runner', () => {
  it('is told to the executor at the start of the launch, named in the panel, the problem list and the log, and let go when dismissed', async () => {
    const { runner, executor, logs } = launch([paymentWith(unresolvedHeld())])
    runner.resume()
    await runner.settled()
    expect(executor.adopted.map((state) => state.failure)).toEqual([MAY_ARRIVE_FAILURE])
    const item = runner.view().items[0]
    expect(item?.now).toContain(TXID.slice(0, 10))
    expect(item?.now).toMatch(/may still arrive, and if it does it is this payment/)
    expect(item?.ifItStops).toMatch(/spends the same coins/)
    expect(runner.problems()).toMatchObject([{ paymentId: ID, reason: 'may-arrive' }])
    expect(logs.join('\n')).toContain(`payment ${ID} holds a Bitcoin send that the network did not show for three days`)
    expect(runner.dismiss(ID)).toBe(true)
    expect(executor.released.map((state) => state.txid)).toEqual([TXID])
  })

  it('is read at the start of the launch and every hour like a watched swap, and goes on confirming when a node shows it', async () => {
    const { runner, executor, hour, file } = launch([paymentWith(unresolvedHeld())], { watch: (state, call) => call < 3 ? state : moved(state, 'confirming') })
    runner.resume()
    await runner.settled()
    expect(executor.watched).toHaveLength(1)
    await hour()
    expect(executor.watched).toHaveLength(2)
    expect(file().payments[0]?.legs[0]).toMatchObject({ state: 'failed', held: { ending: 'may-arrive' } })
    await hour()
    expect(executor.watched).toHaveLength(3)
    // The leg is no longer failed: its own steps carry it to the end, and a payment that is paid leaves no record.
    expect(executor.advanced.map((state) => state.phase)).toEqual(['confirming'])
    expect(file().payments).toEqual([])
    await hour()
    expect(executor.watched).toHaveLength(3)
  })

  it('reads a record that was written with the old words of the end as the end they stood for', async () => {
    const old = bitcoinHeld({ failure: MAY_ARRIVE_FAILURE })
    const { runner, executor } = launch([paymentWith(old)])
    runner.resume()
    await runner.settled()
    expect(executor.adopted.map((state) => state.ending)).toEqual(['may-arrive'])
    expect(runner.problems()).toMatchObject([{ paymentId: ID, reason: 'may-arrive' }])
  })
})

describe('the Bitcoin sends in the file at the start of a launch', () => {
  it('are all told to the executor, those that ended included, so that no send of an earlier launch is believed as the spender of a coin its leg never had', async () => {
    const superseded = bitcoinHeld({ failure: SUPERSEDED_FAILURE, ending: 'superseded' })
    const neverSent = bitcoinHeld({ failure: NOT_SENT_FAILURE, txid: 'ef'.repeat(32) })
    const ether = { ...paymentWith(bitcoinHeld({ failure: 'the network did not accept the payment', network: 'ethereum', txid: `0x${'ab'.repeat(32)}` })), id: '00000000000000a3' }
    const { runner, executor } = launch([paymentWith(superseded), { ...paymentWith(neverSent), id: '00000000000000a2' }, ether])
    runner.resume()
    await runner.settled()
    expect(executor.adopted.map((state) => state.txid).sort()).toEqual([TXID, 'ef'.repeat(32)].sort())
  })
})
