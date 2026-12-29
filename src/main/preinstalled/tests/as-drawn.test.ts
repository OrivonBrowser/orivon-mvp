import { describe, expect, it } from 'vitest'
import { ADD_TO_BROWSER, CANCEL, describeInstall, readInstallAnswer } from '../../integrations/install-prompt.js'
import type { PromptItem } from '../../integrations/install-prompt.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { acceptedKinds } from '../../integrations/principal-grants.js'
import { capabilityGrantId } from '../../integrations/planned-grants.js'
import { answerAsDrawn } from '../as-drawn.js'

const ORIGIN = 'https://score.example'
const item: PromptItem = {
  id: `${ORIGIN}#score`,
  name: 'Attila Score',
  type: 'web3-score',
  grants: [
    { id: 'web3-score', risk: 6, words: 'Judges every site you visit', optional: false },
    { id: 'background', risk: 6, words: 'Runs while the browser runs', optional: true },
    { id: 'net:server', risk: 3, words: 'Reaches a server', optional: true, startsOff: true }
  ],
  uses: [],
  titles: {},
  conformance: undefined
}
const content = describeInstall({ origin: ORIGIN, score: { level: 3, badge: { level: 3, by: 'Attila' } }, items: [item] })

describe('the install question answered as it is drawn', () => {
  it('presses Add to browser with the rows on that the question draws on, and no other', () => {
    const answer = answerAsDrawn(content.question)
    expect(answer).toMatchObject({ response: ADD_TO_BROWSER, clicked: true, checkboxChecked: false })
    const drawnOn = (content.question.choices ?? []).filter((choice) => choice.fixed === true || choice.on === true).map((choice) => choice.id)
    expect(answer.chosen).toEqual(drawnOn)
    expect((content.question.choices ?? []).some((choice) => choice.fixed !== true && choice.on !== true)).toBe(true)
  })

  it('is read by the install as an accepted question: the required grant on, the one drawn on kept, the one drawn off left off', () => {
    const read = readInstallAnswer(content, answerAsDrawn(content.question))
    expect(read).toEqual({ accepted: true, items: [{ id: item.id, grants: [
      { id: 'web3-score', risk: 6, optional: false, on: true },
      { id: 'background', risk: 6, optional: true, on: true },
      { id: 'net:server', risk: 3, optional: true, on: false }
    ], uses: [] }] })
  })

  it('answers the number a row draws as its own value, an empty box included', () => {
    const spec: QuestionSpec = {
      ...content.question,
      choices: [{ id: 'r0', icon: 'x', message: 'Daily limit', on: true, amount: { value: null, min: 1, max: 9, emptyWords: 'No limit', before: 'Up to', after: 'a day' } }, { id: 'r1', icon: 'x', message: 'Other', on: true, amount: { value: 5, min: 1, max: 9, before: 'Up to', after: 'more' } }]
    }
    expect(answerAsDrawn(spec).amounts).toEqual({ r0: null, r1: 5 })
  })

  it('declines every other question, the notices of an install included', () => {
    const notice: QuestionSpec = { kind: 'notice', title: 'Not added', message: 'Because.', buttons: ['OK'], cancelId: 0 }
    expect(answerAsDrawn(notice)).toEqual({ response: 0, checkboxChecked: false })
    const other: QuestionSpec = { kind: 'consent', message: 'Replace it?', buttons: ['No', 'Yes'], cancelId: 0 }
    expect(answerAsDrawn(other)).toEqual({ response: 0, checkboxChecked: false })
    expect(answerAsDrawn({ ...content.question, kind: 'confirm' }).clicked).toBeUndefined()
    expect(CANCEL).toBe(0)
  })

  it('accepts every capability kind the question drew as required, so a packet is granted what Add of the same declaration grants', () => {
    const declared = { type: 'web3-score', id: 'score', name: 'Attila Score', address: 'https://score.example', capabilities: { secrets: {}, net: { tcp: { connect: ['api.example:443'] } } } } as never
    const kinded: PromptItem = {
      ...item,
      grants: [
        ...item.grants,
        { id: capabilityGrantId('tcp.connect'), risk: 3, words: 'Connects to api.example', optional: false, own: true, capability: 'tcp.connect' },
        { id: capabilityGrantId('secrets'), risk: 8, words: 'Keeps encrypted secrets', optional: false, own: true, capability: 'secrets' }
      ]
    }
    const drawn = describeInstall({ origin: ORIGIN, score: { level: 3, badge: { level: 3, by: 'Attila' } }, items: [kinded] })
    const answered = readInstallAnswer(drawn, answerAsDrawn(drawn.question))
    expect(answered.accepted).toBe(true)
    expect(acceptedKinds(declared, answered.accepted ? answered.items[0]?.grants ?? [] : [])).toEqual(['tcp.connect', 'secrets'])
  })
})
