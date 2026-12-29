// What the chain starts with; a spec's site replaces this file with the options it names (eth-chain-site.mjs).
//   chainId     the chain the node answers for and the only one it takes a transaction for
//   firstNonce  the count of an address that has sent nothing
//   startBlock  the head before any transaction
//   gasPrice    the price a block charges, a hexadecimal quantity, never above a transaction's cap
window.chainOptions = {}
