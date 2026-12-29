// The hidden host of the fixture payment facilitator `Test Swap`. It answers `FACILITATOR_0_2` for the browser's payments with a leg of every shape: Ether
// into USDC through one call (priced by the node beside it, which also opens its order and says where it stands), USDC into Ether through Permit2 (three
// signatures), Bitcoin into Ether by one deposit with a memo, Ether into Bitcoin through one call, and Bitcoin into a Lightning invoice by one deposit to a
// lock that needs a key of the person's, with a later step. The service behind the last two is the spec: it names the addresses and writes the later step.
// `window.facilitatorState()` tells exactly what the browser sent; `window.facilitatorBehaviour(change)` sets what the service says next.
const SWAP = 'TESTSWAP_NET_0_1@testswap.eth'
const CONTRACT = '0x5555555555555555555555555555555555555555'
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const state = { quotes: [], checks: [], prepares: [], statuses: [], nexts: [] }
/** `status`: what `status` answers instead of its own; `refuse`: the words `check` refuses with; `deposit`: the address a Bitcoin deposit goes to; `lock`: the address of the lock; `spend`: the later step, base64. */
const behaviour = { status: null, refuse: null, deposit: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', lock: null, spend: null }
window.facilitatorState = () => state
window.facilitatorBehaviour = (change) => { Object.assign(behaviour, change); return behaviour }

const node = async (context) => {
  const handle = await context.use(SWAP)
  if (handle === null) throw Object.assign(new Error('the node beside this facilitator is not there'), { code: 'unavailable' })
  return handle
}

/** What the service is told when the spec has not said it yet: it waits, as long as the call lasts. */
const said = async (name, signal) => {
  while (behaviour[name] === null) {
    if (signal?.aborted) throw Object.assign(new Error(`the service never said ${name}`), { code: 'unavailable' })
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return behaviour[name]
}

const word = (value) => BigInt(value).toString(16).padStart(64, '0')
const approve = (spender, amount) => `0x095ea7b3${word(spender)}${word(amount)}`
const permit = (token, spender, amount, until) => `0x87517c45${word(token)}${word(spender)}${word(amount)}${word(until)}`
const call = (to, value, data) => ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to, value: String(value), data } })
const fee = (asset, amount) => ({ asset: { ...asset }, amount: String(amount) })
const up = (value, by) => (value + by - 1n) / by

/** 3,000 USDC to the Ether, and 30 Ether to the Bitcoin. Each pair answers what a quote of it adds to what every quote says. */
const PAIRS = {
  'USDC>ETH': (amount) => ({ input: up(amount * 3000n, 10n ** 12n), fee: fee({ standard: 'ETH_0_1', asset: 'ETH' }, 0), custody: 'custodial', contracts: [USDC, PERMIT2, CONTRACT], target: CONTRACT, steps: 3 }),
  'BTC>ETH': (amount) => ({ input: up(amount, 30n * 10n ** 10n), fee: fee({ standard: 'BTC_0_1', asset: 'BTC' }, 500), custody: 'network', contracts: [], steps: 1, shape: 'deposit', memoBytes: 40, feeRate: 5 }),
  'ETH>BTC': (amount) => ({ input: amount * 30n * 10n ** 10n, fee: fee({ standard: 'ETH_0_1', asset: 'ETH' }, 0), custody: 'custodial', contracts: [CONTRACT], target: CONTRACT, steps: 1 }),
  'BTC>LN': (amount) => ({ mechanism: 'lightning', input: amount + 1000n, fee: fee({ standard: 'BTC_0_1', asset: 'BTC' }, 1000), custody: 'time-locked', timelockBlocks: 100, contracts: [], steps: 1, shape: 'deposit', key: true })
}

const pairOf = (leg) => `${leg.from.asset}>${leg.to.standard === 'LN_0_1' ? 'LN' : leg.to.asset}`

const quoted = async (context, request) => {
  const base = { from: { ...request.from }, to: { ...request.to }, mechanism: 'swap', output: request.amount, expiresAt: Date.now() + 120_000, duration: { expected: 120, worst: 900 }, custody: 'custodial', whoCanStop: ['provider'] }
  const pair = pairOf(request)
  if (pair === 'ETH>USDC') {
    const priced = await (await node(context)).price({ from: request.from.asset, to: request.to.asset, amount: request.amount })
    return { ...base, input: priced.input, fee: fee(request.to, priced.fee), ifItFails: 'Test Swap sends your Ether back to the refund address.', target: CONTRACT, contracts: [CONTRACT], steps: 1 }
  }
  const made = PAIRS[pair]?.(BigInt(request.amount))
  return made === undefined ? undefined : { ...base, ...made, input: String(made.input), ifItFails: 'Test Swap sends what you paid back.' }
}

window.orivonIntegration.provide('FACILITATOR_0_2', {
  quote: async (context, request) => {
    state.quotes.push(request)
    const leg = await quoted(context, request)
    return { legs: leg === undefined ? [] : [leg] }
  },
  check: async (_context, leg, destination) => {
    state.checks.push({ leg, destination })
    return behaviour.refuse === null ? {} : { refused: behaviour.refuse }
  },
  prepare: async (context, leg, details) => {
    state.prepares.push({ leg, details })
    const prepared = { input: leg.input, output: leg.output, fee: leg.fee }
    const pair = pairOf(leg)
    if (pair === 'ETH>USDC') {
      await (await node(context)).open({ input: leg.input, destination: details.destination, refund: details.refundAddress ?? '' })
      return { ...prepared, target: leg.target, steps: [call(CONTRACT, leg.input, '0x5b7ab0f1'), { kind: 'wait' }] }
    }
    if (pair === 'USDC>ETH') {
      return { ...prepared, target: CONTRACT, keep: 'v1:permit2', steps: [call(USDC, 0, approve(PERMIT2, leg.input)), call(PERMIT2, 0, permit(USDC, CONTRACT, leg.input, Math.floor(leg.expiresAt / 1000))), call(CONTRACT, 0, '0x5b7ab0f1'), { kind: 'wait' }] }
    }
    if (pair === 'ETH>BTC') return { ...prepared, target: CONTRACT, keep: 'v1:bitcoin', steps: [call(CONTRACT, leg.input, '0x5b7ab0f1'), { kind: 'wait' }] }
    const lock = pair === 'BTC>LN'
    const to = lock ? await said('lock', context.signal) : behaviour.deposit
    const deposit = { kind: 'deposit', standard: 'BTC_0_1', to, amount: leg.input, sendBy: Date.now() + 3_600_000, ...(lock ? {} : { memo: `=:ETH.ETH:${details.destination.slice(2, 12)}` }) }
    return { ...prepared, target: to, keep: lock ? 'v1:lock' : 'v1:deposit', steps: [deposit, { kind: 'wait' }] }
  },
  status: async (context, transaction, keep) => {
    state.statuses.push(transaction)
    if (behaviour.status !== null) return behaviour.status
    return keep === undefined ? await (await node(context)).state(transaction) : { state: 'waiting' }
  },
  next: async (context, transaction, keep, request) => {
    state.nexts.push({ transaction, keep, ...request })
    const spend = await said('spend', context.signal)
    return { kind: 'spend', standard: 'BTC_0_1', psbt: Uint8Array.from(atob(spend), (char) => char.charCodeAt(0)), ends: 'returned' }
  }
})
