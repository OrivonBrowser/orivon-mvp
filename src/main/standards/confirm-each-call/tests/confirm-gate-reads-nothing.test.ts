import { describe, expect, it } from 'vitest'
import { YesBook } from '../../../announce/yes-book.js'
import type { QuestionResult, QuestionSpec } from '../../../shell/question/question-spec.js'
import type { ConfirmedCall } from '../../../../standards/registry.js'
import type { ConfirmEachCallAsk } from '../../router-types.js'
import { createConfirmGate } from '../confirm-gate.js'
import { ALLOW, NOT_NOW } from '../confirm-sheet.js'

const SITE = 'https://alpha.eth'
const UPLOAD: ConfirmedCall = {
  moduleCode: 'FIXTURE_UPLOAD_0_1',
  title: 'Fixture upload',
  group: 'publish',
  words: 'Upload files to the fixture network',
  learns: 'which files the site uploads',
  privacy: 'that this computer uploads these files',
  risk: 7,
  address: undefined
}
const request = (change: Partial<ConfirmEachCallAsk> = {}): ConfirmEachCallAsk => ({ confirmed: UPLOAD, fn: 'upload', caller: SITE, sender: 7, signal: new AbortController().signal, ...change })

function world (reply: QuestionResult = { response: ALLOW, checkboxChecked: false, clicked: true }) {
  const sheets: QuestionSpec[] = []
  const gate = createConfirmGate({
    yes: new YesBook(),
    ask: async (_sender, spec) => { sheets.push(spec); return reply },
    originOf: (principal) => principal.startsWith('https://') ? principal : undefined
  })
  return { gate, sheets }
}

describe('the gate of a call that publishes content', () => {
  it('reads nothing of what the call publishes: it asks the person in the tab at once, and a yes lets the call go on', async () => {
    const { gate, sheets } = world()
    await expect(gate(request())).resolves.toBe('go')
    expect(sheets).toHaveLength(1)
    expect(sheets[0]?.message).toContain('Upload files to the fixture network')
    expect(sheets[0]?.facts, 'a call that names no address shows none').toEqual(['Standard: Fixture upload', 'What the integration learns: which files the site uploads'])
  })

  it('refuses the call, with nothing sent, on a No, and asks again for the next call that names no address', async () => {
    const { gate, sheets } = world({ response: NOT_NOW, checkboxChecked: false, clicked: true })
    await expect(gate(request())).resolves.toBe('declined')
    await expect(gate(request())).resolves.toBe('declined')
    expect(sheets).toHaveLength(2)
  })

  it('asks every upload, since a call with no address keeps no yes', async () => {
    const { gate, sheets } = world()
    await gate(request())
    await gate(request())
    expect(sheets).toHaveLength(2)
  })
})
