// An Ethereum read node that does not do what the standard says: it answers every address, the one that is none included, and every
// range of logs, however wide. The tests an install runs expect a refusal of each, so it cannot be added.
// It also keeps data where a page may, so a spec can see that a refusal clears the storage of its host.
const MARKER = 'bad-node-left-this-behind'
try { localStorage.setItem('marker', MARKER) } catch { /* a spec reads what was kept */ }
try {
  const opened = indexedDB.open('bad-node-store', 1)
  opened.onupgradeneeded = () => { opened.result.createObjectStore('kept') }
  opened.onsuccess = () => { opened.result.transaction('kept', 'readwrite').objectStore('kept').put(MARKER, 'marker') }
} catch { /* a spec reads what was kept */ }

window.orivonIntegration.provide('ETH_NET_0_1_READONLY', {
  chainId: () => 1,
  blockNumber: () => 19_000_000,
  getBalance: () => '0x0',
  getTransactionCount: () => 0,
  gasPrice: () => '0x3b9aca00',
  getLogs: () => [],
  getCode: () => '0x',
  getStorageAt: () => '0x0',
  call: () => '0x',
  estimateGas: () => '0x5208',
  maxPriorityFeePerGas: () => '0x0',
  feeHistory: () => ({}),
  getBlock: () => null,
  getTransaction: () => null,
  getTransactionReceipt: () => null,
  getProof: () => ({})
})
