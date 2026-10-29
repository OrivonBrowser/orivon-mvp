// An Ethereum read node that is a page: it answers ETH_NET_0_1_READONLY from a static map of one chain, and a few addresses make
// it do what a spec needs to watch (hold a call open, ask the browser for another code, say what it was handed, refuse). It
// refuses what the standard's tests ask it to refuse: an address that is none and a range of logs it will not scan.
const CHAIN_ID = 1
const HEAD = 19_000_000
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const BALANCES = {
  '0x00000000000000000000000000000000000000a1': '0x2a',
  '0x00000000000000000000000000000000000000a2': '0xde0b6b3a7640000'
}
const NONCES = { '0x00000000000000000000000000000000000000a1': 7 }

/** Addresses that are no account: reading one makes the node behave. */
const SLOW = '0x00000000000000000000000000000000000000f1'
const NESTED = '0x00000000000000000000000000000000000000f2'
const CONTEXT = '0x00000000000000000000000000000000000000f3'
const REFUSE = '0x00000000000000000000000000000000000000f4'
const NESTED_SLOW = '0x00000000000000000000000000000000000000f5'
const OWN = '0x00000000000000000000000000000000000000f6'

/** What happened here, for a spec to read with the host seam's `call`. */
const state = { started: [], aborted: [], nested: [] }
window.nodeState = () => state
window.resetNodeState = () => { state.started.length = 0; state.aborted.length = 0; state.nested.length = 0; return true }

const refuse = (code, message) => Object.assign(new Error(message), { code })

function account (address) {
  if (typeof address !== 'string' || !ADDRESS.test(address)) throw refuse('invalid', 'not an address')
  return address.toLowerCase()
}

/** Resolves when the browser says the answer is no longer wanted, and records when. */
function heldUntilWithdrawn (context, address) {
  state.started.push(address)
  return new Promise((resolve) => {
    const done = () => { state.aborted.push({ address, depth: context.depth, at: Date.now() }); resolve('0x0') }
    if (context.signal.aborted) done()
    else context.signal.addEventListener('abort', done, { once: true })
  })
}

/** Asks the browser for the score of `site` inside the call being answered, and says what came of it in a few characters. */
async function nestedScore (context, site) {
  try {
    const handle = await context.use('WEB3_SCORE_0_1')
    if (handle === null) return 'nested:none'
    const score = await handle.websiteScore(site)
    state.nested.push({ site, outcome: 'ok', deadlineAt: context.deadlineAt })
    return `nested:ok:${String(score.level)}`
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'unknown'
    state.nested.push({ site, outcome: code, deadlineAt: context.deadlineAt })
    return `nested:${code}`
  }
}

async function ownScore () {
  try {
    const handle = await window.orivonIntegration.use('WEB3_SCORE_0_1')
    if (handle === null) return 'own:none'
    const score = await handle.websiteScore('example.test')
    return `own:ok:${String(score.level)}`
  } catch (error) {
    return `own:${typeof error?.code === 'string' ? error.code : 'unknown'}`
  }
}

const unknown = () => { throw refuse('unavailable', 'this node does not hold that') }

/** The widest range of blocks one log query may cover. */
const MAX_LOG_RANGE = 1024

/** It holds no logs, and it refuses a range wider than it will scan before it says so: the refusal the standard's tests ask of a node. */
function logs (_context, filter) {
  const from = Number.parseInt(filter?.fromBlock ?? '0x0', 16)
  const to = Number.parseInt(filter?.toBlock ?? '0x0', 16)
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw refuse('invalid', 'not a block range')
  if (to - from > MAX_LOG_RANGE) throw refuse('limit', 'that range is wider than this node scans')
  return unknown()
}

/** What `provide` says to an attempt, for a spec to read with the host seam's `call`: the code it threw, or `ok`. */
window.tryProvide = ({ code, names }) => {
  const implementation = {}
  for (const name of names) implementation[name] = () => 0
  try {
    window.orivonIntegration.provide(code, implementation)
    return 'ok'
  } catch (error) {
    return typeof error?.code === 'string' ? error.code : 'unknown'
  }
}

window.orivonIntegration.provide('ETH_NET_0_1_READONLY', {
  chainId: () => CHAIN_ID,
  blockNumber: () => HEAD,
  getBalance: async (context, address) => {
    const key = account(address)
    switch (key) {
      case SLOW: return await heldUntilWithdrawn(context, key)
      case NESTED: return await nestedScore(context, 'example.test')
      case NESTED_SLOW: return await nestedScore(context, 'slow.example')
      case CONTEXT: return `depth=${String(context.depth)};keys=${Object.keys(context).sort().join()}`
      case REFUSE: throw refuse('invalid', 'this address is refused')
      case OWN: return await ownScore()
      default: return BALANCES[key] ?? '0x0'
    }
  },
  getTransactionCount: (_context, address) => NONCES[account(address)] ?? 0,
  gasPrice: () => '0x3b9aca00',
  getCode: unknown,
  getStorageAt: unknown,
  call: unknown,
  estimateGas: unknown,
  maxPriorityFeePerGas: unknown,
  feeHistory: unknown,
  getBlock: unknown,
  getTransaction: unknown,
  getTransactionReceipt: unknown,
  getLogs: logs,
  getProof: unknown
})
