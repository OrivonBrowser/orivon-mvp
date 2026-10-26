// The "Load IPFS sites from" row's control: a choice between the node and the public gateways, kept as two rows of the
// load order (`web3.loadOrder`), so it moves nothing else the order holds.
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, ipfsSourceOf, parseLoadOrder, withIpfsSource } from '../../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../../protocols/resolution/load-order.js'
import { h } from '../../shared/dom.js'
import type { SettingsState } from '../state.js'

const OPTIONS: ReadonlyArray<{ readonly value: 'node' | 'gateways', readonly label: string }> = [
  { value: 'node', label: 'Your own IPFS node' },
  { value: 'gateways', label: 'Public IPFS gateways' }
]

/** The person's order as the page holds it; the default while the page has not read one. */
export function loadOrderOf (state: SettingsState): readonly LoadRow[] {
  const value = state.value('web3.loadOrder')
  return (typeof value === 'string' ? parseLoadOrder(value) : undefined) ?? DEFAULT_LOAD_ORDER
}

/** Where IPFS is read from, as the IPFS rows say it; undefined when neither row is On. */
export const ipfsSourceChosen = (state: SettingsState): 'node' | 'gateways' | undefined => ipfsSourceOf(loadOrderOf(state))

/** Whether the node Orivon runs is in use: its row is not Off, whether On or Ask. */
export const ipfsNodeInUse = (state: SettingsState): boolean => loadOrderOf(state).find((row) => row.id === 'ipfs-node')?.mode !== 'off'

/** The order text to save when the person picks `source`: only the two IPFS rows move. */
export const orderAfterChoice = (state: SettingsState, source: 'node' | 'gateways'): string => encodeLoadOrder(withIpfsSource(loadOrderOf(state), source))

export function renderIpfsSource (state: SettingsState): HTMLElement {
  const select = h('select', { className: 'select', ariaLabel: 'Load IPFS sites from' })
  for (const option of OPTIONS) select.append(h('option', { value: option.value, textContent: option.label }))
  const chosen = ipfsSourceChosen(state)
  if (chosen === undefined) select.selectedIndex = -1
  else select.value = chosen
  select.addEventListener('change', () => {
    // A choice changes what the page shows (the rows below): it is finished once chosen, though it keeps focus.
    select.dataset['settled'] = 'true'
    void state.set('web3.loadOrder', orderAfterChoice(state, select.value === 'gateways' ? 'gateways' : 'node'))
  })
  return select
}
