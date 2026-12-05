import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { describing, NAMESPACE, plain, REGISTRY, resolverOf, SIGNATURES } from '../../integrations/tests/name-call-world.js'
import { ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { MAX_STEP_ROWS } from '../../shell/confirm-sheet/series-body.js'
import type { SeriesBody } from '../../shell/confirm-sheet/series-body.js'
import { createNameCalls, nameCallHashOf } from '../name-call-context.js'
import { claimData, confirming, FIRST, held, HELD_BY, id, nameCallLines, nodeWith, setTextData, UNKNOWN, worldOf } from './name-call-sheet-support.js'
import type { WorldOptions } from './name-call-sheet-support.js'
import { PAYEE, rowOf, sendSeries, seriesOf, transfer } from './series-support.js'
import { SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const PRINCIPAL = integrationPrincipal(ORIGIN, 'demo') ?? ''

const bodyOf = (spec: ConfirmSpec): SeriesBody => {
  if (spec.body.kind !== 'series') throw new Error(`a ${spec.body.kind} body`)
  return spec.body
}

const claim = (label = 'alice', extra: Record<string, unknown> = {}): Record<string, unknown> => ({ to: REGISTRY, data: claimData(label), gas: 100_000, ...extra })
const setText = (label: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ to: REGISTRY, data: setTextData(label, 'url', 'https://new.example'), gas: 100_000, ...extra })

/** The one sheet a series draws, which the person rejects. */
async function sheetOf (fixture: WalletFixture, steps: readonly unknown[]): Promise<ConfirmSpec> {
  fixture.auto.answer = 'reject'
  await sendSeries(fixture, seriesOf(steps)).catch(() => undefined)
  const spec = fixture.sheets[0]?.spec
  if (spec === undefined) throw new Error('no sheet opened')
  return spec
}

const described = (view: SeriesBody['steps'][number] | undefined) => view?.facts.rows.find((row) => row.label === 'Described by')

/** The wallet of a person with no name system installed, whose providers rate the same contract. */
async function bareFixture (): Promise<WalletFixture> {
  const fixture = await walletFixture()
  fixture.scores.set(id(REGISTRY), 3)
  fixture.voices.set(id(REGISTRY), [confirming(FIRST, undefined)])
  return fixture
}

describe('a step of a series to a contract a name system declared', () => {
  it('is read with its name, what the name holds now, and who described the call and who checked it, while the step before it stays as it is', async () => {
    const { fixture } = await worldOf({ holder: HELD_BY })
    const spec = await sheetOf(fixture, [transfer(), claim()])
    const steps = bodyOf(spec).steps
    expect(steps[1]?.facts.headline).toBe('Register alice.demo')
    expect(rowOf(steps[1]?.facts.rows ?? [], 'Name')).toBe('alice.demo')
    expect(rowOf(steps[1]?.facts.rows ?? [], 'Holder now')).toBe(HELD_BY)
    expect(described(steps[1])).toEqual({ label: 'Described by', value: `Demo names, checked by ${FIRST}`, shell: true })
    expect(steps[1]?.facts.chips).toEqual([{ kind: 'caution', text: 'This name already belongs to another address' }])
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call claim-name by demo: now proven, code proven'])
    // The step before it is the step it would be with no name system at all.
    const bare = bodyOf(await sheetOf(await bareFixture(), [transfer(), claim()]))
    expect(steps[0]).toEqual(bare.steps[0])
    expect(steps[1]?.facts.headline).toMatch(/^Register/)
    expect(bare.steps[1]?.facts.headline).toMatch(UNKNOWN)
    // The sheet keeps what the sheet of the call sent alone keeps: the risk of the step, the score, and a sheet that the shell accepts whole, the row among them.
    expect(steps[1]?.risk).toBe(bare.steps[1]?.risk)
    expect(steps[1]?.score).toEqual(bare.steps[1]?.score)
    expect(spec.risk).toBe((await sheetOf(await bareFixture(), [transfer(), claim()])).risk)
    const kept = bodyOf(cleanConfirmSpec(spec)).steps[1]
    expect(kept?.facts.headline).toBe('Register alice.demo')
    expect(kept?.facts.rows.find((row) => row.label === 'Described by')).toEqual({ label: 'Described by', value: `Demo names, checked by ${FIRST}` })
  })

  it('reads each declared step in a series, a record change as well as a claim, and writes one line of the log for each', async () => {
    const { fixture } = await worldOf({ text: 'https://old.example' })
    const body = bodyOf(await sheetOf(fixture, [claim(), setText('alice'), transfer()]))
    expect(body.steps.map((step) => step.facts.headline)).toEqual(['Register alice.demo', 'Change the url record of alice.demo', expect.stringMatching(/0\.1 ETH/)])
    expect(rowOf(body.steps[1]?.facts.rows ?? [], 'Now')).toBe('"https://old.example"')
    expect(rowOf(body.steps[1]?.facts.rows ?? [], 'New')).toBe('"https://new.example"')
    expect(described(body.steps[0])?.value).toBe(`Demo names, checked by ${FIRST}`)
    expect(described(body.steps[1])?.value).toBe(`Demo names, checked by ${FIRST}`)
    expect(described(body.steps[2])).toBeUndefined()
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call claim-name by demo: now proven, code proven', '[wallet] name call set-record by demo: now proven, code proven'])
  })

  it('keeps the row that says who described it, the last row of a step, within the rows the sheet keeps of a step', async () => {
    const { fixture } = await worldOf({ text: 'https://old.example' })
    const spec = await sheetOf(fixture, [setText('alice')])
    const rows = bodyOf(spec).steps[0]?.facts.rows ?? []
    // The shell's own row comes before the integration's words, which are the last lines of the request's box.
    expect(rows.map((row) => row.label).slice(-2)).toEqual(['Described by', 'Other records'])
    expect(rows.length).toBeLessThan(MAX_STEP_ROWS)
    expect(bodyOf(cleanConfirmSpec(spec)).steps[0]?.facts.rows.map((row) => row.label)).toContain('Described by')
  })

  it('is read for the caller that asked for the series and the address that signs it', async () => {
    const callers: string[] = []
    const node = nodeWith({})
    const reads = createNameCalls({ entries: () => seeded(installed(resolverOf([describing(held)]), NAMESPACE)), revoked: () => false, answerer: (_namespace, caller) => { callers.push(caller); return PRINCIPAL }, chain: node.chain })
    const fixture = await walletFixture({ nameCalls: reads })
    fixture.scores.set(id(REGISTRY), 3)
    fixture.voices.set(id(REGISTRY), [confirming(FIRST, nameCallHashOf(describing(held)))])
    const body = bodyOf(await sheetOf(fixture, [claim()]))
    expect(body.steps[0]?.facts.headline).toBe('Register alice.demo')
    expect(callers).toEqual([SITE])
    expect(node.asked.every((read) => read.options.onBehalfOf === SITE)).toBe(true)
  })
})

describe('a step of a series that is read as it is today, and what the log says', () => {
  const todays = async (over: WorldOptions, steps: readonly unknown[] = [transfer(), claim()]) => {
    const { fixture } = await worldOf(over)
    const body = bodyOf(await sheetOf(fixture, steps))
    expect(body.steps[1]?.facts.headline).toMatch(UNKNOWN)
    expect(described(body.steps[1])).toBeUndefined()
    const bare = bodyOf(await sheetOf(await bareFixture(), steps))
    expect(body.steps[0]).toEqual(bare.steps[0])
    return { fixture, body, bare }
  }

  it('draws the unknown call and says unconfirmed for a declaration no provider lists, and draws the same step as a wallet with no name system', async () => {
    const { fixture, body, bare } = await todays({ providers: () => [] })
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call not read: unconfirmed'])
    expect(body.steps[1]).toEqual(bare.steps[1])
  })

  it('does not read a declared step of a series that sends coin, and leaves the other declared step read', async () => {
    const { fixture } = await worldOf({})
    const body = bodyOf(await sheetOf(fixture, [claim('alice', { value: '0x16345785d8a0000' }), claim('bob')]))
    expect(body.steps[0]?.facts.headline).toMatch(UNKNOWN)
    expect(body.steps[1]?.facts.headline).toBe('Register bob.demo')
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call not read: value-sent', '[wallet] name call claim-name by demo: now proven, code proven'])
  })

  it('does not read a step to a contract no declaration names, and says nothing of it', async () => {
    const { fixture } = await worldOf({})
    const body = bodyOf(await sheetOf(fixture, [{ to: PAYEE, data: claimData('alice'), gas: 100_000 }]))
    expect(body.steps[0]?.facts.headline).toMatch(UNKNOWN)
    expect(nameCallLines(fixture)).toEqual([])
  })
})

describe('a step of a series to a declared contract whose code is not the code that was checked', () => {
  const changed = plain(SIGNATURES, [0x60, 0x01, 0x50])

  it('is the unknown call with a danger chip, and says code-changed, while the other steps are read as they would be', async () => {
    const { fixture } = await worldOf({ world: { [REGISTRY]: changed } })
    const spec = await sheetOf(fixture, [transfer(), claim()])
    const steps = bodyOf(spec).steps
    expect(steps[1]?.facts.headline).toMatch(UNKNOWN)
    expect(steps[1]?.facts.chips).toEqual([{ kind: 'danger', text: 'This contract changed since it was checked: effect unknown' }])
    expect(described(steps[1])).toBeUndefined()
    expect(steps[0]?.facts.chips).toEqual([])
    expect(bodyOf(cleanConfirmSpec(spec)).steps[1]?.facts.chips[0]?.kind).toBe('danger')
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call not read: code-changed'])
  })
})

describe('the wait for the node over a series', () => {
  it('is one wait for all the declared steps together, and then every step is drawn as it is today', async () => {
    const deadlineMs = 500
    const steps = 4
    const { fixture } = await worldOf({ silent: true, deadlineMs })
    const began = Date.now()
    const body = bodyOf(await sheetOf(fixture, Array.from({ length: steps }, (_, at) => claim(`alice${String(at)}`))))
    // Four reads one after another would take four deadlines; together they take about one.
    expect(Date.now() - began).toBeLessThan(deadlineMs * (steps - 1) + 500)
    expect(body.steps.map((step) => step.facts.headline).every((headline) => UNKNOWN.test(headline))).toBe(true)
    expect(nameCallLines(fixture)).toEqual(Array.from({ length: steps }, () => '[wallet] name call not read: code-unread'))
  })
})
