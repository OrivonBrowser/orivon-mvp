// The contract that serves a name's website through web3://, as the text a name carries it in: ERC-6821's `contentcontract` text record of an ENS
// name and the `web3` record of a name resolver's answer name it the same way. Pure, so neither namespace imports the other.

/** The chains whose ids a record may write as the short name of ERC-3770 or as a number: Ethereum, and EthStorage, whose files a contract on Ethereum keeps elsewhere. */
const KNOWN_CHAINS: Readonly<Record<string, 'eth' | 'es-m'>> = { eth: 'eth', '1': 'eth', 'es-m': 'es-m', '333': 'es-m' }

const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const CHAIN_ADDRESS = /^([A-Za-z0-9-]{1,32}):(0x[0-9a-fA-F]{40})$/
const WEB3_URL = /^web3:\/\/(0x[0-9a-fA-F]{40})(?::([A-Za-z0-9-]{1,32}))?$/

/**
 * The contract a name's website is, as ERC-6821's `contentcontract` text record writes it (`0x...`, or `eth:0x...` with the chain of ERC-3770) and as
 * the `web3` record of a name resolver does (`web3://0x...`, with `:chain` after it when it is not Ethereum): the address in lower case, and the
 * chain, `eth` or `es-m` for the two this build knows by either spelling and any other label as written in lower case. A path, a query, a name
 * or any other text gives nothing.
 */
export function parseWeb3Target (text: string): { readonly address: string, readonly chain: string } | undefined {
  const url = WEB3_URL.exec(text)
  const prefixed = CHAIN_ADDRESS.exec(text)
  const found = HEX_ADDRESS.test(text)
    ? { address: text, label: undefined }
    : url !== null
      ? { address: url[1] as string, label: url[2] }
      : prefixed === null ? undefined : { address: prefixed[2] as string, label: prefixed[1] as string }
  if (found === undefined || (found.label !== undefined && /^0\d/.test(found.label))) return undefined
  const lowered = found.label?.toLowerCase()
  const chain = lowered === undefined ? 'eth' : Object.hasOwn(KNOWN_CHAINS, lowered) ? KNOWN_CHAINS[lowered] as string : lowered
  return { address: found.address.toLowerCase(), chain }
}
