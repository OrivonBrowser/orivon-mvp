// The hidden host of the fixture payment facilitator `Test Swap`. It answers `FACILITATOR_0_2` for the browser's payments: it prices a swap of Ether
// into USDC through the node beside it, opens an order at its own service once the person has paid, and asks the node where the order stands.
// `window.facilitatorState()` tells exactly what the browser sent it, so a spec can see that a quote carries a pair and an amount and nothing else.
// `status` is asked with the id of the person's deposit; the payout it answers is the one that carries that id, which is how the browser ties it to the deposit.
const SWAP = 'TESTSWAP_NET_0_1@testswap.eth'
const CONTRACT = '0x5555555555555555555555555555555555555555'
const state = { quotes: [], prepares: [], statuses: [] }
window.facilitatorState = () => state

const node = async (context) => {
  const handle = await context.use(SWAP)
  if (handle === null) throw Object.assign(new Error('the node beside this facilitator is not there'), { code: 'unavailable' })
  return handle
}

window.orivonIntegration.provide('FACILITATOR_0_2', {
  quote: async (context, request) => {
    state.quotes.push(request)
    const priced = await (await node(context)).price({ from: request.from.asset, to: request.to.asset, amount: request.amount })
    // Each asset is its own object: the browser refuses a reply that reaches one value by two paths.
    return { legs: [{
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
      steps: 1
    }] }
  },
  check: async () => ({}),
  next: async () => { throw Object.assign(new Error('this facilitator has no later step'), { code: 'invalid' }) },
  prepare: async (context, leg, details) => {
    state.prepares.push({ leg, details })
    await (await node(context)).open({ input: leg.input, destination: details.destination, refund: details.refundAddress ?? '' })
    return {
      input: leg.input,
      output: leg.output,
      fee: leg.fee,
      target: leg.target,
      steps: [
        { kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to: CONTRACT, value: leg.input, data: '0x5b7ab0f1' } },
        { kind: 'wait' }
      ]
    }
  },
  status: async (context, transaction) => {
    state.statuses.push(transaction)
    return await (await node(context)).state(transaction)
  }
})
