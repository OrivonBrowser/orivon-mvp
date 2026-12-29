// The contracts a later leg may be signed for are the ones it was scored by when the person confirmed the payment. Hours may pass before its turn, its quote ends and a relaunch forgets
// every quote: a facilitator that names others by then is refused, whatever else its answer keeps, and what the leg before delivered stays in the person's wallet.
import { describe, expect, it } from 'vitest'
import { checkQuotedLeg } from '../../../payments/check-quote.js'
import { ethereumAsset } from '../../../payments/assets.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { Leg } from '../../../payments/types.js'
import { ATTACKER, channelRig, CONTRACT, DAI, DAI_INPUT, preparedFor, quoteFor, ROW } from '../executors/tests/channel-rig.js'
import type { ChannelRig } from '../executors/tests/channel-rig.js'
import { fileText, readFile } from '../in-progress-model.js'
import type { StoredPayment } from '../in-progress-model.js'
import { prepareLater } from '../prepare-later.js'
import { closes, fakeExecutor, heldOf, legOf, NOW, PAYEE, paymentOf, planOf, storedLeg } from './payments-fixture.js'
import { rig } from './runner-rig.js'

const DAI_ASSET = ethereumAsset('mainnet', 'DAI')
const signal = new AbortController().signal

/** A facilitator's page that sells USDC for DAI, naming `contracts` and asking for signatures to `target`. */
function page (contracts: readonly string[] = [DAI, CONTRACT], over: { target?: string, expiresAt?: number } = {}): ChannelRig {
  const r = channelRig()
  r.world.from = 'DAI'
  answers(r, contracts, over)
  return r
}

function answers (r: ChannelRig, contracts: readonly string[], over: { target?: string, expiresAt?: number } = {}): void {
  r.world.quote = () => [quoteFor('DAI', { contracts, ...over })]
  if (over.target !== undefined) r.world.prepare = () => ({ ...preparedFor('DAI'), target: over.target, steps: signedTo(over.target as string) })
}

/** The two signatures of the swap, the approval and the call, moved to another contract. */
const signedTo = (contract: string): unknown => JSON.parse(JSON.stringify(preparedFor('DAI')['steps']).replaceAll(CONTRACT.slice(2), contract.slice(2)))

/** The swap as the person confirmed it, scored 4. */
async function confirmed (r: ChannelRig): Promise<Leg> {
  const request = r.request('DAI')
  const checked = checkQuotedLeg((await r.facilitator.quote(request))[0], request, r.facilitator, NOW, { maxQuoteLifetimeMs: 300_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return { ...checked.leg, score: 4 }
}

/** A payment whose first leg delivered the DAI the swap takes in. */
const delivered = (later: Leg): StoredPayment => paymentOf({
  legs: [
    storedLeg({ leg: legOf(false, 'fake', { to: DAI_ASSET, output: DAI_INPUT }), state: 'done', held: heldOf({ phase: 'done', delivered: DAI_INPUT.toString() }) }),
    { leg: later, destination: PAYEE, state: 'quoted', since: NOW }
  ]
})

/** The payment as the next launch reads it from the file; `drop` takes the contracts out of it, as an earlier version left them out. */
function relaunched (payment: StoredPayment, drop = false): StoredPayment {
  const text = fileText([payment])
  const written = JSON.parse(text) as { payments: { legs: { leg: Record<string, unknown> }[] }[] }
  if (drop) for (const { leg } of written.payments[0]?.legs ?? []) delete leg['contracts']
  const [read] = readFile(drop ? JSON.stringify(written) : text, new Set(['fake'])).payments
  if (read === undefined) throw new Error('the payment was not read back')
  return read
}

async function prepare (r: ChannelRig, payment: StoredPayment, now = NOW) {
  const logs: string[] = []
  r.world.now = now
  r.world.calls.length = 0
  const answer = await prepareLater({ facilitatorFor: (id) => id === ROW.id ? r.facilitator : undefined, rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }), now: () => now, log: (message) => { logs.push(message) } }, payment, 1, signal)
  return { answer, logs, asked: r.world.calls.filter(({ fn }) => fn === 'prepare').length }
}

const GONE = { ok: false, reason: 'quote-unavailable', retry: true }

describe('the contracts of a later leg', () => {
  it('are held through a new quote: one that names another contract is refused before the facilitator is told where the payment goes', async () => {
    const r = page()
    const payment = delivered(await confirmed(r))
    const later = NOW + 600_000
    answers(r, [DAI, ATTACKER], { target: ATTACKER, expiresAt: later + 60_000 })
    const { answer, logs, asked } = await prepare(r, payment, later)
    expect(answer).toEqual(GONE)
    expect(asked).toBe(0)
    expect(logs).toEqual([expect.stringMatching(/^\[payments\] payment a1b2c3d4e5f60718: step 2 .*other contracts/)])
  })

  it('are held through a relaunch inside the quote: one that adds a contract is refused, though its amounts and its target are the ones that were shown', async () => {
    const payment = relaunched(delivered(await confirmed(page())))
    const next = page([DAI, CONTRACT, ATTACKER])
    next.world.prepare = () => ({ ...preparedFor('DAI'), target: ATTACKER, steps: signedTo(ATTACKER) })
    const { answer, asked } = await prepare(next, payment)
    expect(answer).toEqual(GONE)
    expect(asked).toBe(0)
  })

  it('let the leg go on, at its score, with a new quote or after a relaunch that names the same ones in any order', async () => {
    const r = page()
    const payment = delivered(await confirmed(r))
    const later = NOW + 600_000
    answers(r, [CONTRACT, DAI], { expiresAt: later + 60_000 })
    expect((await prepare(r, payment, later)).answer).toMatchObject({ ok: true, leg: { score: 4 }, prepared: { target: CONTRACT } })
    expect((await prepare(page([CONTRACT, DAI]), relaunched(payment))).answer).toMatchObject({ ok: true, leg: { score: 4 }, prepared: { target: CONTRACT } })
  })

  it('are taken from the first quote of the answer that names them, when the facilitator offers more than one', async () => {
    const r = page()
    const payment = delivered(await confirmed(r))
    const later = NOW + 600_000
    r.world.quote = () => [quoteFor('DAI', { contracts: [DAI, ATTACKER], target: ATTACKER, expiresAt: later + 60_000 }), quoteFor('DAI', { expiresAt: later + 60_000 })]
    expect((await prepare(r, payment, later)).answer).toMatchObject({ ok: true, leg: { score: 4, target: CONTRACT } })
  })

  it('are not known for a record of an earlier version, whose leg goes on as one nobody rated', async () => {
    const payment = relaunched(delivered(await confirmed(page())), true)
    expect(payment.legs[1]?.leg).toMatchObject({ score: 4 })
    expect((await prepare(page(), payment)).answer).toMatchObject({ ok: true, leg: { score: 'not-rated' } })
    const later = NOW + 600_000
    expect((await prepare(page([DAI, CONTRACT], { expiresAt: later + 60_000 }), payment, later)).answer).toMatchObject({ ok: true, leg: { score: 'not-rated', contracts: [DAI, CONTRACT] } })
  })
})

describe('a payment whose facilitator names other contracts after a relaunch', () => {
  it('ends unsigned as one whose next price could not be read, and says what the first leg delivered is in the wallet', async () => {
    const before = page()
    const later = await confirmed(before)
    const first = rig({ executors: [fakeExecutor('fake', { delivered: DAI_INPUT.toString() }), fakeExecutor(ROW.id, { start: closes })], facilitator: before.facilitator as never })
    first.runner.begin(planOf([legOf(false, 'fake', { to: DAI_ASSET, output: DAI_INPUT }), later]))
    await first.runner.settled()
    first.runner.stop()
    const executor = fakeExecutor(ROW.id)
    const logs: string[] = []
    const second = rig({ dir: first.dir, executors: [fakeExecutor(), executor], facilitator: page([DAI, CONTRACT, ATTACKER]).facilitator as never, logs })
    second.runner.resume()
    await second.runner.settled()
    expect(executor.started).toEqual([])
    expect(second.runner.problems()).toMatchObject([{ reason: 'quote-unavailable' }])
    expect(second.runner.view().items[0]?.now).toMatch(/price of the next step could not be read/)
    expect(logs.join('\n')).toMatch(/other contracts/)
  })
})
