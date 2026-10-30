// A node that is a page and has a runner: it answers ETH_NET_0_1_READONLY from a fixed chain, keeps a status of its own (how far it has
// synced, its peers, the disk it uses) and tells the runner page of it on the channel both share, because they are in one session.
const CHAIN_ID = 1
const HEAD = 19_000_000
const CHANNEL = 'node-runner'

/** What the node reports, and what a spec reads with the host seam's `call`. */
const state = {
  sync: { done: 7_410_000, total: 19_000_000 },
  peers: 12,
  disk: { used: 4_509_715_456, limit: 21_474_836_480 },
  paused: false,
  heard: [],
  sent: 0
}
window.nodeState = () => state

const channel = new BroadcastChannel(CHANNEL)

function status () {
  const { sync, peers, disk, paused } = state
  return { sync: { ...sync }, peers, disk: { ...disk }, paused }
}

function tell () {
  state.sent += 1
  channel.postMessage({ type: 'status', status: status() })
}

channel.onmessage = (event) => {
  const type = event.data?.type
  if (typeof type !== 'string') return
  state.heard.push(type)
  if (type === 'pause') state.paused = true
  else if (type === 'resume') state.paused = false
  else if (type !== 'hello') return
  tell()
}

setInterval(tell, 500)
tell()

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
/** The widest range of blocks one log query may cover. */
const MAX_LOG_RANGE = 1024

const refuse = (code, message) => Object.assign(new Error(message), { code })
const unknown = () => { throw refuse('unavailable', 'this node does not hold that') }

/** It holds no logs, and it refuses a range wider than it will scan before it says so: the refusal the standard's tests ask of a node. */
function logs (_context, filter) {
  const from = Number.parseInt(filter?.fromBlock ?? '0x0', 16)
  const to = Number.parseInt(filter?.toBlock ?? '0x0', 16)
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw refuse('invalid', 'not a block range')
  if (to - from > MAX_LOG_RANGE) throw refuse('limit', 'that range is wider than this node scans')
  return unknown()
}

/** It refuses what is no address, the other refusal the standard's tests ask of a node. */
function balance (_context, address) {
  if (typeof address !== 'string' || !ADDRESS.test(address)) throw refuse('invalid', 'not an address')
  return '0x0'
}

window.orivonIntegration.provide('ETH_NET_0_1_READONLY', {
  chainId: () => CHAIN_ID,
  blockNumber: () => HEAD,
  getBalance: balance,
  getTransactionCount: () => 0,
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
