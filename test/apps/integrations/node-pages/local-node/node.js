// A network node that runs on this computer and holds nothing: it provides BTC_NET_0_1_READONLY and answers every read with `unavailable`, an address that is none with `invalid`, as
// the standard's tests ask of a node. It reaches no network and listens on no port, so what a spec reads from it is the card the browser draws for the row alone.
const ADDRESS = /^[A-Za-z0-9]{14,100}$/

const refuse = (code, message) => Object.assign(new Error(message), { code })
const holdsNothing = () => { throw refuse('unavailable', 'this node holds nothing') }

function address (value) {
  if (typeof value !== 'string' || !ADDRESS.test(value)) throw refuse('invalid', 'not an address')
  return value
}

window.orivonIntegration.provide('BTC_NET_0_1_READONLY', {
  getUTXOs: (_context, value) => { address(value); return holdsNothing() },
  getBlockHeight: holdsNothing,
  getTransaction: holdsNothing,
  getAddressHistory: holdsNothing,
  estimateFees: holdsNothing,
  getOutspend: holdsNothing,
  addressActivity: holdsNothing
})
