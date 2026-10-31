// The hidden host of a network node that sits beside the fixture Account in one site. It answers the Ethereum read standard with
// nothing, and `window.nodeProbe()` looks for everything the Account's host wrote (`account.js`): its storage, its caches, its
// databases, its workers and a message on the channel the Account listens on.
const unknown = () => null
window.orivonIntegration.provide('ETH_NET_0_1_READONLY', {
  chainId: () => 1,
  blockNumber: () => 19_000_000,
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

window.nodeProbe = async () => {
  const found = { local: localStorage.getItem('account-wrote'), databases: null, caches: null, entry: null, workers: null }
  try { found.databases = (await indexedDB.databases()).map((each) => each.name) } catch (error) { found.databases = `unavailable: ${String(error?.name ?? error)}` }
  try { found.caches = await caches.keys() } catch (error) { found.caches = `unavailable: ${String(error?.name ?? error)}` }
  try { found.entry = (await caches.match('/account-entry')) === undefined ? null : 'found' } catch { found.entry = null }
  try { found.workers = (await navigator.serviceWorker.getRegistrations()).map((each) => each.scope) } catch (error) { found.workers = `unavailable: ${String(error?.name ?? error)}` }
  new BroadcastChannel('test-account').postMessage({ from: 'node' })
  return JSON.stringify(found)
}
