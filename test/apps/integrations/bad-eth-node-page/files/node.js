// An Ethereum read node that does not do what the standard says: it answers every address, the one that is none included, and every
// range of logs, however wide. The tests an install runs expect a refusal of each, so it cannot be added.
window.orivonIntegration.provide('ETH_NET_0_1_READONLY', {
  chainId: () => 1,
  blockNumber: () => 19_000_000,
  getBalance: () => '0x0',
  getTransactionCount: () => 0,
  gasPrice: () => '0x3b9aca00',
  getLogs: () => []
})
