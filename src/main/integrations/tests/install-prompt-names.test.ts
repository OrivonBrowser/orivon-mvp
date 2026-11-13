import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { describeInstall } from '../install-prompt.js'
import type { PromptItem } from '../install-prompt.js'

const ORIGIN = 'https://names.example'

const resolver: PromptItem = {
  id: `${ORIGIN}#og`,
  name: 'OG names',
  type: 'name-resolution',
  grants: [{ id: 'name-resolution', risk: 4, words: 'Answers names you or a site look up', optional: false }],
  uses: [],
  titles: {},
  conformance: undefined
}
const REACH = 'Sites already allowed to look up names will reach it for the endings it serves'
const detailsOf = (item: PromptItem): Array<string | undefined> => describeInstall({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items: [item] }).question.choices?.map((choice) => choice.detail) ?? []

describe('the question for a name resolver', () => {
  it('says that sites already allowed to look up names will reach it, for the endings it serves', () => {
    expect(detailsOf({ ...resolver, namespaces: ['.og'] })).toEqual([`${REACH}: .og.`])
    expect(detailsOf({ ...resolver, namespaces: ['.og', '.sol'] })).toEqual([`${REACH}: .og and .sol.`])
    expect(detailsOf({ ...resolver, namespaces: ['*'] })).toEqual([`${REACH}: every other ending.`])
  })

  it('says it with the grant\'s own detail kept, on the row of the resolver\'s grant and no other', () => {
    const own: PromptItem = { ...resolver, namespaces: ['.og'], grants: [{ ...resolver.grants[0]!, detail: 'It may answer with a server.' }, { id: 'background', risk: 6, words: 'Runs while the browser runs', optional: true }] }
    expect(detailsOf(own)).toEqual([`It may answer with a server.\n${REACH}: .og.`, undefined])
  })

  it('says nothing when the endings are not known, as in the question of an update that holds nothing new, and nothing of the kind for any other type', () => {
    expect(detailsOf(resolver)).toEqual([undefined])
    expect(detailsOf({ ...resolver, type: 'search', namespaces: ['.og'], grants: [{ id: 'search', risk: 3, words: 'Searches for you', optional: false }] })).toEqual([undefined])
  })

  it('survives the panel\'s own cleaning whole', () => {
    const { question } = describeInstall({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items: [{ ...resolver, namespaces: ['.og', '.sol'] }] })
    expect(normaliseSpec(question).choices).toEqual(question.choices)
  })
})
