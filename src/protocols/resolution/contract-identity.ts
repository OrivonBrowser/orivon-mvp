// What a read of a contract reports of itself, and what an integration calls a contract it was asked about, which a row that asks the integration for a contract
// checks against the contract the record names. This build verifies Ethereum mainnet only: no other chain's identity passes.

import { parseWeb3Target } from './web3-target.js'

/** The chain label a record writes for Ethereum mainnet, the one chain this build verifies. */
export const MAINNET_CHAIN = 'eth'

const CONTRACT_IDENTITY = /^eip155:1:0x([0-9a-f]{40})@[0-9]{1,16}$/

/** Whether `identity` is what a read of the contract at `address` reports: `eip155:1:<address>@<block>`, with the address in lower case. */
export function isContractIdentity (identity: string, address: string): boolean {
  return CONTRACT_IDENTITY.exec(identity)?.[1] === address.toLowerCase().replace(/^0x/, '')
}

/**
 * Whether `spelling`, the name an integration gave for a contract it was asked about, is that contract on `chain`: the address with nothing after it for Ethereum, or with
 * its label after a colon, in whichever spelling of the chain a record may use. Anything else (another contract, another chain, a path) is not the record's contract.
 */
export function isContractSpelling (spelling: string, address: string, chain: string): boolean {
  const named = parseWeb3Target(`web3://${spelling}`)
  return named !== undefined && named.address === address.toLowerCase() && named.chain === chain
}
