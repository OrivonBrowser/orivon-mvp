// The short lines under a prompt's message, written `Label: value`: the label is the dim part, and a Web3 Score provider's warning is red, label and all.
// The question panel and the install sheet draw the same facts the same way, each under the class names of its own stylesheet (`<prefix>-facts`,
// `<prefix>-fact`, `<prefix>-fact-label`, `<prefix>-fact-warning`).
import { isWarningLine } from '../../../trust/warning-words.js'
import { h } from './dom.js'

export function factLines (facts: readonly string[], prefix: string): HTMLElement | undefined {
  if (facts.length === 0) return undefined
  return h('ul', { className: `${prefix}-facts` }, ...facts.map((fact) => {
    if (isWarningLine(fact)) return h('li', { className: `${prefix}-fact ${prefix}-fact-warning` }, fact)
    const cut = fact.indexOf(': ')
    return cut < 1 ? h('li', { className: `${prefix}-fact` }, fact) : h('li', { className: `${prefix}-fact` }, h('span', { className: `${prefix}-fact-label` }, `${fact.slice(0, cut)}: `), fact.slice(cut + 2))
  }))
}
