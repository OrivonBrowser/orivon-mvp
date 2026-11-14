// What a read of a contract reports of itself, which a row that asks the integration for a contract checks against the contract the record names.

const CONTRACT_IDENTITY = /^eip155:1:0x([0-9a-f]{40})@[0-9]{1,16}$/

/** Whether `identity` is what a read of the contract at `address` reports: `eip155:1:<address>@<block>`, with the address in lower case. */
export function isContractIdentity (identity: string, address: string): boolean {
  return CONTRACT_IDENTITY.exec(identity)?.[1] === address.toLowerCase().replace(/^0x/, '')
}
