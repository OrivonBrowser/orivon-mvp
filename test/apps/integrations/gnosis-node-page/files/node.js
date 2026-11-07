// A Gnosis Chain read node that is a page: it answers GNOSIS_NET_0_1_READONLY from a static map of one chain. Three accounts are
// held in a balance the standard does not allow (a decimal string, a leading zero, an empty 0x), and the node gives each as it
// holds it, so a spec watches what the browser does with an answer in the wrong form. It refuses what the standard's tests ask it
// to refuse: an address that is none and a range of logs it will not scan.
const CHAIN_ID = 100
const HEAD = 38_000_000
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const NONCES = { '0x00000000000000000000000000000000000000a1': 7 }

/** What the node holds as the balance of each account, in the form it holds it. */
const BALANCES = {
  '0x00000000000000000000000000000000000000a1': '0xde0b6b3a7640000',
  '0x00000000000000000000000000000000000000d1': '1000000000000000000',
  '0x00000000000000000000000000000000000000d2': '0x0de0b6b3a7640000',
  '0x00000000000000000000000000000000000000d3': '0x'
}

/** The widest range of blocks one log query may cover. */
const MAX_LOG_RANGE = 1024

/** What the node was asked, in order, for a spec to read with the host seam's `call`. */
const state = { asked: [] }
window.nodeState = () => state

const refuse = (code, message) => Object.assign(new Error(message), { code })
const unknown = () => { throw refuse('unavailable', 'this node does not hold that') }

function account (address) {
  if (typeof address !== 'string' || !ADDRESS.test(address)) throw refuse('invalid', 'not an address')
  return address.toLowerCase()
}

/** It holds no logs, and it refuses a range wider than it will scan before it says so: the refusal the standard's tests ask of a node. */
function logs (_context, filter) {
  const from = Number.parseInt(filter?.fromBlock ?? '0x0', 16)
  const to = Number.parseInt(filter?.toBlock ?? '0x0', 16)
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw refuse('invalid', 'not a block range')
  if (to - from > MAX_LOG_RANGE) throw refuse('limit', 'that range is wider than this node scans')
  return []
}

window.orivonIntegration.provide('GNOSIS_NET_0_1_READONLY', {
  chainId: () => CHAIN_ID,
  blockNumber: () => HEAD,
  getBalance: (_context, address) => {
    state.asked.push('getBalance')
    return BALANCES[account(address)] ?? '0x0'
  },
  getTransactionCount: (_context, address) => NONCES[account(address)] ?? 0,
  getCode: unknown,
  call: () => {
    state.asked.push('call')
    return unknown()
  },
  getLogs: logs,
  getTransactionReceipt: unknown
})
