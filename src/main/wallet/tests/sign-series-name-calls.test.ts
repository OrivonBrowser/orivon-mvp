// A series with steps to a contract a name system declared: each step is read by the installed Crypto as the same call sent alone is, told what the wallet knows of the
// declaration, and drawn as the Crypto's words; the other steps and the sheet's risk and score are what they are with no name system.
import { describe, expect, it } from 'vitest'
import { claimData, HELD_BY, plain as deployedPlain, REGISTRY, setTextData, SIGNATURES } from '../../../packages/wallet/eth/told/tests/world.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { MAX_STEP_ROWS } from '../../shell/confirm-sheet/series-body.js'
import type { SeriesBody } from '../../shell/confirm-sheet/series-body.js'
import { FIXTURE_CRYPTO_NAME } from './one-path-support.js'
import { PAYEE, rowOf, sendSeries, seriesOf, transfer } from './series-support.js'
import { confirming, FIRST, nameCallLines, toldWorld, UNKNOWN } from './told-world-support.js'
import type { ToldWorldOptions } from './told-world-support.js'
import { SITE } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const bodyOf = (spec: ConfirmSpec): SeriesBody => {
  if (spec.body.kind !== 'series') throw new Error(`a ${spec.body.kind} body`)
  return spec.body
}

const claim = (label = 'alice', extra: Record<string, unknown> = {}): Record<string, unknown> => ({ to: REGISTRY, data: claimData(label), gas: 100_000, ...extra })
const setText = (label: string): Record<string, unknown> => ({ to: REGISTRY, data: setTextData(label, 'url', 'https://new.example'), gas: 100_000 })
const bare = async (): Promise<WalletFixture> => (await toldWorld({ entries: [], providers: () => [confirming(FIRST, undefined)] })).fixture

/** The one sheet a series draws, which the person rejects. */
async function sheetOf (fixture: WalletFixture, steps: readonly unknown[]): Promise<ConfirmSpec> {
  fixture.auto.answer = 'reject'
  await sendSeries(fixture, seriesOf(steps)).catch(() => undefined)
  const spec = fixture.sheets[0]?.spec
  if (spec === undefined) throw new Error('no sheet opened')
  return spec
}

const described = (view: SeriesBody['steps'][number] | undefined) => view?.facts.rows.find((row) => row.label === 'Described by')
const line = (words: string): string => `[sheet-words] ${FIXTURE_CRYPTO_NAME}: name call ${words}`

describe('a step of a series to a contract a name system declared', () => {
  it('is read with its name and who described and checked the call, while the step before it, the risks and the scores stay as they are', async () => {
    const { fixture } = await toldWorld({ holder: HELD_BY })
    const spec = await sheetOf(fixture, [transfer(), claim()])
    const steps = bodyOf(spec).steps
    expect(steps[1]?.facts.headline).toBe('Register alice.demo')
    expect(rowOf(steps[1]?.facts.rows ?? [], 'Name')).toBe('alice.demo')
    expect(rowOf(steps[1]?.facts.rows ?? [], 'Holder now')).toBe(HELD_BY)
    expect(described(steps[1])).toEqual({ label: 'Described by', value: `Demo names, checked by ${FIRST}`, payload: true })
    expect(steps[1]?.facts.chips).toEqual([{ kind: 'caution', text: 'This name already belongs to another address', quoted: true }])
    expect(nameCallLines(fixture)).toEqual([line('claim-name read, code proven, by demo')])
    const without = await sheetOf(await bare(), [transfer(), claim()])
    const todays = bodyOf(without).steps
    expect(todays[1]?.facts.headline).toMatch(UNKNOWN)
    expect(steps[0]).toEqual(todays[0])
    expect(steps[1]?.risk).toBe(todays[1]?.risk)
    expect(steps[1]?.score).toEqual(todays[1]?.score)
    expect(spec.risk).toBe(without.risk)
    const kept = bodyOf(cleanConfirmSpec(spec)).steps[1]
    expect(kept?.facts.headline).toBe('Register alice.demo')
    expect(rowOf(kept?.facts.rows ?? [], 'Described by')).toBe(`Demo names, checked by ${FIRST}`)
  })

  it('reads each declared step, a record change as well as a claim, keeps who described it within a step\'s rows, and logs one line for each', async () => {
    const { fixture } = await toldWorld({ text: 'https://old.example' })
    const spec = await sheetOf(fixture, [claim(), setText('alice'), transfer()])
    const { steps } = bodyOf(spec)
    expect(steps.map((step) => step.facts.headline)).toEqual(['Register alice.demo', 'Change the url record of alice.demo', expect.stringMatching(/0\.1 ETH/)])
    expect(rowOf(steps[1]?.facts.rows ?? [], 'Now')).toBe('"https://old.example"')
    expect(rowOf(steps[1]?.facts.rows ?? [], 'New')).toBe('"https://new.example"')
    expect(described(steps[2])).toBeUndefined()
    expect((steps[1]?.facts.rows ?? []).length).toBeLessThanOrEqual(MAX_STEP_ROWS)
    expect(bodyOf(cleanConfirmSpec(spec)).steps[1]?.facts.rows.map((row) => row.label)).toContain('Described by')
    expect(nameCallLines(fixture).sort()).toEqual([line('claim-name read, code proven, by demo'), line('set-record read, code proven, by demo')])
  })

  it('asks who answers for the caller that asked for the series', async () => {
    const { fixture, callers } = await toldWorld()
    expect(bodyOf(await sheetOf(fixture, [claim()])).steps[0]?.facts.headline).toBe('Register alice.demo')
    expect(callers).toEqual([SITE])
  })
})

describe('a step of a series that is read as any call, and what the log says', () => {
  const todays = async (over: ToldWorldOptions, steps: readonly unknown[] = [transfer(), claim()]) => {
    const { fixture } = await toldWorld(over)
    const body = bodyOf(await sheetOf(fixture, steps))
    expect(body.steps[1]?.facts.headline).toMatch(UNKNOWN)
    expect(described(body.steps[1])).toBeUndefined()
    return { fixture, body, bare: bodyOf(await sheetOf(await bare(), steps)) }
  }

  it('draws the unknown call and says unconfirmed for a declaration no provider lists', async () => {
    const { fixture, body, bare: without } = await todays({ providers: () => [] })
    expect(nameCallLines(fixture)).toEqual([line('not read: unconfirmed')])
    expect(body.steps[1]?.facts).toEqual(without.steps[1]?.facts)
  })

  it('does not read a declared step that sends coin, and leaves the other declared step read', async () => {
    const { fixture } = await toldWorld()
    const body = bodyOf(await sheetOf(fixture, [claim('alice', { value: '0x16345785d8a0000' }), claim('bob')]))
    expect(body.steps[0]?.facts.headline).toMatch(UNKNOWN)
    expect(body.steps[1]?.facts.headline).toBe('Register bob.demo')
    expect(nameCallLines(fixture).sort()).toEqual([line('claim-name read, code proven, by demo'), line('not read: value-sent')])
  })

  it('does not read a step to a contract no declaration names, and says nothing of it', async () => {
    const { fixture } = await toldWorld()
    const body = bodyOf(await sheetOf(fixture, [{ to: PAYEE, data: claimData('alice'), gas: 100_000 }]))
    expect(body.steps[0]?.facts.headline).toMatch(UNKNOWN)
    expect(nameCallLines(fixture)).toEqual([])
  })

  it('is the unknown call with a danger chip for a contract whose code is not the checked code, the other steps as they would be', async () => {
    const { fixture } = await toldWorld({ world: { [REGISTRY]: deployedPlain(SIGNATURES, [0x60, 0x01, 0x50]) } })
    const spec = await sheetOf(fixture, [transfer(), claim()])
    const { steps } = bodyOf(spec)
    expect(steps[1]?.facts.headline).toMatch(UNKNOWN)
    expect(steps[1]?.facts.chips).toEqual([{ kind: 'danger', text: 'This contract changed since it was checked: effect unknown', quoted: true }])
    expect(described(steps[1])).toBeUndefined()
    expect(steps[0]?.facts.chips).toEqual([])
    expect(bodyOf(cleanConfirmSpec(spec)).steps[1]?.facts.chips[0]?.kind).toBe('danger')
    expect(nameCallLines(fixture)).toEqual([line('not read: code-changed')])
  })
})

describe('the wait for the node over a series', () => {
  // The Crypto waits 5 s for a node that never answers; four steps read one after another would take four of those.
  it('is one wait for all the declared steps together, and then every step is drawn as the unknown call', async () => {
    const { fixture } = await toldWorld({ silent: true })
    const began = Date.now()
    const body = bodyOf(await sheetOf(fixture, Array.from({ length: 4 }, (_, at) => claim(`alice${String(at)}`))))
    expect(Date.now() - began).toBeLessThan(10_000)
    expect(body.steps.every((step) => UNKNOWN.test(step.facts.headline))).toBe(true)
    expect(nameCallLines(fixture)).toEqual(Array.from({ length: 4 }, () => line('not read: code-unread')))
  }, 30_000)
})
