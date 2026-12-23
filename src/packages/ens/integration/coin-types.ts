// The coins a name can be paid on and the accounts of them (ENSIP-9, ENSIP-11), judged without throwing: an account is its canonical text,
// null when the name holds none, or undefined when the value is no account of that coin.
import { Address, NETWORK, OutScript } from '@scure/btc-signer'
import { bytesToHex, getAddress, isAddress, zeroAddress } from 'viem'

const BITCOIN = 0
const ETHEREUM = 60
/** ENSIP-11: an EVM chain's coin type is this bit together with its chain id. Chain id 1 is Ethereum, which is 60, and chain id 0 is ENSIP-19's default address, which is no chain. */
const EVM_CHAIN_BIT = 0x80000000
const FIRST_EVM_CHAIN = EVM_CHAIN_BIT + 2
const LAST_EVM_CHAIN = 0xffffffff
const LAST_EVM_CHAIN_ID = 0x7fffffff
const EVM_ACCOUNT_BYTES = 20
const MAINNET = Address(NETWORK)

type Coin = 'bitcoin' | 'evm'

function coinOf (coinType: unknown): Coin | undefined {
  if (typeof coinType !== 'number' || !Number.isInteger(coinType)) return undefined
  if (coinType === BITCOIN) return 'bitcoin'
  return coinType === ETHEREUM || (coinType >= FIRST_EVM_CHAIN && coinType <= LAST_EVM_CHAIN) ? 'evm' : undefined
}

/** Whether a name may be paid on this coin: Bitcoin, Ethereum, or an EVM chain from chain id 2 to 0x7FFFFFFF. No other number is a coin this build can check an account of. */
export function isPayableCoinType (coinType: unknown): coinType is number {
  return coinOf(coinType) !== undefined
}

/**
 * The coin type a name is paid on for an asset on the EVM chain `chainId`: Ethereum mainnet (chain id 1) is 60 (ENSIP-9), chain ids 2 to 0x7FFFFFFF are the chain id
 * with the high bit set (ENSIP-11), and anything else (chain id 0, a negative or fractional number, a chain id past 0x7FFFFFFF) is undefined.
 */
export function coinTypeOfChain (chainId: unknown): number | undefined {
  if (typeof chainId !== 'number' || !Number.isInteger(chainId)) return undefined
  if (chainId === 1) return ETHEREUM
  return chainId >= 2 && chainId <= LAST_EVM_CHAIN_ID ? (EVM_CHAIN_BIT | chainId) >>> 0 : undefined
}

function evmAccount (account: string): string | null | undefined {
  if (!isAddress(account, { strict: false })) return undefined
  const digits = account.slice(2)
  // Mixed case claims a checksum, so it has to be the right one; one case claims none and is only rewritten.
  if (digits !== digits.toLowerCase() && digits !== digits.toUpperCase() && getAddress(account) !== account) return undefined
  const checksummed = getAddress(account)
  return checksummed === zeroAddress ? null : checksummed
}

function bitcoinAddress (text: string): string | undefined {
  try {
    return MAINNET.encode(MAINNET.decode(text))
  } catch {
    return undefined
  }
}

/**
 * The account `text` writes on this coin: an EVM account in EIP-55 case (null for the zero account), or a mainnet Bitcoin address in lower case where its
 * encoding has one. A mixed-case value with a wrong checksum, a testnet address and text that is no account of the coin are undefined.
 */
export function recipientText (coinType: number, text: string): string | null | undefined {
  const coin = coinOf(coinType)
  if (coin === 'evm') return evmAccount(text)
  return coin === 'bitcoin' ? bitcoinAddress(text) : undefined
}

function bitcoinFromScript (script: Uint8Array): string | undefined {
  try {
    const output = OutScript.decode(script)
    const address = MAINNET.encode(output)
    // A script that is not written the way its address writes it pays something else than the address says.
    return bytesToHex(OutScript.encode(output)) === bytesToHex(script) ? address : undefined
  } catch {
    return undefined
  }
}

/**
 * The account an ENSIP-9 record holds: 20 bytes for an EVM coin, a scriptPubkey for Bitcoin. A record of no bytes is null, as is the zero EVM account, and
 * bytes that are no account of the coin are undefined.
 */
export function recipientFromBytes (coinType: number, bytes: Uint8Array): string | null | undefined {
  const coin = coinOf(coinType)
  if (coin === undefined) return undefined
  if (bytes.length === 0) return null
  if (coin === 'bitcoin') return bitcoinFromScript(bytes)
  return bytes.length === EVM_ACCOUNT_BYTES ? evmAccount(bytesToHex(bytes)) : undefined
}
