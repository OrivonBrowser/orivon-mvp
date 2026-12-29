import { describe, expect, it, vi } from 'vitest'
import { YesBook } from '../yes-book.js'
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
  address: 'bafy-folder-one'
}

function request (change: Omit<Partial<ConfirmEachCallAsk>, 'confirmed'> & { readonly confirmed?: Partial<ConfirmedCall> } = {}): ConfirmEachCallAsk {
  const { confirmed, ...rest } = change
  return { confirmed: { ...CONFIRMED, ...confirmed }, fn: 'announce', caller: SITE, sender: 7, signal: new AbortController().signal, ...rest }
}

function world (answer: (spec: QuestionSpec) => QuestionResult | Promise<QuestionResult> = () => ({ response: ALLOW, checkboxChecked: false, clicked: true }), extra: Partial<ConfirmGateDeps> = {}) {
  const yes = new YesBook()
  const sheets: Array<{ readonly sender: number | undefined, readonly spec: QuestionSpec }> = []
  const lines: string[] = []
  const gate = createConfirmGate({
    yes,
    ask: async (sender, spec) => {
      sheets.push({ sender, spec })
      return await answer(spec)
    },
    originOf: (principal) => principal.startsWith('https://') ? principal : undefined,
    integrationNamed: (principal) => principal === INTEGRATION ? 'Tool' : undefined,
    say: (line) => { lines.push(line) },
    ...extra
  })
  return { gate, yes, sheets, lines }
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

  it('counts each ending for the report, by the standard and the group and by the same four words, and nothing the site asked', async () => {
    const counted: string[] = []
    let answer: QuestionResult = YES
    const { gate } = world(() => answer, { note: (code, group, ending) => { counted.push(`${code} ${group} ${ending}`) } })
    // An Allow, then the yes it kept, then a Not now (a call at another address, so it is asked again).
    await gate(request())
    await gate(request())
    answer = NO
    await gate(request({ confirmed: { address: 'bafy-folder-two' } }))
    expect(counted).toEqual(['FIXTURE_PUBLISH_0_1 publish allowed', 'FIXTURE_PUBLISH_0_1 publish remembered', 'FIXTURE_PUBLISH_0_1 publish declined'])
    expect(counted.join('\n')).not.toMatch(/alpha|bafy|https/)
  })

  it('never lets the counting change an answer: a count that throws leaves the allowed call, the calls waiting on it, the kept yes and a No as they are', async () => {
    const { gate } = world(undefined, { note: () => { throw new Error('the counts are broken') } })
    // Two calls at once for one address raise one question; both go on.
    const both = await Promise.all([gate(request()), gate(request())])
    expect(both).toEqual(['go', 'go'])
    // The yes it kept answers a third without a question, and a No at another address is still refused.
    await expect(gate(request())).resolves.toBe('go')
    const refused = world(() => NO, { note: () => { throw new Error('the counts are broken') } })
    await expect(refused.gate(request())).resolves.toBe('declined')
  })

  it('counts a call the person\'s mode answered, and a call that ended before it was asked as declined', async () => {
    const counted: string[] = []
    const { gate } = world(undefined, { answeredByMode: () => true, note: (_code, _group, ending) => { counted.push(ending) } })
    await gate(request())
    const gone = new AbortController()
    gone.abort()
    const { gate: second } = world(undefined, { note: (_code, _group, ending) => { counted.push(ending) } })
    await second(request({ signal: gone.signal }))
    expect(counted).toEqual(['by-mode', 'declined'])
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
    const { gate, sheets } = world()
    await gate(request({ caller: INTEGRATION, root: SITE }))
    await expect(gate(request({ caller: SITE }))).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
    expect(sheets[0]?.spec.origin).toBe(SITE)
  })

  it('is asked again once the site has had a partition retired, as a Delete of it does', async () => {
    let retired = 0
    const { gate, sheets } = world(undefined, { retirementsOf: () => retired })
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
    const bare = { address: undefined }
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
    const { gate, sheets } = world(async () => await new Promise<QuestionResult>((resolve) => { answer = resolve }), { answeredByMode: (party) => party === AGENT })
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

describe('an integration that makes the call for itself', () => {
  it('is named by what it is installed as, with no site in the sheet', async () => {
    const { gate, sheets } = world(undefined, { originOf: () => undefined })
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

describe('a call the floors confirm', () => {
  const floor = { floor: true as const, address: undefined }

  it('is not answered by a mode, and is asked of the person', async () => {
    const { gate, sheets } = world(undefined, { answeredByMode: () => true })
    await expect(gate(request({ confirmed: floor, onBehalfOf: INTEGRATION }))).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
  })

  it('is not asked a second time of an AI agent, whose own question the floors put first', async () => {
    const { gate, sheets } = world(undefined, { isAgent: (principal) => principal === INTEGRATION })
    await expect(gate(request({ confirmed: floor, caller: INTEGRATION }))).resolves.toBe('go')
    expect(sheets).toHaveLength(0)
  })
})
