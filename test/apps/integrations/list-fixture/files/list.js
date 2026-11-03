// The hidden host of the fixture Address list `Test addresses`. It answers ADDRESS_LIST_0_1 for ETH_0_1 with one path template, the change
// addresses of the first Ethereum account, and holds nothing else: the browser fills in the index, derives the key through the person's
// Account and spells the address itself. `window.listBehaviour(change)` makes it describe itself another way, and `window.listState()`
// counts what it was asked; `window.listDefaults` (written by `site.mjs`) is how it starts.
const COIN = 'ETH_0_1'

const state = { calls: { describe: 0, addresses: 0 }, behaviour: { template: "m/44'/60'/0'/1/{i}", ...(window.listDefaults ?? {}) } }
window.listState = () => state
window.listBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }

window.orivonIntegration.provide('ADDRESS_LIST_0_1', {
  describe: (_context, coin) => {
    state.calls.describe += 1
    return coin === COIN ? { kind: 'derivation', pathTemplate: state.behaviour.template } : { kind: 'fixed' }
  },
  addresses: () => {
    state.calls.addresses += 1
    return []
  }
})
