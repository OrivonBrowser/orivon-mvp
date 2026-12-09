import { describe, expect, it } from 'vitest'
import { YesBook } from '../../../announce/yes-book.js'
import type { PublishVerdict } from '../../../publish-scan/gate.js'
import type { QuestionResult, QuestionSpec } from '../../../shell/question/question-spec.js'
import type { ConfirmedCall } from '../../../../standards/registry.js'
import type { ConfirmEachCallAsk } from '../../router-types.js'
import { createConfirmGate } from '../confirm-gate.js'
import { ALLOW, NOT_NOW } from '../confirm-sheet.js'
import { MAX_VERDICT_PATHS, MAX_VERDICT_PATH, refusalAnswer } from '../refusal-answer.js'

const SITE = 'https://alpha.eth'
const AGENT = 'integration:https://agent.eth#agent'

const CONFIRMED: ConfirmedCall = {
  moduleCode: 'FIXTURE_PUBLISH_0_1',
  title: 'Fixture publishing',
  group: 'publish',
  words: 'Publish files from this computer',
  learns: 'which folders the site announces',
  privacy: 'that this computer serves these files',
  risk: 6,
  address: 'bafy-folder-one',
  scan: true,
  refusal: { verdicts: ['ok', 'exclude', 'ask-agent', 'dismissed', 'declined', 'unscanned'], fields: ['verdict', 'blocks', 'paths', 'kinds', 'reason'], reasons: ['invalid', 'not-kept', 'unavailable', 'cancelled'] }
}

const YES: QuestionResult = { response: ALLOW, checkboxChecked: false, clicked: true }
const NO: QuestionResult = { response: NOT_NOW, checkboxChecked: false, clicked: true }

function request (change: Partial<ConfirmEachCallAsk> = {}, confirmed: Partial<ConfirmedCall> = {}): ConfirmEachCallAsk {
  return { confirmed: { ...CONFIRMED, ...confirmed }, fn: 'provide', caller: SITE, sender: 7, signal: new AbortController().signal, ...change }
}

function world (verdict: PublishVerdict | Error, reply: QuestionResult = YES, answeredByMode?: (party: string, question: string) => boolean) {
  const yes = new YesBook()
  const sheets: QuestionSpec[] = []
  const gate = createConfirmGate({
    yes,
    checkSource: async () => { throw new Error('this test reads no source') },
    check: async () => { if (verdict instanceof Error) throw verdict; return verdict },
    ask: async (_sender, spec) => { sheets.push(spec); return reply },
    originOf: (principal) => principal.startsWith('https://') ? principal : undefined,
    ...(answeredByMode === undefined ? {} : { answeredByMode: answeredByMode as never })
  })
  return { gate, yes, sheets }
}

const CLEAN: PublishVerdict = { ok: true, via: 'clean', warnings: [] }

describe('a refusal a function says as a verdict', () => {
  it('answers a check that named paths to leave out with the paths', async () => {
    const { gate, sheets } = world({ ok: false, answer: 'exclude', findings: [], exclude: ['.env', 'a/b.key'] })
    await expect(gate(request())).resolves.toEqual({ answer: { verdict: 'exclude', paths: ['.env', 'a/b.key'] } })
    expect(sheets).toHaveLength(0)
  })

  it('answers a check that found something with the kinds of finding, each once', async () => {
    const { gate } = world({ ok: false, answer: 'ask-agent', findings: [{ kind: 'secret' }, { kind: 'location' }, { kind: 'secret' }] } as unknown as PublishVerdict)
    await expect(gate(request())).resolves.toEqual({ answer: { verdict: 'ask-agent', kinds: ['secret', 'location'] } })
  })

  it('answers a dismissed check, a Not now and a closed question with their own words', async () => {
    await expect(world({ ok: false, answer: 'dismissed', findings: [] } as PublishVerdict).gate(request())).resolves.toEqual({ answer: { verdict: 'dismissed' } })
    await expect(world(CLEAN, NO).gate(request())).resolves.toEqual({ answer: { verdict: 'declined' } })
    await expect(world(CLEAN, { response: NOT_NOW, checkboxChecked: false }).gate(request())).resolves.toEqual({ answer: { verdict: 'declined' } })
  })

  it('answers content that could not be read as unscanned, with the reason when the standard has it, and a check that throws as unavailable', async () => {
    await expect(world({ ok: false, answer: 'unscanned', reason: 'not-kept' }).gate(request())).resolves.toEqual({ answer: { verdict: 'unscanned', reason: 'not-kept' } })
    await expect(world({ ok: false, answer: 'unscanned', reason: 'a reason no standard knows' as never }).gate(request())).resolves.toEqual({ answer: { verdict: 'unscanned', reason: 'unavailable' } })
    await expect(world(new Error('node gone')).gate(request())).resolves.toEqual({ answer: { verdict: 'unscanned', reason: 'unavailable' } })
  })

  it('keeps the paths within what a standard declares', () => {
    const many = Array.from({ length: MAX_VERDICT_PATHS + 20 }, (_item, index) => `p${String(index)}`)
    const answer = refusalAnswer(CONFIRMED, { by: 'check', verdict: { ok: false, answer: 'exclude', findings: [], exclude: ['x'.repeat(MAX_VERDICT_PATH + 1), ...many] } }, true)
    expect((answer?.['paths'] as string[]).length).toBe(MAX_VERDICT_PATHS)
    expect((answer?.['paths'] as string[]).every((path) => path.length <= MAX_VERDICT_PATH)).toBe(true)
  })

  it('leaves the detail out of a result that has no field for it, and refuses as an error where the result has no such verdict', () => {
    const narrow = { ...CONFIRMED, refusal: { verdicts: ['declined', 'exclude'], fields: ['verdict'], reasons: [] } }
    expect(refusalAnswer(narrow, { by: 'check', verdict: { ok: false, answer: 'exclude', findings: [], exclude: ['.env'] } }, true)).toEqual({ verdict: 'exclude' })
    expect(refusalAnswer(narrow, { by: 'check', verdict: { ok: false, answer: 'dismissed', findings: [] } }, true)).toBeUndefined()
    const { refusal: _none, ...plain } = CONFIRMED
    expect(refusalAnswer(plain, { by: 'person' }, true)).toBeUndefined()
  })

  it('tells the detail only to the site whose content was checked: an integration in its chain gets the bare verdict', async () => {
    const INTEGRATION = 'integration:https://tool.eth#tool'
    const exclude: PublishVerdict = { ok: false, answer: 'exclude', findings: [], exclude: ['.env'] }
    const askAgent = { ok: false, answer: 'ask-agent', findings: [{ kind: 'secret' }] } as unknown as PublishVerdict
    const unscanned: PublishVerdict = { ok: false, answer: 'unscanned', reason: 'not-kept' }
    await expect(world(exclude).gate(request())).resolves.toEqual({ answer: { verdict: 'exclude', paths: ['.env'] } })
    await expect(world(exclude).gate(request({ caller: INTEGRATION, root: SITE }))).resolves.toEqual({ answer: { verdict: 'exclude' } })
    await expect(world(askAgent).gate(request({ caller: INTEGRATION, root: SITE }))).resolves.toEqual({ answer: { verdict: 'ask-agent' } })
    await expect(world(unscanned).gate(request({ caller: INTEGRATION, root: SITE }))).resolves.toEqual({ answer: { verdict: 'unscanned' } })
    const { gate, sheets } = world(CLEAN, NO)
    await expect(gate(request({ caller: INTEGRATION, root: SITE }))).resolves.toEqual({ answer: { verdict: 'declined' } })
    expect(sheets).toHaveLength(1)
  })

  it('never answers a yes as a refusal, and keeps the yes as before', async () => {
    const { gate, yes } = world(CLEAN)
    await expect(gate(request())).resolves.toBe('go')
    expect(yes.size).toBe(1)
  })
})

describe('the person\'s mode answering the sheet for an AI agent', () => {
  it('lets an agent in Auto through with no sheet, keeps no yes and still runs the check first', async () => {
    const seen: string[] = []
    const { gate, sheets, yes } = world(CLEAN, NO, (party, question) => { seen.push(`${party} ${question}`); return party === AGENT })
    await expect(gate(request({ caller: AGENT }))).resolves.toBe('go')
    expect(seen).toEqual([`${AGENT} confirmed-call`])
    expect(sheets).toHaveLength(0)
    expect(yes.size).toBe(0)
    const held = world({ ok: false, answer: 'exclude', findings: [], exclude: ['.env'] }, YES, () => true)
    await expect(held.gate(request({ caller: AGENT }))).resolves.toEqual({ answer: { verdict: 'exclude', paths: ['.env'] } })
  })

  it('answers for the agent a chain serves, not only for the one that called', async () => {
    const { gate, sheets } = world(CLEAN, NO, (party) => party === AGENT)
    await expect(gate(request({ caller: 'integration:https://tool.eth#tool', onBehalfOf: AGENT }))).resolves.toBe('go')
    expect(sheets).toHaveLength(0)
  })

  it('asks as ever for a caller the mode does not answer for', async () => {
    const { gate, sheets } = world(CLEAN, YES, () => false)
    await expect(gate(request())).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
  })
})
