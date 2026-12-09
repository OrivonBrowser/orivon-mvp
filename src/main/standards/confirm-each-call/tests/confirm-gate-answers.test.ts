import { describe, expect, it } from 'vitest'
import { YesBook } from '../../../announce/yes-book.js'
import type { QuestionResult, QuestionSpec } from '../../../shell/question/question-spec.js'
import type { ConfirmedCall } from '../../../../standards/registry.js'
import type { ConfirmEachCallAsk } from '../../router-types.js'
import { createConfirmGate } from '../confirm-gate.js'
import { ALLOW, NOT_NOW } from '../confirm-sheet.js'
import { refusalAnswer } from '../refusal-answer.js'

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
  refusal: { verdicts: ['ok', 'exclude', 'ask-agent', 'dismissed', 'declined', 'unscanned'], fields: ['verdict', 'blocks', 'paths', 'kinds', 'reason'], reasons: ['invalid', 'not-kept', 'unavailable', 'cancelled'] }
}

const YES: QuestionResult = { response: ALLOW, checkboxChecked: false, clicked: true }
const NO: QuestionResult = { response: NOT_NOW, checkboxChecked: false, clicked: true }

function request (change: Partial<ConfirmEachCallAsk> = {}, confirmed: Partial<ConfirmedCall> = {}): ConfirmEachCallAsk {
  return { confirmed: { ...CONFIRMED, ...confirmed }, fn: 'provide', caller: SITE, sender: 7, signal: new AbortController().signal, ...change }
}

function world (reply: QuestionResult = YES, answeredByMode?: (party: string, question: string) => boolean) {
  const yes = new YesBook()
  const sheets: QuestionSpec[] = []
  const gate = createConfirmGate({
    yes,
    ask: async (_sender, spec) => { sheets.push(spec); return reply },
    originOf: (principal) => principal.startsWith('https://') ? principal : undefined,
    ...(answeredByMode === undefined ? {} : { answeredByMode: answeredByMode as never })
  })
  return { gate, yes, sheets }
}

describe('a refusal a function says as a verdict', () => {
  it('answers a Not now and a closed question with their own word, and no provider is asked', async () => {
    await expect(world(NO).gate(request())).resolves.toEqual({ answer: { verdict: 'declined' } })
    await expect(world({ response: NOT_NOW, checkboxChecked: false }).gate(request())).resolves.toEqual({ answer: { verdict: 'declined' } })
  })

  it('refuses as an error where the result has no word for it, or no verdict choice at all', () => {
    expect(refusalAnswer({ ...CONFIRMED, refusal: { verdicts: ['exclude'], fields: ['verdict'], reasons: [] } })).toBeUndefined()
    const { refusal: _none, ...plain } = CONFIRMED
    expect(refusalAnswer(plain)).toBeUndefined()
    expect(refusalAnswer(CONFIRMED)).toEqual({ verdict: 'declined' })
  })

  it('answers an integration in the site\'s chain with the same bare verdict, and asks the person once', async () => {
    const INTEGRATION = 'integration:https://tool.eth#tool'
    const { gate, sheets } = world(NO)
    await expect(gate(request({ caller: INTEGRATION, root: SITE }))).resolves.toEqual({ answer: { verdict: 'declined' } })
    expect(sheets).toHaveLength(1)
  })

  it('never answers a yes as a refusal, and keeps the yes as before', async () => {
    const { gate, yes } = world()
    await expect(gate(request())).resolves.toBe('go')
    expect(yes.size).toBe(1)
  })
})

describe('the person\'s mode answering the sheet for an AI agent', () => {
  it('answers the sheet for an agent in Auto: no sheet is drawn and no yes is kept', async () => {
    const seen: string[] = []
    const { gate, sheets, yes } = world(NO, (party, question) => { seen.push(`${party} ${question}`); return party === AGENT })
    await expect(gate(request({ caller: AGENT }))).resolves.toBe('go')
    expect(seen).toEqual([`${AGENT} confirmed-call`])
    expect(sheets).toHaveLength(0)
    expect(yes.size).toBe(0)
  })

  it('answers for the agent a chain serves, not only for the one that called', async () => {
    const { gate, sheets } = world(NO, (party) => party === AGENT)
    await expect(gate(request({ caller: 'integration:https://tool.eth#tool', onBehalfOf: AGENT }))).resolves.toBe('go')
    expect(sheets).toHaveLength(0)
  })

  it('asks as ever for a caller the mode does not answer for', async () => {
    const { gate, sheets } = world(YES, () => false)
    await expect(gate(request())).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
  })
})
