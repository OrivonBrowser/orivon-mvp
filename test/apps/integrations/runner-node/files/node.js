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

const unknown = () => { throw Object.assign(new Error('this node does not hold that'), { code: 'unavailable' }) }

window.orivonIntegration.provide('ETH_NET_0_1_READONLY', {
  chainId: () => CHAIN_ID,
  blockNumber: () => HEAD,
  getBalance: () => '0x0',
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
  getLogs: unknown,
  getProof: unknown
})
