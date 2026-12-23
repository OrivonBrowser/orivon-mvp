// What the build's own answer to an install question may give, when no person is there to give it: nothing of the person's keys, addresses or payments.
// The pre-install's runner judges its answer here for every packet but the one the build lists as its own wallet. Pure.
import type { PromptAnswer, PromptItem } from './install-prompt.js'
import { KEY_SECTIONS } from './planned-uses.js'
import { SECRET_HOLDERS } from './reach-tables.js'
import { needsThePerson } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

export type AnswerJudge = (shown: readonly PromptItem[], answer: PromptAnswer) => PromptAnswer | { readonly refused: RunRefusal }

/** Whether `answer` would give an integration the person's keys or addresses (its type holds them), or a group of a code that reaches keys, addresses or payments. */
function givesKeys (shown: readonly PromptItem[], answer: PromptAnswer): boolean {
  if (!answer.accepted) return false
  return shown.some((item) => {
    const given = answer.items.find(({ id }) => id === item.id)
    if (given === undefined) return false
    return SECRET_HOLDERS.has(item.type) || given.uses.some((use) =>
      item.uses.some((planned) => planned.code === use.code && planned.groups.some((group) => use.groups.includes(group.id) && KEY_SECTIONS.has(group.section))))
  })
}

/** The answer of a runner that judges none. */
export const asGiven: AnswerJudge = (_shown, answer) => answer

export const withoutKeys: AnswerJudge = (shown, answer) => givesKeys(shown, answer)
  ? { refused: needsThePerson(shown.map((item) => item.name).join(', ')) }
  : answer
