// What the addresses given hold of the assets asked, each on its own chain (`../chains.ts`): Ether summed address by address, each pinned token in one
// batched call. An asset of another chain, or one whose read failed, is left out, never answered as zero. `proven` says the node that answered checked every answer
// of the sum; a dollar price of one ether is asked only on mainnet, once the Ether is read.
import type { OrivonUse } from '../../../../contracts/index.js'
import { decodeBalancesOf, encodeBalancesOf, MULTICALL3 } from '../../../../wallet/eth/eth-token-calls.js'
import { MAINNET_CHAIN_ID } from '../../../../wallet/eth/tokens.js'
import { parseAddress, toChecksumAddress } from '../../../../wallet/sign-payloads/eth-address.js'
import type { ChainNodes, ChainPicker } from '../chains.js'
import { chainOf } from '../crypto.js'
import { ethAsset } from './assets.js'
import type { EthAsset } from './assets.js'
import { callOf, ETH_PRICE_CODE, handleOf, inPool, quantity, READ_WIDTH, record } from './reads.js'

export interface Holding {
  readonly asset: string
  readonly units: string
  readonly usd?: string
  readonly proven: boolean
}

const PRICE = /^\d{1,12}(?:\.\d{1,18})?$/

const provedOf = (answer: unknown): { readonly value: unknown, readonly proven: boolean } => ({ value: record(answer)?.['value'], proven: record(answer)?.['proven'] === true })

function addressesOf (sources: unknown): string[] {
  const found = (Array.isArray(sources) ? sources as unknown[] : []).flatMap((source) => {
    const bytes = parseAddress(record(source)?.['address'])
    return bytes === null ? [] : [toChecksumAddress(bytes)]
  })
  return [...new Set(found)]
}

async function usdOfEther (use: OrivonUse): Promise<string | undefined> {
  try {
    const answer = await callOf(await handleOf(use, ETH_PRICE_CODE), 'price', ['USD'])
    const price = record(answer)?.['price']
    return typeof price === 'string' && PRICE.test(price) ? price : undefined
  } catch {
    // Without a price the amount is shown without a dollar line.
    return undefined
  }
}

async function heldOn (use: OrivonUse, { net, read }: ChainNodes, addresses: readonly string[], asked: readonly EthAsset[]): Promise<readonly Holding[]> {
  try {
    const chainId = Number(await chainOf(net))
    const wanted = asked.filter((asset) => asset.chainId === chainId)
    if (wanted.length === 0) return []
    const reads = await handleOf(use, read, { proof: 'with' })

    const ether = async (): Promise<{ units: bigint, proven: boolean }> => {
      const parts = await inPool(addresses, READ_WIDTH, async (address) => {
        const answer = provedOf(await callOf(reads, 'getBalance', [address, 'latest']))
        return { units: quantity(answer.value), proven: answer.proven }
      })
      return { units: parts.reduce((sum, part) => sum + part.units, 0n), proven: parts.every((part) => part.proven) }
    }
    const token = async (contract: string): Promise<{ units: bigint, proven: boolean } | undefined> => {
      const data = encodeBalancesOf(contract, addresses)
      if (data === null) return undefined
      const answer = provedOf(await callOf(reads, 'call', [{ to: MULTICALL3, data }, 'latest', { ccipRead: false }]))
      const returned = record(answer.value)?.['data']
      const balances = returned instanceof Uint8Array ? decodeBalancesOf(returned, addresses.length) : null
      return balances === null ? undefined : { units: balances.reduce((sum, part) => sum + part, 0n), proven: answer.proven }
    }
    const one = async (asset: EthAsset): Promise<Holding | undefined> => {
      try {
        const held = asset.token === undefined ? await ether() : await token(asset.token.contract)
        if (held === undefined) return undefined
        const usd = asset.token === undefined && asset.chainId === MAINNET_CHAIN_ID ? await usdOfEther(use) : undefined
        return { asset: asset.id, units: held.units.toString(), proven: held.proven, ...(usd === undefined ? {} : { usd }) }
      } catch {
        return undefined
      }
    }
    const found: Holding[] = []
    // One asset after another, so the reads of many addresses never run more than `READ_WIDTH` at once.
    for (const asset of wanted) {
      const held = await one(asset)
      if (held !== undefined) found.push(held)
    }
    return found
  } catch {
    return []
  }
}

export async function holdingsOf (nodes: ChainPicker, use: OrivonUse, sources: unknown, assets: unknown): Promise<readonly Holding[]> {
  const addresses = addressesOf(sources)
  const asked = [...new Set((Array.isArray(assets) ? assets as unknown[] : []).flatMap((id) => ethAsset(id) ?? []))]
  if (addresses.length === 0) return []
  const found: Holding[] = []
  for (const chainId of new Set(asked.map((asset) => asset.chainId))) found.push(...await heldOn(use, await nodes(use, chainId), addresses, asked.filter((asset) => asset.chainId === chainId)))
  return found
}
