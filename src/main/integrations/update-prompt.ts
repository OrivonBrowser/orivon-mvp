// The question an update asks, as data: one for each offering site, covering every integration of it that asks for more or is
// another type now. It lists only what is new, under the name of the integration it belongs to, and ends in one of two
// buttons: the old version stays, or the integrations move to the new one. Escape, a closed tab and 'Keep the old version'
// change nothing. Built on the install's rows (`./install-prompt.ts`), so a row reads and is answered the same way.
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { SofteningAnswer } from '../consent/score-softening.js'
import { titlesOf } from './code-grant-plan.js'
import { ADD_TO_BROWSER, CANCEL, describeInstall, fits, readInstallAnswer, readsStartOnOf, scoreFact, startsOffNote, walletAndWebOf } from './install-prompt.js'
import type { PromptAnswer, PromptContent, PromptItem, PromptSource } from './install-prompt.js'
import type { StandardsRead } from './planned-uses.js'
import { UNPACKED_SOURCE_FACT, unpackedPlaceOf } from '../unpacked/unpacked-words.js'
import type { UpdatePlan } from './update-plan.js'

/** The buttons, by index. */
export const KEEP_OLD = CANCEL
export const UPDATE = ADD_TO_BROWSER

/** One integration the update asks about: the rows that are new, and what else changed in words. */
export interface UpdatePromptItem extends PromptItem {
  readonly facts: readonly string[]
}

export interface UpdateModel {
  readonly origin: string
  readonly score: SofteningAnswer
  readonly items: readonly UpdatePromptItem[]
  /** Something in it asks for more. False for an update the person is asked about only because a new integration needs the new files. */
  readonly asks: boolean
  /** Set for files that no site offers (a folder loaded for testing): the question names the folder, as the install's does. */
  readonly source?: PromptSource
}

/** The integrations of the plan the question is about, as the prompt reads them. */
export function promptItemsOf (standards: StandardsRead, update: UpdatePlan): readonly UpdatePromptItem[] {
  return update.items.flatMap((item): UpdatePromptItem[] => {
    if (item.next === undefined) return []
    const listed = update.asks ? item.kind === 'widened' || item.kind === 'type-changed' || item.facts.length > 0 : true
    if (!listed) return []
    return [{
      id: item.id,
      name: item.next.declaration.name,
      type: item.next.declaration.type,
      grants: item.grants,
      uses: item.uses,
      ...(item.next.leftOff.length === 0 ? {} : { leftOff: item.next.leftOff.map((left) => left.words) }),
      titles: titlesOf(standards, item.uses),
      conformance: undefined,
      ...readsStartOnOf(item.next.declaration.type),
      ...walletAndWebOf(item.next.declaration.type, item.next.uses),
      facts: item.facts
    }]
  })
}

/** Whether the question for `items` shows every row. */
export const updateFits = (items: readonly UpdatePromptItem[]): boolean => fits(items)

export function describeUpdate (model: UpdateModel): PromptContent {
  const display = formatOriginForDisplay(model.origin)
  const place = model.source === undefined ? display : unpackedPlaceOf(model.source.folder)
  const base = describeInstall({ origin: model.origin, score: model.score, items: model.items, ...(model.source === undefined ? {} : { source: model.source }) }, model.items)
  const single = model.items.length === 1 ? model.items[0] : undefined
  const lines = model.items.flatMap((item) => item.facts.map((fact) => single === undefined ? `${item.name}: ${fact}` : fact))
  const asks = model.asks ? ' that asks for more' : ''
  const softened = (base.question.facts ?? []).filter((fact) => fact !== scoreFact(model.score) && fact !== UNPACKED_SOURCE_FACT && !fact.startsWith('Checked:') && !fact.startsWith('Uses from your browser:'))
  return {
    ...base,
    question: {
      ...base.question,
      title: single === undefined ? `Update ${String(model.items.length)} integrations from ${place}?` : model.source === undefined ? `Update ${single.name}?` : `Update "${single.name}" from ${place}?`,
      message: `${single === undefined ? `${model.source === undefined ? display : unpackedPlaceOf(model.source.folder, true)} has a new version of these integrations${asks}.` : `${single.name} from ${place} has a new version${asks}.`}${startsOffNote(base.items, base.rows, base.question.choices ?? [])}`,
      ...(lines.length === 0 ? {} : { detail: lines.join('\n') }),
      facts: [...(model.source === undefined ? [] : [UNPACKED_SOURCE_FACT]), scoreFact(model.score), ...softened],
      buttons: ['Keep the old version', 'Update'],
      cancelId: KEEP_OLD,
      guarded: [UPDATE],
      doublePressWhenRisky: [UPDATE]
    }
  }
}

/** What the person agreed to: nothing at all unless 'Update' was pressed. */
export const readUpdateAnswer = (content: PromptContent, result: Parameters<typeof readInstallAnswer>[1]): PromptAnswer => readInstallAnswer(content, result)

/** Whether the person pressed 'Keep the old version', as opposed to a way out of the panel that answers nothing. */
export const keptOld = (result: { readonly clicked?: true, readonly response: number }): boolean => result.clicked === true && result.response === KEEP_OLD
