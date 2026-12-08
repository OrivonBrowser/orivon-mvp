// What the IPFS package page says of the names pages read: the switch, and how many the browser's IPFS node keeps findable now. Durable: rows over the names part.
import { h } from '../../../renderer/pages/shared/dom.js'
import type { Section } from '../../../renderer/pages/settings/model.js'
import type { SettingsState } from '../../../renderer/pages/settings/state.js'
import type { NamesPart } from './names-part.js'

const SWITCH_LABEL = 'Keep the names pages read findable'

/** The count in a sentence: none until main has said, and none kept while the node is not in use. */
export function keptWords (view: { readonly kept: number, readonly nodeInUse: boolean } | null): string {
  if (view === null || view.kept === 0) return view !== null && !view.nodeInUse ? 'None: the IPFS node is not in use.' : 'None.'
  return view.kept === 1 ? 'One name.' : `${String(view.kept)} names.`
}

/** The switch, drawn as the Settings page draws one, over what main last said. */
function renderKeep (state: SettingsState): HTMLElement {
  const part = state.part<NamesPart>('names')
  const input = h('input', { type: 'checkbox', id: 'ipfs-keep-read-names-switch', ariaLabel: SWITCH_LABEL, checked: part.view?.keep === true, disabled: part.view === null })
  input.addEventListener('change', () => {
    // A click leaves the switch focused, and a focused input that is not settled holds every redraw.
    input.dataset['settled'] = 'true'
    void part.keep(input.checked)
  })
  return h('span', { className: 'switch' }, input, h('span', { className: 'track' }))
}

export const names: Section = {
  id: 'names',
  title: 'Names kept findable',
  intro: 'A page can read an IPFS name, and that name stops being found about two days after its publisher\'s computer went off. Orivon can help: while it runs, it puts the signed record the page read to the network again.',
  rows: [
    {
      id: 'ipfs-keep-read-names',
      label: SWITCH_LABEL,
      help: 'While Orivon\'s IPFS node runs, it keeps the signed record of each name a page read, exactly as its publisher signed it, and puts it to the network again every twelve hours until the record ends. It never signs a new one. It keeps at most eight names for one site and twenty-four in all, and each put costs about a megabyte and a half of traffic. If the publisher signs a newer record that this computer never sees, the older one is what it keeps handing out until it ends. It needs the node to be running for publishing a site, and a node that does not accept records signed elsewhere keeps none. Turn it off and every name is let go at once.',
      keywords: ['ipfs', 'ipns', 'name', 'record', 'keep', 'findable', 'republish', 'put', 'read', 'page', 'expire', 'publisher', 'bandwidth', 'node'],
      control: { type: 'custom', render: renderKeep }
    },
    {
      id: 'ipfs-kept-names',
      label: 'Names kept now',
      help: 'The names this computer keeps findable at this moment: it counts the ones put to the network, and none while the node is not running.',
      keywords: ['ipfs', 'ipns', 'name', 'kept', 'count'],
      control: { type: 'info', text: (state) => keptWords(state.part<NamesPart>('names').view) }
    }
  ]
}
