import { afterEach, describe, expect, it } from 'vitest'
import { bindAskQuestion, type AskOptions } from '../../shell/question/ask-question.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { askCaller } from '../ask-caller.js'

const SPEC: QuestionSpec = { kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1 }

async function optionsFor (caller: Parameters<typeof askCaller>[0]): Promise<AskOptions | undefined> {
  let seen: AskOptions | undefined
  bindAskQuestion(async (_target, _spec, options) => { seen = options; return { response: 1, checkboxChecked: false } })
  await askCaller(caller, SPEC)
  return seen
}

const page = { window: () => undefined, stillOn: () => true, contents: () => ({}) }

describe('a consent question about a tab\'s page', () => {
  afterEach(() => { bindAskQuestion(undefined) })

  it('ends when the tab commits another page, for a caller that does not withdraw it itself', async () => {
    expect((await optionsFor(page))?.endOnNavigation).toBe(true)
  })

  it('is left to a caller that withdraws it itself, whose page may not have committed yet', async () => {
    expect((await optionsFor({ ...page, signal: new AbortController().signal }))?.endOnNavigation).toBeUndefined()
    expect((await optionsFor({ ...page, unheld: true }))?.endOnNavigation).toBeUndefined()
  })
})
