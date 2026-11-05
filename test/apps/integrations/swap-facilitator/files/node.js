// The hidden host of the network node beside the fixture facilitator. It answers `TESTSWAP_NET_0_1@testswap.eth` from a table: one price (3,000 USDC to
// the Ether) and one fee (0.90 USDC), an order number for each order it is told about, and where an order stands. `window.nodeState()` tells what it
// was asked; `window.nodeBehaviour({ paid })` names the transaction that paid, which `state` then answers for the deposit it is asked about: that
// payout is the one the contract beside the node wrote for the deposit, so it carries the deposit's id, and `payouts` lists the pairs.
const CODE = 'TESTSWAP_NET_0_1@testswap.eth'
const USDC_PER_ETHER = 3000n
const FEE = '900000'
const state = { prices: [], orders: [], states: [], payouts: [], behaviour: { paid: null } }
window.nodeState = () => state
window.nodeBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }

const invalid = (message) => Object.assign(new Error(message), { code: 'invalid' })

window.orivonIntegration.provide(CODE, {
  price: (_context, request) => {
    state.prices.push(request)
    if (request.from !== 'ETH' || request.to !== 'USDC' || !/^\d{1,30}$/.test(request.amount)) throw invalid('this node prices Ether into USDC only')
    // Ether has 18 decimals and USDC 6: the wei that buy the amount, rounded up.
    const wanted = BigInt(request.amount) * 10n ** 12n
    const input = (wanted + USDC_PER_ETHER - 1n) / USDC_PER_ETHER
    return { input: input.toString(), fee: FEE }
  },
  open: (_context, order) => {
    state.orders.push(order)
    return { order: `order-${String(state.orders.length)}` }
  },
  state: (_context, transaction) => {
    state.states.push(transaction)
    if (state.behaviour.paid === null) return { state: 'waiting' }
    state.payouts.push({ deposit: transaction, payout: state.behaviour.paid })
    return { state: 'sent', transaction: state.behaviour.paid }
  }
})
