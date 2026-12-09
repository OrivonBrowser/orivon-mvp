import { describe, expect, it, vi } from 'vitest'
import { YesBook } from '../../../announce/yes-book.js'
import type { PublishVerdict } from '../../../publish-scan/gate.js'
import type { QuestionResult, QuestionSpec } from '../../../shell/question/question-spec.js'
import type { ConfirmedCall } from '../../../../standards/registry.js'
import type { ConfirmEachCallAsk } from '../../router-types.js'
import { createConfirmGate, type ConfirmGateDeps } from '../confirm-gate.js'
import { ALLOW, NOT_NOW } from '../confirm-sheet.js'

const SITE = 'https://alpha.eth'
const OTHER_SITE = 'https://beta.eth'
const INTEGRATION = 'integration:https://tool.eth#tool'

const CONFIRMED: ConfirmedCall = {
  moduleCode: 'FIXTURE_PUBLISH_0_1',
  title: 'Fixture publishing',
  group: 'publish',
  words: 'Publish files from this computer',
  learns: 'which folders the site announces',
  privacy: 'that this computer serves these files',
  risk: 6,
  address: 'bafy-folder-one',
  scan: true
}

const CLEAN: PublishVerdict = { ok: true, via: 'clean', warnings: [] }

function request (change: Omit<Partial<ConfirmEachCallAsk>, 'confirmed'> & { readonly confirmed?: Partial<ConfirmedCall> } = {}): ConfirmEachCallAsk {
  const { confirmed, ...rest } = change
  return { confirmed: { ...CONFIRMED, ...confirmed }, fn: 'announce', caller: SITE, sender: 7, signal: new AbortController().signal, ...rest }
}

function world (answer: (spec: QuestionSpec) => QuestionResult | Promise<QuestionResult> = () => ({ response: ALLOW, checkboxChecked: false, clicked: true }), verdict: PublishVerdict | Error = CLEAN, extra: Partial<ConfirmGateDeps> = {}) {
  const yes = new YesBook()
  const sheets: Array<{ readonly sender: number | undefined, readonly spec: QuestionSpec }> = []
  const checks: Array<{ readonly caller: string, readonly address: string, readonly origin: string | undefined, readonly sender: number | undefined }> = []
  const lines: string[] = []
  const gate = createConfirmGate({
    yes,
    checkSource: async () => { throw new Error('this test reads no source') },
    check: async (caller, address, context) => {
      checks.push({ caller, address, origin: context.origin, sender: context.sender })
      if (verdict instanceof Error) throw verdict
      return verdict
    },
    ask: async (sender, spec) => {
      sheets.push({ sender, spec })
      return await answer(spec)
    },
    originOf: (principal) => principal.startsWith('https://') ? principal : undefined,
    integrationNamed: (principal) => principal === INTEGRATION ? 'Tool' : undefined,
    say: (line) => { lines.push(line) },
    ...extra
  })
  return { gate, yes, sheets, checks, lines }
}

const NO: QuestionResult = { response: NOT_NOW, checkboxChecked: false, clicked: true }
const YES: QuestionResult = { response: ALLOW, checkboxChecked: false, clicked: true }

describe('a call the person is asked about', () => {
  it('asks in the tab the call came from, worded from the standard, and lets the call go on on a yes', async () => {
    const { gate, sheets } = world()
    await expect(gate(request())).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
    expect(sheets[0]?.sender).toBe(7)
    const spec = sheets[0]?.spec as QuestionSpec
    expect(spec.origin).toBe(SITE)
    expect(spec.message).toContain('Publish files from this computer')
    expect(spec.detail).toContain('that this computer serves these files')
    expect(spec.facts).toEqual(['Standard: Fixture publishing', 'Address: bafy-folder-one', 'What the integration learns: which folders the site announces'])
    expect(spec.buttons).toEqual(['Not now', 'Allow'])
    expect(spec.focus).toBe(NOT_NOW)
  })

  it.each([
    ['a Not now', NO],
    ['a way out (Escape, a closed tab)', { response: NOT_NOW, checkboxChecked: false } as QuestionResult]
  ])('declines on %s, keeps nothing, and asks again the next time', async (_name, reply) => {
    const { gate, sheets, yes } = world(() => reply)
    await expect(gate(request())).resolves.toBe('declined')
    expect(yes.size).toBe(0)
    await expect(gate(request())).resolves.toBe('declined')
    expect(sheets).toHaveLength(2)
  })

  it('declines when the question could not be put at all', async () => {
    const { gate } = world(() => { throw new Error('no window') })
    await expect(gate(request())).resolves.toBe('declined')
  })

  it('says each ending in fixed words that name the standard and the group and nothing the site asked', async () => {
    const { gate, lines } = world()
    await gate(request())
    await gate(request())
    expect(lines).toEqual(['[confirm-each-call] FIXTURE_PUBLISH_0_1 publish: allowed', '[confirm-each-call] FIXTURE_PUBLISH_0_1 publish: remembered'])
  })
})

describe('the yes the person gave', () => {
  it('is kept for the site, the address and the standard, and the same call is not asked twice', async () => {
    const { gate, sheets } = world()
    await gate(request())
    await expect(gate(request())).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
  })

  it('is never reused for another site, another address, another standard or another group of it', async () => {
    const { gate, sheets } = world()
    await gate(request())
    await gate(request({ caller: OTHER_SITE }))
    await gate(request({ confirmed: { address: 'bafy-folder-two' } }))
    await gate(request({ confirmed: { moduleCode: 'FIXTURE_PUBLISH_0_2' } }))
    await gate(request({ confirmed: { group: 'address' } }))
    expect(sheets).toHaveLength(5)
  })

  it('belongs to the site a chain serves: an integration that publishes for a site is asked about that site, once', async () => {
    const { gate, sheets, checks } = world()
    await gate(request({ caller: INTEGRATION, root: SITE }))
    await expect(gate(request({ caller: SITE }))).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
    expect(sheets[0]?.spec.origin).toBe(SITE)
    expect(checks.map((check) => check.caller)).toEqual([SITE])
  })

  it('is asked again once the site has had a partition retired, as a Delete of it does', async () => {
    let retired = 0
    const { gate, sheets } = world(undefined, CLEAN, { retirementsOf: () => retired })
    await gate(request())
    retired = 1
    await gate(request())
    expect(sheets).toHaveLength(2)
  })

  it('is forgotten with the book, as a clear of cached data empties it', async () => {
    const { gate, sheets, yes } = world()
    await gate(request())
    yes.clear()
    await gate(request())
    expect(sheets).toHaveLength(2)
  })

  it('keeps an address that holds a line break as one address', async () => {
    const { gate, sheets } = world()
    await gate(request({ confirmed: { address: 'one\nstandard:FIXTURE_PUBLISH_0_1:publish' } }))
    await gate(request({ confirmed: { address: 'one' } }))
    expect(sheets).toHaveLength(2)
  })

  it('is not kept for a call that names no address, which is asked every time', async () => {
    const { gate, sheets, yes } = world()
    const bare = { address: undefined, scan: false }
    await gate(request({ confirmed: bare }))
    await gate(request({ confirmed: bare }))
    expect(sheets).toHaveLength(2)
    expect(yes.size).toBe(0)
    expect(sheets[0]?.spec.facts).toEqual(['Standard: Fixture publishing', 'What the integration learns: which folders the site announces'])
  })

  it('asks once for two calls of one site and address made together', async () => {
    let answer: (reply: QuestionResult) => void = () => {}
    const { gate, sheets } = world(async () => await new Promise<QuestionResult>((resolve) => { answer = resolve }))
    const first = gate(request())
    const second = gate(request())
    await vi.waitFor(() => { expect(sheets).toHaveLength(1) })
    answer({ response: ALLOW, checkboxChecked: false, clicked: true })
    await expect(Promise.all([first, second])).resolves.toEqual(['go', 'go'])
    expect(sheets).toHaveLength(1)
  })

  it('is not handed to a call made by another caller at the same moment: each caller is asked for itself', async () => {
    const answers: Array<(reply: QuestionResult) => void> = []
    const { gate, sheets } = world(async () => await new Promise<QuestionResult>((resolve) => { answers.push(resolve) }))
    const bySite = gate(request())
    const byIntegration = gate(request({ caller: INTEGRATION, root: SITE }))
    await vi.waitFor(() => { expect(sheets).toHaveLength(2) })
    answers[0]?.({ response: NOT_NOW, checkboxChecked: false, clicked: true })
    answers[1]?.({ response: ALLOW, checkboxChecked: false, clicked: true })
    await expect(Promise.all([bySite, byIntegration])).resolves.toEqual(['declined', 'go'])
  })

  it('is not handed to a call made for another party, so the answer of the mode for an agent stays that agent\'s', async () => {
    const AGENT = 'integration:https://agent.eth#agent'
    let answer: (reply: QuestionResult) => void = () => {}
    const { gate, sheets } = world(async () => await new Promise<QuestionResult>((resolve) => { answer = resolve }), CLEAN, { answeredByMode: (party) => party === AGENT })
    const forAgent = gate(request({ caller: INTEGRATION, root: SITE, onBehalfOf: AGENT }))
    const forNobody = gate(request({ caller: INTEGRATION, root: SITE }))
    await expect(forAgent).resolves.toBe('go')
    await vi.waitFor(() => { expect(sheets).toHaveLength(1) })
    answer(NO)
    await expect(forNobody).resolves.toBe('declined')
  })

  it('is asked again for a call that waited on one which ended: it was never asked about', async () => {
    const first = new AbortController()
    let answer: (reply: QuestionResult) => void = () => {}
    const { gate, sheets, yes } = world(async () => await new Promise<QuestionResult>((resolve) => { answer = resolve }))
    const aborted = gate(request({ signal: first.signal }))
    const waiting = gate(request())
    await vi.waitFor(() => { expect(sheets).toHaveLength(1) })
    first.abort()
    answer(YES)
    await expect(aborted).resolves.toBe('declined')
    expect(yes.size).toBe(0)
    await vi.waitFor(() => { expect(sheets).toHaveLength(2) })
    answer(YES)
    await expect(waiting).resolves.toBe('go')
    expect(yes.size).toBe(1)
  })

  it('answers a call that waited on one which ended, with nothing asked, when its own call ended too', async () => {
    const first = new AbortController()
    const second = new AbortController()
    let answer: (reply: QuestionResult) => void = () => {}
    const { gate, sheets } = world(async () => await new Promise<QuestionResult>((resolve) => { answer = resolve }))
    const aborted = gate(request({ signal: first.signal }))
    const waiting = gate(request({ signal: second.signal }))
    await vi.waitFor(() => { expect(sheets).toHaveLength(1) })
    first.abort()
    second.abort()
    answer(YES)
    await expect(Promise.all([aborted, waiting])).resolves.toEqual(['declined', 'declined'])
    expect(sheets).toHaveLength(1)
  })
})

describe('the content the call names', () => {
  it('is checked as the site that keeps it before the person is asked', async () => {
    const order: string[] = []
    const { gate, checks } = world(() => { order.push('sheet'); return { response: ALLOW, checkboxChecked: false, clicked: true } }, CLEAN, {
      check: async () => { order.push('check'); return CLEAN }
    })
    await gate(request())
    expect(order).toEqual(['check', 'sheet'])
    expect(checks).toEqual([])
  })

  it('is read for the site, in its tab, with the origin its sheet names', async () => {
    const { gate, checks } = world()
    await gate(request())
    expect(checks).toEqual([{ caller: SITE, address: 'bafy-folder-one', origin: SITE, sender: 7 }])
  })

  it.each([
    ['exclude', { ok: false, answer: 'exclude', findings: [], exclude: ['a.env'] } as PublishVerdict],
    ['ask-agent', { ok: false, answer: 'ask-agent', findings: [] } as PublishVerdict],
    ['dismissed', { ok: false, answer: 'dismissed', findings: [] } as PublishVerdict]
  ])('holds the call back, with no question, when the check says %s', async (_name, verdict) => {
    const { gate, sheets } = world(undefined, verdict)
    await expect(gate(request())).resolves.toBe('declined')
    expect(sheets).toHaveLength(0)
  })

  it('cannot let the call go on when the content could not be read, and asks nothing', async () => {
    const { gate, sheets } = world(undefined, { ok: false, answer: 'unscanned', reason: 'not-kept' })
    await expect(gate(request())).resolves.toBe('unscanned')
    expect(sheets).toHaveLength(0)
  })

  it('reads a check that throws as content that was not read', async () => {
    const { gate, sheets } = world(undefined, new Error('node gone'))
    await expect(gate(request())).resolves.toBe('unscanned')
    expect(sheets).toHaveLength(0)
  })

  it('is not checked when the mark asks for no check, and the question is still asked', async () => {
    const { gate, sheets, checks } = world()
    await expect(gate(request({ confirmed: { scan: false } }))).resolves.toBe('go')
    expect(checks).toHaveLength(0)
    expect(sheets).toHaveLength(1)
  })

  it('is not checked again once the person has said yes to it: the yes is for those bytes', async () => {
    const { gate, checks } = world()
    await gate(request())
    await gate(request())
    expect(checks).toHaveLength(1)
  })

  it('leaves no yes behind when the check held the call back', async () => {
    const { gate, yes } = world(undefined, { ok: false, answer: 'dismissed', findings: [] })
    await gate(request())
    expect(yes.size).toBe(0)
  })
})

describe('an integration that makes the call for itself', () => {
  it('is named by what it is installed as, with no site in the sheet', async () => {
    const { gate, sheets } = world(undefined, CLEAN, { originOf: () => undefined })
    await gate(request({ caller: INTEGRATION }))
    const spec = sheets[0]?.spec as QuestionSpec
    expect(spec.origin).toBeUndefined()
    expect(spec.message).toContain('The integration Tool asks to')
  })
})

describe('a call that ended while the person was being asked', () => {
  it('goes on to nothing, and keeps nothing', async () => {
    const controller = new AbortController()
    const { gate, yes } = world(() => { controller.abort(); return { response: ALLOW, checkboxChecked: false, clicked: true } })
    await expect(gate(request({ signal: controller.signal }))).resolves.toBe('declined')
    expect(yes.size).toBe(0)
  })
})
