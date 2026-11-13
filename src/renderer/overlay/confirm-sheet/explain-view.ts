// What a Web3 Score provider says a call does, drawn in a frame of its own under the provider's name: the facts strip of a single request draws it,
// and so does each step of a series. The words are the provider's; a value in the sentence or beside a parameter is Orivon's reading of the call's
// data and wears the face the request's own rows wear.
import { h } from '../../pages/shared/dom.js'
import { withQualifier } from '../../pages/shared/provider-name-view.js'
import type { ConfirmExplained } from '../../../main/shell/confirm-sheet/confirm-spec.js'
import { explainsCaption, GRANTS_POWER_TAG, MOVES_VALUE_TAG, moreItemsText, moreParamsText, saysLabel } from './view.js'

const sentenceNodes = (sentence: ConfirmExplained['sentence']): Array<string | HTMLElement> => sentence.map((piece) => 'text' in piece ? piece.text : h('span', { className: 'cs-explain-value' }, piece.value))

/** The calls a call makes, one sentence each in order: the block's own words for them, then how many more there are. */
function itemList (items: NonNullable<ConfirmExplained['items']>): HTMLElement | null {
  if (items.sentences.length === 0 && items.more === 0) return null
  return h('ul', { className: 'cs-explain-items' },
    ...items.sentences.map((sentence) => h('li', { className: 'cs-explain-item' }, ...sentenceNodes(sentence))),
    items.more === 0 ? null : h('li', { className: 'cs-explain-items-more' }, moreItemsText(items.more)))
}

/**
 * The block of one call. A single request's sheet draws the parameters here and again in the request's box (`foldedParams` in `page.ts`), and its
 * tightness shows one of the two; `noteInBlock` says whether the provider's note goes in the block, which it does where the sheet has no Details of its own to hold it.
 */
export function explainBlock (explained: ConfirmExplained, noteInBlock: boolean): HTMLElement {
  const tags = [explained.movesValue ? MOVES_VALUE_TAG : null, explained.grantsPower ? GRANTS_POWER_TAG : null].filter((tag): tag is string => tag !== null)
  const caption = explainsCaption(explained.by)
  return h('section', { className: 'cs-explain', ariaLabel: caption },
    h('p', { className: 'cs-explain-caption' }, ...withQualifier(caption)),
    h('p', { className: 'cs-explain-fn' }, explained.signature),
    h('p', { className: 'cs-explain-does' }, ...sentenceNodes(explained.sentence)),
    explained.items === undefined ? null : itemList(explained.items),
    explained.params.length === 0 ? null : h('dl', { className: 'cs-explain-params' }, ...explained.params.map((param) => h('div', null, h('dt', null, param.name), h('dd', null, param.value)))),
    explained.more === 0 ? null : h('p', { className: 'cs-explain-more' }, moreParamsText(explained.more)),
    tags.length === 0 ? null : h('ul', { className: 'cs-tags' }, ...tags.map((tag) => h('li', { className: 'cs-tag' }, tag))),
    explained.note === undefined || !noteInBlock ? null : h('p', { className: 'cs-explain-note' }, h('span', { className: 'cs-explain-note-label' }, saysLabel(explained.by)), ` ${explained.note}`))
}
