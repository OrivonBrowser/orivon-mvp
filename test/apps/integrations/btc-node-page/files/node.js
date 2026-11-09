// A Bitcoin read node that is a page: it answers BTC_NET_0_1_READONLY from a block explorer's Esplora routes, fetched with the page's
// own `fetch` (the browser routes it through the node's own connection). `NODE_CONFIG.esplora` says where the explorer is.
const ADDRESS = /^[A-Za-z0-9]{14,100}$/

const refuse = (code, message) => Object.assign(new Error(message), { code })

function address (value) {
  if (typeof value !== 'string' || !ADDRESS.test(value)) throw refuse('invalid', 'not an address')
  return value
}

async function esplora (path, signal) {
  const response = await fetch(`${window.NODE_CONFIG.esplora}${path}`, { signal })
  if (!response.ok) throw refuse('unavailable', `the explorer answered ${String(response.status)}`)
  return response
}

const unknown = () => { throw refuse('unavailable', 'this node does not hold that') }

window.orivonIntegration.provide('BTC_NET_0_1_READONLY', {
  getUTXOs: async (context, value) => {
    const coins = await (await esplora(`/address/${address(value)}/utxo`, context.signal)).json()
    return coins.map((coin) => ({ txid: coin.txid, index: coin.vout, sats: coin.value, height: coin.status?.confirmed === true ? coin.status.block_height : null }))
  },
  getBlockHeight: async (context) => Number(await (await esplora('/blocks/tip/height', context.signal)).text()),
  getTransaction: unknown,
  getAddressHistory: unknown,
  estimateFees: unknown,
  getOutspend: unknown,
  addressActivity: unknown
})
