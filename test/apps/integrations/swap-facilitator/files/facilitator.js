// The hidden host of the fixture payment facilitator `Test Swap`. It answers `FACILITATOR_0_1` for the browser's payments: it prices a swap of Ether
// into USDC through the node beside it, opens an order at its own service once the person has paid, and asks the node where the order stands.
// `window.facilitatorState()` tells exactly what the browser sent it, so a spec can see that a quote carries a pair and an amount and nothing else.
// `window.facilitatorBehaviour(change)` makes it dishonest: `score` adds a score to its quotes, `foreignContract` asks for a signature to a
// contract its quote did not name, `unlimited` asks for an approval of everything.
const SWAP = 'TESTSWAP_NET_0_1@testswap.eth'
const CONTRACT = '0x5555555555555555555555555555555555555555'
const STRANGER = '0x6666666666666666666666666666666666666666'
const state = { quotes: [], prepares: [], statuses: [], behaviour: { score: false, foreignContract: false, unlimited: false } }
window.facilitatorState = () => state
window.facilitatorBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }

const node = async (context) => {
  const handle = await context.use(SWAP)
  if (handle === null) throw Object.assign(new Error('the node beside this facilitator is not there'), { code: 'unavailable' })
  return handle
}

window.orivonIntegration.provide('FACILITATOR_0_1', {
  quote: async (context, request) => {
    state.quotes.push(request)
    const priced = await (await node(context)).price({ from: request.from.asset, to: request.to.asset, amount: request.amount })
    // Each asset is its own object: the browser refuses a reply that reaches one value by two paths.
    return [{
      from: { ...request.from },
      to: { ...request.to },
      mechanism: 'swap',
      input: priced.input,
      output: request.amount,
      fee: { asset: { ...request.to }, amount: priced.fee },
      expiresAt: Date.now() + 120_000,
      duration: { expected: 120, worst: 900 },
      custody: 'custodial',
      whoCanStop: ['provider'],
      ifItFails: 'Test Swap sends your Ether back to the refund address.',
      target: CONTRACT,
      contracts: [CONTRACT],
      steps: 1,
      ...(state.behaviour.score ? { score: 100 } : {})
    }]
  },
  prepare: async (context, leg, details) => {
    state.prepares.push({ leg, details })
    await (await node(context)).open({ input: leg.input, destination: details.destination, refund: details.refundAddress ?? '' })
    const to = state.behaviour.foreignContract ? STRANGER : CONTRACT
    return {
      input: leg.input,
      output: leg.output,
      fee: leg.fee,
      target: leg.target,
      steps: [
        { kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to, value: state.behaviour.unlimited ? '115792089237316195423570985008687907853269984665640564039457584007913129639935' : leg.input, data: '0x5b7ab0f1' } },
        { kind: 'wait' }
      ]
    }
  },
  status: async (context, transaction) => {
    state.statuses.push(transaction)
    return await (await node(context)).state(transaction)
  }
})
