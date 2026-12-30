// A name on a chain that runs the EVM: one call of the registry's reader contract, which answers the resolver, the owner and the records of a token together. The
// reader is Unstoppable Domains' own and the same on every chain; on Ethereum it reads the older `.crypto` registry as well.
import { decodeFunctionResult, encodeFunctionData, isHex, parseAbi, zeroAddress } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import type { HomeChain } from './endings.js'
import { KEYS } from './records.js'
import type { Held } from './records.js'
import type { Ask } from './servers.js'

/** The `ProxyReader` of each chain, from `uns-config.json` of Unstoppable Domains' `uns` package. */
export const READERS: Readonly<Record<Exclude<HomeChain, 'solana'> | 'ethereum', Address>> = {
  ethereum: '0x578853aa776eef10cee6c4dd2b5862bdce767a8b',
  polygon: '0x91edd8708062bd4233f4dd0fce15a7cb4d500091',
  base: '0x78c4b414e1abdf0de267deda01dffd4cd0817a16',
  sonic: '0x3756b465bd9cb1ab75ccaf6dabea3ff8637b9e1e'
}

const abi = parseAbi(['function getData(string[] keys, uint256 tokenId) view returns (address resolver, address owner, string[] values)'])

/** The calldata that reads every record of `name`: a token's id is the ENS namehash of the whole name, its sub-names included. */
export const recordsCall = (name: string): Hex => encodeFunctionData({ abi, functionName: 'getData', args: [[...KEYS], BigInt(namehash(name))] })

/** What the reply to `recordsCall` says: the records of the name, or null when nobody holds it. Throws for a reply that is none. */
export function heldIn (reply: unknown): Held | null {
  if (!isHex(reply)) throw new Error('not a reply')
  const [resolver, owner, values] = decodeFunctionResult({ abi, functionName: 'getData', data: reply })
  if (values.length !== KEYS.length) throw new Error('another number of records')
  // A name with no resolver has an owner and no record that counts.
  if (owner === zeroAddress) return null
  return resolver === zeroAddress ? {} : Object.fromEntries(KEYS.flatMap((key, index) => values[index] === '' ? [] : [[key, values[index] as string]]))
}

/** One server's reading of `name` on `chain`. */
export const readEvm = (chain: Exclude<HomeChain, 'solana'>, name: string) => async (ask: Ask): Promise<Held | null> =>
  heldIn(await ask('eth_call', [{ to: READERS[chain], data: recordsCall(name) }, 'latest']))
